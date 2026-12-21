// Edit tools for the 1P Portal connector. Registered only on the /mcp-edit
// endpoint, which has its own key (MCP_EDIT_API_KEY); the read-only /mcp
// endpoint never loads this file's tools, so the read key cannot change
// anything.
//
// The set is deliberately small: the handful of changes the owner makes by
// hand today, each one going through the same helpers the portal's own admin
// screens use (passed in from functions/index.js) so the two paths cannot
// drift apart.
//
//   grant_course_access     enroll a member in a course
//   remove_course_access    take a course back (refuses paid ones by default)
//   mark_module_complete    record a module as done, or undo that
//   undo_course_completion  remove a course completion recorded by mistake
//   review_capstone         approve a recorded session or send it back
//   upsert_beta_tester      add a tester or update their details and status
//   set_modules_published   publish or unpublish lessons of a course
//
// Every change writes one row to mcpAuditLog (Admin SDK only; no client rule
// grants access to it) with the tool, its arguments, who it touched and what
// happened. No tool here sends email.

const { z } = require('zod');
const data = require('./data');
const certCore = require('../cert-core');

const AUDIT_COLLECTION = 'mcpAuditLog';
const ACTOR = 'mcp-edit';
const MIN_LESSON_CHARS = 5000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const REMOVAL = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

/** A refusal the caller should read, as opposed to a server fault. */
class Refusal extends Error {}

const who = {
  uid: z.string().max(128).optional().describe('Member uid (from find_member)'),
  email: z.string().max(320).optional().describe('Member email')
};

function textLength(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
}

function registerEditTools(server, db, deps) {
  const FV = deps.admin.firestore.FieldValue;

  async function audit(tool, args, target, result) {
    try {
      await db.collection(AUDIT_COLLECTION).add({
        tool, args, target: target || null, result: result || null, actor: ACTOR, at: FV.serverTimestamp()
      });
    } catch (e) {
      // The change has landed; a missing audit row must be loud, not fatal.
      console.error(`[mcp-edit] AUDIT WRITE FAILED for ${tool}:`, e && e.message);
    }
  }

  function tool(name, config, run) {
    server.registerTool(name, config, async (args) => {
      const a = args || {};
      console.log(JSON.stringify({ mcpEditTool: name, args: a, at: new Date().toISOString() }));
      try {
        const out = await run(a);
        await audit(name, a, out.target, out.result);
        return { content: [{ type: 'text', text: JSON.stringify(out.result) }] };
      } catch (e) {
        if (e instanceof Refusal) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ notDone: e.message }) }] };
        }
        console.error(`[mcp-edit] ${name} failed:`, e && e.message);
        return { isError: true, content: [{ type: 'text', text: `The ${name} change failed on the server and may not have been applied. Check with a lookup before retrying.` }] };
      }
    });
  }

  async function member({ uid, email }) {
    if (!uid && !email) throw new Refusal('Provide a uid or an email. Use find_member to look one up by name.');
    let snap = null;
    if (uid) {
      const s = await db.collection('users').doc(uid).get();
      if (s.exists) snap = s;
    } else {
      snap = await deps.findUserByEmail(db, email);
    }
    if (!snap) throw new Refusal(`No member account found for ${uid ? `uid ${uid}` : email}.`);
    return { uid: snap.id, ...snap.data() };
  }

  async function course(courseId) {
    const catalog = await data.loadCourses(db);
    const c = data.resolveCourse(catalog.courses, courseId);
    if (!c) throw new Refusal(`No course matches "${courseId}".`);
    return { c, catalog };
  }

  const target = (u) => ({ uid: u.uid, name: data.memberName(u), email: u.email || null });

  // ── Course access ────────────────────────────────────────────────────────

  tool('grant_course_access', {
    title: 'Grant course access',
    description: 'Enroll an existing member in a course at no charge, exactly like a grant from the course '
      + 'builder: the member gets an in-app notification and a grant receipt. No email is sent. The person '
      + 'must already have a portal account.',
    inputSchema: {
      ...who,
      courseId: z.string().min(1).max(200).describe('Course slug or title'),
      note: z.string().max(200).optional().describe('Why, kept on the grant receipt')
    },
    annotations: CHANGE
  }, async ({ uid, email, courseId, note }) => {
    const u = await member({ uid, email });
    const { c } = await course(courseId);
    const enrolled = Array.isArray(u.enrolledCourseSlugs) ? u.enrolledCourseSlugs : [];
    if (enrolled.includes(c.slug)) {
      throw new Refusal(`${data.memberName(u)} is already enrolled in ${c.title}. Nothing was changed.`);
    }
    const cs = await db.collection('courses').doc(c.slug).get();
    const courseDoc = cs.exists ? cs.data() : null;
    await deps.applyGrant(db, u.uid, c.slug, courseDoc, { note: note || 'granted through Claude', grantedBy: ACTOR });
    // Keeps the beta console truthful; both no-op for anyone who is not a tester.
    if (u.email) {
      await deps.markBetaGranted(db, u.email, { slug: c.slug, grantedBy: ACTOR, note: note || null, applied: true });
      await deps.markBetaActivated(db, u.email, u.uid);
    }
    return { target: target(u), result: { ok: true, granted: c.title, courseId: c.slug, member: data.memberName(u), emailSent: false } };
  });

  tool('remove_course_access', {
    title: 'Remove course access',
    description: 'Take a course away from a member. Refuses when they paid for it unless evenIfPaid is true. '
      + 'Their progress is kept. Access can remain through an active membership or a bundle they hold; the '
      + 'result says so when the membership covers it.',
    inputSchema: {
      ...who,
      courseId: z.string().min(1).max(200).describe('Course slug or title'),
      evenIfPaid: z.boolean().optional().describe('Remove it even though they bought it. Default false.')
    },
    annotations: REMOVAL
  }, async ({ uid, email, courseId, evenIfPaid }) => {
    const u = await member({ uid, email });
    const { c, catalog } = await course(courseId);
    const enrolled = Array.isArray(u.enrolledCourseSlugs) ? u.enrolledCourseSlugs : [];
    if (!enrolled.includes(c.slug)) {
      throw new Refusal(`${data.memberName(u)} is not enrolled in ${c.title} directly, so there is nothing to remove. `
        + 'If they still see it, it comes from their membership or a bundle.');
    }
    const userRef = db.collection('users').doc(u.uid);
    const purchases = await userRef.collection('purchases').get();
    const paid = purchases.docs.map((d) => d.data()).some((p) => String(p.courseSlug || '') === c.slug
      && ['payment', 'subscription', 'comp'].includes(p.mode)
      && !['refunded', 'canceled', 'failed', 'revoked'].includes(String(p.status || '')));
    if (paid && evenIfPaid !== true) {
      throw new Refusal(`${data.memberName(u)} paid for ${c.title}. Nothing was changed. `
        + 'Ask again and say to remove it even though they paid if that is what you want.');
    }
    await userRef.set({ enrolledCourseSlugs: FV.arrayRemove(c.slug) }, { merge: true });
    await userRef.collection('purchases').doc(`revoke-${c.slug}-${Date.now()}`).set({
      courseSlug: c.slug, amount: 0, mode: 'revoke', revokedBy: ACTOR, status: 'revoked', createdAt: FV.serverTimestamp()
    });
    if (u.email) {
      const beta = db.collection('betaTesters').doc(data.lower(u.email));
      if ((await beta.get()).exists) {
        await beta.set({ betaGrantedSlugs: FV.arrayRemove(c.slug), updatedAt: FV.serverTimestamp() }, { merge: true });
      }
    }
    const viaMembership = u.membershipActive === true && catalog.membershipSlugs.includes(c.slug);
    return {
      target: target(u),
      result: {
        ok: true, removed: c.title, courseId: c.slug, member: data.memberName(u), wasPaid: paid,
        ...(viaMembership ? { note: 'Their active membership still includes this course, so they can still open it.' } : {})
      }
    };
  });

  // ── Progress ─────────────────────────────────────────────────────────────

  tool('mark_module_complete', {
    title: 'Mark module complete',
    description: 'Record one module of a course as completed for a member, or set completed to false to undo '
      + 'that. Only published modules can be marked. This does not send the course-finished email or issue '
      + 'a certificate; the portal records a full completion itself the next time the member opens the course.',
    inputSchema: {
      ...who,
      courseId: z.string().min(1).max(200).describe('Course slug or title'),
      moduleId: z.union([z.number().int().min(0).max(999), z.string().min(1).max(60)])
        .describe('Module number as shown by get_member_progress'),
      completed: z.boolean().optional().describe('Default true. false marks it not completed.')
    },
    annotations: CHANGE
  }, async ({ uid, email, courseId, moduleId, completed }) => {
    const u = await member({ uid, email });
    const { c } = await course(courseId);
    const m = c.modules.find((x) => String(x.id) === String(moduleId));
    if (!m) {
      throw new Refusal(`${c.title} has no published module ${moduleId}. Published modules: `
        + `${c.modules.map((x) => x.id).join(', ') || 'none'}.`);
    }
    const done = completed !== false;
    const ref = db.collection('users').doc(u.uid).collection('progress').doc(c.progressId(m.id));
    const before = await ref.get();
    const was = before.exists && before.data().completed === true;
    if (was === done) {
      throw new Refusal(`Module ${m.id} (${m.title}) is already ${done ? 'completed' : 'not completed'} for `
        + `${data.memberName(u)}. Nothing was changed.`);
    }
    await ref.set({
      completed: done,
      completedAt: done ? FV.serverTimestamp() : null,
      courseSlug: c.slug,
      moduleId: m.id,
      markedBy: ACTOR
    }, { merge: true });
    return {
      target: target(u),
      result: { ok: true, member: data.memberName(u), course: c.title, moduleId: m.id, module: m.title, completed: done }
    };
  });

  tool('undo_course_completion', {
    title: 'Undo course completion',
    description: 'Remove a course completion that was recorded by mistake, so the member is no longer shown '
      + 'as having finished. Deletes the completion record and the pending review-request email, and moves a '
      + 'beta tester from completed back to active when they have no other completion. Lesson progress, '
      + 'notes, exam attempts and any review they wrote are kept. Refuses when the member really has '
      + 'finished every lesson (drafts included) unless force is true. With dryRun true it reports what '
      + 'would change and changes nothing.',
    inputSchema: {
      ...who,
      courseId: z.string().min(1).max(200).describe('Course slug or title'),
      force: z.boolean().optional().describe('Remove it even though every lesson is finished. Default false.'),
      dryRun: z.boolean().optional()
    },
    annotations: REMOVAL
  }, async ({ uid, email, courseId, force, dryRun }) => {
    const u = await member({ uid, email });
    const { c } = await course(courseId);
    const userRef = db.collection('users').doc(u.uid);
    const doneRef = userRef.collection('courseCompletions').doc(c.slug);
    const requestRef = db.collection('reviewRequests').doc(`${c.slug}__${u.uid}`);
    const [doneSnap, requestSnap, modulesSnap, progressSnap, allDoneSnap] = await Promise.all([
      doneRef.get(), requestRef.get(),
      db.collection('courses').doc(c.slug).collection('modules').get(),
      userRef.collection('progress').get(),
      userRef.collection('courseCompletions').get()
    ]);
    if (!doneSnap.exists) {
      throw new Refusal(`${data.memberName(u)} has no completion recorded for ${c.title}. Nothing was changed.`);
    }
    // Drafts count: a course is finished only when every lesson is, published or not.
    const lessonIds = modulesSnap.empty ? c.modules.map((m) => String(m.id)) : modulesSnap.docs.map((d) => d.id);
    const finished = new Set(progressSnap.docs.filter((d) => d.data().completed === true).map((d) => d.id));
    const lessonsDone = lessonIds.filter((id) => finished.has(c.progressId(id))).length;
    const lessonsTotal = lessonIds.length;
    if (lessonsTotal > 0 && lessonsDone >= lessonsTotal && force !== true) {
      throw new Refusal(`${data.memberName(u)} has finished all ${lessonsTotal} lessons of ${c.title}, so the `
        + 'completion looks real. Nothing was changed. Ask again and say to force it if it should still be removed.');
    }
    const betaRef = u.email ? db.collection('betaTesters').doc(data.lower(u.email)) : null;
    const betaSnap = betaRef ? await betaRef.get() : null;
    const isTester = !!(betaSnap && betaSnap.exists);
    const otherCompletions = allDoneSnap.docs.filter((d) => d.id !== c.slug).length;
    const resetBeta = isTester && betaSnap.data().status === 'completed' && otherCompletions === 0;
    const plan = {
      member: data.memberName(u), course: c.title, courseId: c.slug, lessonsDone, lessonsTotal,
      completionRecord: 'removed',
      reviewRequest: requestSnap.exists ? 'removed' : 'none',
      betaStatus: resetBeta ? 'completed -> active' : (isTester ? `unchanged (${betaSnap.data().status})` : 'not a beta tester')
    };
    if (dryRun === true) return { target: target(u), result: { dryRun: true, wouldChange: plan } };
    const batch = db.batch();
    batch.delete(doneRef);
    if (requestSnap.exists) batch.delete(requestRef);
    if (resetBeta) {
      batch.set(betaRef, { status: 'active', completedAt: FV.delete(), updatedAt: FV.serverTimestamp() }, { merge: true });
    }
    await batch.commit();
    return { target: target(u), result: { ok: true, ...plan } };
  });

  // ── Capstone ─────────────────────────────────────────────────────────────

  tool('review_capstone', {
    title: 'Review capstone',
    description: 'Approve a member\'s submitted recorded coaching session, or send it back for another take. '
      + 'Acts on their most recent submission awaiting review unless submissionId is given. Feedback is '
      + 'shown to the member. Approving needs all four rubric scores (0 to 5) and they must meet the pass '
      + 'rule: at least 3 on each and 14 or more in total, unless the program has changed those numbers. '
      + 'Scores are optional when sending a session back.',
    inputSchema: {
      ...who,
      decision: z.enum(['approved', 'revise']).describe('approved, or revise to send it back'),
      feedback: z.string().max(2000).optional().describe('Shown to the member'),
      scores: z.object({
        presence: z.number().min(0).max(5).optional(),
        questions: z.number().min(0).max(5).optional(),
        structure: z.number().min(0).max(5).optional(),
        nonAdvising: z.number().min(0).max(5).optional()
      }).optional(),
      submissionId: z.string().max(128).optional()
    },
    annotations: CHANGE
  }, async ({ uid, email, decision, feedback, scores, submissionId }) => {
    const u = await member({ uid, email });
    const col = db.collection('users').doc(u.uid).collection('capstone');
    let ref = null;
    if (submissionId) {
      const s = await col.doc(submissionId).get();
      if (!s.exists) throw new Refusal(`${data.memberName(u)} has no capstone submission ${submissionId}.`);
      ref = s.ref;
    } else {
      const all = await col.get();
      const waiting = all.docs.filter((d) => d.data().status === 'submitted')
        .sort((a, b) => (data.toMillis(b.data().submittedAt) || 0) - (data.toMillis(a.data().submittedAt) || 0));
      if (!waiting.length) {
        throw new Refusal(all.empty
          ? `${data.memberName(u)} has not submitted a capstone.`
          : `${data.memberName(u)} has no capstone awaiting review. Give a submissionId to change one already reviewed.`);
      }
      ref = waiting[0].ref;
    }
    if (decision === 'revise' && !String(feedback || '').trim()) {
      throw new Refusal('Sending a capstone back needs feedback telling the member what to change.');
    }
    const clean = certCore.cleanScores(scores);
    // The same pass rule the admin page enforces. An approval is what the
    // credential hangs on, so it cannot be recorded without scores that pass.
    if (decision === 'approved') {
      let cfg = {};
      try {
        const c = await db.collection('config').doc('certification').get();
        cfg = c.exists ? c.data() : {};
      } catch (e) { /* defaults */ }
      const rule = certCore.passRule(cfg);
      const verdict = certCore.capstoneVerdict(clean, rule);
      if (!verdict.passes) {
        throw new Refusal(`This session cannot be approved yet. ${verdict.reasons.join(' ')} `
          + `A pass needs all four rubric scores, at least ${rule.minEach} on each and ${rule.minTotal} or more in total. `
          + 'Send it back with decision "revise" and feedback instead.');
      }
    }
    await ref.set({
      status: decision,
      rubricScores: clean,
      rubricTotal: certCore.capstoneVerdict(clean).total,
      feedback: String(feedback || '').trim() || null,
      reviewedBy: ACTOR,
      reviewedAt: FV.serverTimestamp()
    }, { merge: true });
    return {
      target: target(u),
      result: {
        ok: true, member: data.memberName(u), submissionId: ref.id,
        capstone: decision === 'approved' ? 'approved' : 'sent back for revision'
      }
    };
  });

  // ── Beta testers ─────────────────────────────────────────────────────────

  tool('upsert_beta_tester', {
    title: 'Add or update beta tester',
    description: 'Add someone to the beta list, or update an existing tester\'s name, phone, note, cohort or '
      + 'the courses they are down to test. status can be set to declined (only before they have access), '
      + 'applied (restores a declined tester) or completed. This never grants or removes course access: use '
      + 'grant_course_access for that, which also moves a tester to granted.',
    inputSchema: {
      email: z.string().min(3).max(320).describe('Tester email (their record key)'),
      name: z.string().max(120).optional().describe('Required when adding someone new'),
      phone: z.string().max(40).optional(),
      courseIds: z.array(z.string().min(1).max(200)).max(12).optional().describe('Courses they are testing'),
      note: z.string().max(200).optional(),
      cohort: z.string().max(60).optional(),
      status: z.enum(['applied', 'declined', 'completed']).optional()
    },
    annotations: CHANGE
  }, async ({ email, name, phone, courseIds, note, cohort, status }) => {
    const addr = data.lower(email);
    if (!EMAIL_RE.test(addr)) throw new Refusal('That does not look like a valid email.');
    const ref = db.collection('betaTesters').doc(addr);
    const before = await ref.get();
    const current = before.exists ? (before.data().status || 'applied') : null;
    const decided = ['granted', 'active', 'completed'].includes(current);

    let slugs = null;
    if (courseIds && courseIds.length) {
      const catalog = await data.loadCourses(db);
      slugs = courseIds.map((id) => {
        const c = data.resolveCourse(catalog.courses, id);
        if (!c) throw new Refusal(`No course matches "${id}". Nothing was changed.`);
        return c.slug;
      }).filter((s, i, a) => a.indexOf(s) === i);
    }
    if (!before.exists && !String(name || '').trim()) {
      throw new Refusal('There is no beta record for that email yet. Give a name to add them.');
    }
    if (status === 'declined' && decided) {
      throw new Refusal('They already have beta access. Remove their courses with remove_course_access first, '
        + 'or decline them from the beta console, which handles both.');
    }
    if (status === 'applied' && before.exists && current !== 'declined' && current !== 'applied') {
      throw new Refusal(`They are already ${current}; moving back to applied would undo a decision.`);
    }

    const changed = [];
    if (!before.exists) {
      await deps.recordBetaApplication(db, {
        name: String(name).trim(), email: addr, phone: phone || null,
        fields: note ? { why: note } : {}, crmContactId: null
      }, { source: 'manual', addedBy: ACTOR, courseSlugs: slugs || [] });
      changed.push('added');
    }
    const patch = {};
    if (before.exists && name && String(name).trim()) { patch.name = String(name).trim(); changed.push('name'); }
    if (before.exists && phone) { patch.phone = phone; changed.push('phone'); }
    if (note) { patch.note = note; changed.push('note'); }
    if (cohort) { patch.cohort = cohort; changed.push('cohort'); }
    let coursesSkipped = false;
    if (before.exists && slugs) {
      if (decided) coursesSkipped = true;
      else { patch.courseSlugs = slugs; patch.courseSlug = slugs[0]; changed.push('courses'); }
    }
    if (status === 'declined' && current !== 'declined') {
      Object.assign(patch, { status: 'declined', decidedBy: ACTOR, decidedAt: FV.serverTimestamp() });
      changed.push('status');
    }
    if (status === 'applied' && current === 'declined') { patch.status = 'applied'; changed.push('status'); }
    if (Object.keys(patch).length) {
      await ref.set({ ...patch, updatedAt: FV.serverTimestamp() }, { merge: true });
    }
    if (status === 'completed' && current !== 'completed') {
      await deps.advanceBetaStatus(db, addr, 'completed', { completedAt: FV.serverTimestamp() });
      changed.push('status');
    }
    if (!changed.length && !coursesSkipped) throw new Refusal('Nothing to change: the record already matches.');

    const after = (await ref.get()).data() || {};
    return {
      target: { email: addr, name: after.name || null },
      result: {
        ok: true, email: addr, name: after.name || null, status: after.status || 'applied', changed,
        ...(coursesSkipped ? { note: 'Courses were not changed: this tester already has access. Use grant_course_access or remove_course_access.' } : {})
      }
    };
  });

  // ── Lessons ──────────────────────────────────────────────────────────────

  tool('set_modules_published', {
    title: 'Publish or unpublish lessons',
    description: 'Publish draft lessons of a course so members can see them, or unpublish lessons to hide '
      + 'them. Only the published flag changes; lesson content is never touched. Publishing refuses any '
      + 'lesson under 5,000 characters of text (an unfinished sketch) unless allowShort is true. With '
      + 'dryRun true it reports each lesson\'s title, state and length and changes nothing.',
    inputSchema: {
      courseId: z.string().min(1).max(200).describe('Course slug or title'),
      moduleIds: z.array(z.union([z.number().int().min(0).max(999), z.string().min(1).max(60)])).min(1).max(50)
        .describe('Module numbers, e.g. [2,3,4]'),
      published: z.boolean().describe('true to publish, false to unpublish'),
      allowShort: z.boolean().optional(),
      dryRun: z.boolean().optional()
    },
    annotations: REMOVAL
  }, async ({ courseId, moduleIds, published, allowShort, dryRun }) => {
    const { c } = await course(courseId);
    const ids = [...new Set(moduleIds.map(String))];
    const col = db.collection('courses').doc(c.slug).collection('modules');
    const snaps = await Promise.all(ids.map((id) => col.doc(id).get()));
    const missing = ids.filter((id, i) => !snaps[i].exists);
    if (missing.length) {
      throw new Refusal(`${c.title} has no lesson ${missing.join(', ')} in the course builder. Nothing was changed.`);
    }
    const lessons = snaps.map((s) => {
      const d = s.data() || {};
      return { id: s.id, title: d.title || '(untitled)', state: d.published === false ? 'draft' : 'published', textChars: textLength(d.html), ref: s.ref };
    });
    const report = lessons.map(({ ref, ...l }) => l);
    const thin = lessons.filter((l) => l.textChars < MIN_LESSON_CHARS);
    if (published && thin.length && allowShort !== true) {
      throw new Refusal(`These lessons look unfinished (under ${MIN_LESSON_CHARS} characters): `
        + `${thin.map((l) => `${l.id} (${l.textChars})`).join(', ')}. Nothing was changed.`);
    }
    const toChange = lessons.filter((l) => (l.state === 'published') !== published);
    if (dryRun === true) {
      return { target: { courseId: c.slug }, result: { dryRun: true, course: c.title, wouldChange: toChange.map((l) => l.id), lessons: report } };
    }
    if (!toChange.length) {
      throw new Refusal(`Every listed lesson of ${c.title} is already ${published ? 'published' : 'a draft'}. Nothing was changed.`);
    }
    const batch = db.batch();
    toChange.forEach((l) => batch.set(l.ref, { published, updatedAt: FV.serverTimestamp(), updatedBy: ACTOR }, { merge: true }));
    await batch.commit();
    return {
      target: { courseId: c.slug },
      result: { ok: true, course: c.title, [published ? 'published' : 'unpublished']: toChange.map((l) => l.id), lessons: report.map((l) => ({ ...l, state: toChange.some((t) => t.id === l.id) ? (published ? 'published' : 'draft') : l.state })) }
    };
  });
}

const EDIT_INSTRUCTIONS = ' This connector can also change data: grant or remove course access, mark a module '
  + 'complete, undo a course completion recorded by mistake, review a capstone, add or update a beta tester, and publish or unpublish lessons. Look the '
  + 'member up first and confirm who and what before making a change. Every change is recorded in an audit log. '
  + 'A response containing notDone means nothing was changed; relay its reason.';

module.exports = { registerEditTools, EDIT_INSTRUCTIONS, AUDIT_COLLECTION };
