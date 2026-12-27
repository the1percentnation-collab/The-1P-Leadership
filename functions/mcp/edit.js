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
//   review_capstone         approve a recorded session or send it back
//   upsert_beta_tester      add a tester or update their details and status
//   set_modules_published   publish or unpublish lessons of a course
//   create_promo_code       a promo or free code for one course or product
//
// Every change writes one row to mcpAuditLog (Admin SDK only; no client rule
// grants access to it) with the tool, its arguments, who it touched and what
// happened. No tool here sends email.

const { z } = require('zod');
const data = require('./data');
const certCore = require('../cert-core');
const audioCore = require('../audio-core');
const { registerProspectTools } = require('./prospects');

const AUDIT_COLLECTION = 'mcpAuditLog';
const ACTOR = 'mcp-edit';
const MIN_LESSON_CHARS = 5000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SITE = 'https://the1pnation.com';
// The same alphabet the promo code form on Manage Store keeps.
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;
// Central Standard Time. A code that expires "on" a day runs through the end
// of that day in Chicago (an hour past midnight in summer, never short).
const CHICAGO_OFFSET_HOURS = 6;

const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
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

  // logArgs: what may be written to the logs, for a tool whose arguments are
  // people's details. auditResult does the same for what it returns.
  function tool(name, { logArgs = null, ...config }, run) {
    server.registerTool(name, config, async (args) => {
      const a = args || {};
      const logged = logArgs ? logArgs(a) : a;
      console.log(JSON.stringify({ mcpEditTool: name, args: logged, at: new Date().toISOString() }));
      try {
        const out = await run(a);
        await audit(name, logged, out.target, out.auditResult || out.result);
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

  // ── Promo codes ──────────────────────────────────────────────────────────

  async function product(query) {
    const snap = await db.collection('products').get();
    const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const q = data.lower(query);
    const exact = all.filter((p) => data.lower(p.id) === q || data.lower(p.name) === q);
    const hits = exact.length ? exact
      : all.filter((p) => data.lower(p.name).includes(q) || data.lower(p.id).includes(q));
    if (!hits.length) throw new Refusal(`No product matches "${query}". Nothing was changed.`);
    if (hits.length > 1) {
      throw new Refusal(`"${query}" matches several products: ${hits.map((p) => p.name || p.id).join('; ')}. `
        + 'Say which one. Nothing was changed.');
    }
    return hits[0];
  }

  /** YYYY-MM-DD → the last second of that day in Chicago, or a Refusal. */
  function endOfDay(expiresOn) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(expiresOn || '').trim());
    const day = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!day || day.getUTCMonth() !== +m[2] - 1 || day.getUTCDate() !== +m[3]) {
      throw new Refusal('expiresOn must be a real date written as YYYY-MM-DD. Nothing was changed.');
    }
    const at = new Date(day.getTime() + (24 + CHICAGO_OFFSET_HOURS) * 3600 * 1000 - 1000);
    if (at.getTime() <= Date.now()) throw new Refusal('That expiry date has already passed. Nothing was changed.');
    return at;
  }

  tool('create_promo_code', {
    title: 'Create promo code',
    description: 'Create a promo code for ONE course or ONE product, live at checkout the moment it is made. '
      + 'percentOff 100 makes a free (comp) code: the person pays nothing and never sees a payment page. A '
      + 'free code must carry maxUses, and on a product it only works for a digital library product such as '
      + 'the audiobook (items that ship cannot be given away by code). Never replaces an existing code. For '
      + 'the audiobook the result includes a link that applies the code; share that link with the person. '
      + 'No email is sent.',
    inputSchema: {
      code: z.string().min(3).max(40).describe('The code, e.g. DANIELAUDIO. Letters, numbers, dashes, underscores.'),
      percentOff: z.number().int().min(1).max(100).describe('Percent off. 100 means free.'),
      productId: z.string().min(1).max(200).optional().describe('Product id or name, e.g. "audiobook". Give this or courseId.'),
      courseId: z.string().min(1).max(200).optional().describe('Course slug or title. Give this or productId.'),
      maxUses: z.number().int().min(1).max(10000).optional().describe('How many times it can be redeemed. Required for a free code.'),
      expiresOn: z.string().max(10).optional().describe('Last day it works, YYYY-MM-DD (Chicago). Omit for no expiry.')
    },
    annotations: CREATE
  }, async ({ code, percentOff, productId, courseId, maxUses, expiresOn }) => {
    const id = String(code || '').trim().toUpperCase();
    if (!CODE_RE.test(id)) {
      throw new Refusal('A code is 3 to 40 characters: letters, numbers, dashes or underscores, starting with a letter or number. Nothing was changed.');
    }
    if (!!productId === !!courseId) {
      throw new Refusal('Name exactly one item the code is for: a productId or a courseId. Nothing was changed.');
    }
    const free = percentOff === 100;
    if (free && !maxUses) {
      throw new Refusal('A free code needs maxUses, so it cannot be passed around without limit. Nothing was changed.');
    }
    const expiresAt = expiresOn ? endOfDay(expiresOn) : null;

    let scope;
    let validFor;
    let link = null;
    if (productId) {
      const p = await product(productId);
      validFor = p.name || p.id;
      // createProductCheckout refuses a 100% code on anything else, so a code
      // made here for a shipped item would only fail in the buyer's hands.
      if (free && !audioCore.isDigitalLibraryProduct(p)) {
        throw new Refusal(`${validFor} cannot be given away with a code: only a digital library product such as `
          + 'the audiobook can be free. Use a percentOff below 100. Nothing was changed.');
      }
      scope = { kind: 'product', ids: [p.id] };
      const books = audioCore.productBooks(p);
      if (books.length === 1) {
        const b = await db.collection('books').doc(books[0]).get();
        if (b.exists && audioCore.isAudioBook(b.data())) {
          link = `${SITE}/listen?book=${encodeURIComponent(books[0])}&promo=${encodeURIComponent(id)}`;
        }
      }
    } else {
      const { c } = await course(courseId);
      validFor = c.title;
      scope = { kind: 'course', ids: [c.slug] };
    }

    // create(), not set(): a code somebody already holds is never overwritten.
    try {
      await db.collection('coupons').doc(id).create({
        code: id,
        percentOff,
        amountOff: null,
        appliesTo: scope,
        maxRedemptions: maxUses || null,
        redemptions: 0,
        active: true,
        expiresAt,
        createdAt: FV.serverTimestamp(),
        createdBy: ACTOR
      });
    } catch (e) {
      if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) {
        throw new Refusal(`The code ${id} already exists. Pick another code. Nothing was changed.`);
      }
      throw e;
    }
    return {
      target: { code: id, ...scope },
      result: {
        ok: true, code: id, discount: free ? 'Free (comp)' : `${percentOff}% off`, validFor,
        maxUses: maxUses || null, expires: expiresAt ? data.isoChicago(expiresAt) : null,
        ...(link ? { link } : {}), emailSent: false
      }
    };
  });

  // The prospect list import lives in its own file (prospects.js).
  registerProspectTools({ tool, Refusal, db, deps, flags: CREATE });
}

const EDIT_INSTRUCTIONS = ' This connector can also change data: grant or remove course access, mark a module '
  + 'complete, review a capstone, add or update a beta tester, publish or unpublish lessons, and create a promo or free code. Look the '
  + 'member up first and confirm who and what before making a change. Every change is recorded in an audit log. '
  + 'A response containing notDone means nothing was changed; relay its reason.';

module.exports = { registerEditTools, EDIT_INSTRUCTIONS, AUDIT_COLLECTION };
