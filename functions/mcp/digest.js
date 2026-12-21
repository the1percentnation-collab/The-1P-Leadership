// Owner digest, the submission alert, and optional per-module alerts.
//
// WHY THIS IS NOT onSchedule: this project's CI can create a Cloud Scheduler
// job but not manage it, so an exported scheduled function strands itself on
// the first deploy (see tests/no-scheduled-functions.test.cjs). The digest is
// an HTTP function instead, called Mondays by .github/workflows/owner-digest.yml
// with the same X-Tick-Secret header runAutomationTick uses.
//
// Data comes from the read-only helpers in data.js, the same ones the MCP
// tools use. Mail goes through the platform's existing sendEmail seam, passed
// in from index.js, so the provider switch (EMAIL_PROVIDER) applies here too.

const data = require('./data');
const certCore = require('../cert-core.js');
const { courseOverview } = require('./server');
const { collectPipeline, renderPipeline } = require('./pipeline');

const WEEK_MS = 7 * data.DAY_MS;

function line(cols) { return cols.filter((c) => c != null && c !== '').join(' · '); }

function shortDate(v) {
  const iso = data.isoChicago(v);
  return iso ? iso.slice(0, 10) : 'never';
}

/** Everything the digest says, as plain data. Pure apart from the reads. */
async function collectDigest(db, now = Date.now(), { companyId = null } = {}) {
  const since = now - WEEK_MS;
  const inactiveBefore = now - data.INACTIVE_DAYS * data.DAY_MS;
  const [users, catalog, activity, testers] = await Promise.all([
    data.loadUsers(db), data.loadCourses(db), data.loadAllActivity(db), data.loadBetaTesters(db)
  ]);

  const newSignups = users
    .filter((u) => (data.toMillis(u.createdAt) || 0) >= since)
    .sort((a, b) => data.toMillis(b.createdAt) - data.toMillis(a.createdAt))
    .map((u) => ({ name: data.memberName(u), email: u.email || null, created: shortDate(u.createdAt) }));

  const byEmail = new Map(users.filter((u) => u.email).map((u) => [data.lower(u.email), u]));
  const newBeta = testers
    .filter((t) => (data.toMillis(t.appliedAt || t.createdAt) || 0) >= since)
    .map((t) => data.betaSummary(t, byEmail, catalog.courses));

  const members = [];
  const capstones = [];
  const followUp = [];
  users.forEach((u) => {
    const act = activity.get(u.uid) || data.emptyActivity();
    const rows = data.memberCourseRows(u, act, catalog, { detail: true });
    if (!rows.length) return;
    const last = data.toMillis(u.lastActiveAt);
    rows.forEach((r) => {
      const thisWeek = (r.modules || []).filter((m) => m.completed && (data.toMillis(m.completedAt) || 0) >= since);
      members.push({
        name: data.memberName(u), email: u.email || null, course: r.course,
        percentComplete: r.percentComplete, caughtUp: r.status === 'caught_up', modulesThisWeek: thisWeek.length,
        currentModule: r.currentModule, lastActive: shortDate(u.lastActiveAt), _last: last || 0
      });
      const behind = r.status !== 'completed' && r.status !== 'caught_up';
      if (behind && (!last || last < inactiveBefore)) {
        followUp.push({ name: data.memberName(u), email: u.email || null, course: r.course,
          percentComplete: r.percentComplete, lastActive: shortDate(u.lastActiveAt), _last: last || 0 });
      }
    });
    act.capstones
      .filter((c) => (data.toMillis(c.submittedAt) || 0) >= since)
      .forEach((c) => capstones.push({
        name: data.memberName(u), email: u.email || null,
        course: (catalog.courses.get(c.courseSlug || '1p-clc') || {}).title || c.courseSlug || '1p-clc',
        submitted: shortDate(c.submittedAt), status: c.status || 'submitted'
      }));
  });
  members.sort((a, b) => (b.modulesThisWeek - a.modulesThisWeek) || (b._last - a._last));
  followUp.sort((a, b) => a._last - b._last);

  return {
    weekOf: shortDate(since), asOf: data.isoChicago(now),
    newSignups, newBeta, members, capstones, followUp,
    overview: courseOverview(users, catalog, activity).courses,
    // The CRM half. Read on its own terms: a problem there is reported in
    // its own section and never costs the portal half above.
    pipeline: await collectPipeline(db, companyId, now)
  };
}

function renderText(d) {
  const out = [];
  out.push(`1P Portal weekly digest: week of ${d.weekOf}`, '');
  out.push('AT A GLANCE');
  out.push(`New signups: ${d.newSignups.length} · New beta testers: ${d.newBeta.length} · `
    + `Capstones submitted: ${d.capstones.length} · Need follow-up: ${d.followUp.length}`);
  d.overview.forEach((c) => out.push(`  ${c.course}: ${c.enrolled} enrolled, ${c.inProgress} in progress, `
    + `${c.caughtUp ? `${c.caughtUp} caught up (waiting on new modules), ` : ''}`
    + `${c.completed} completed, ${c.notStarted} not started`));

  if (d.pipeline) out.push(...renderPipeline(d.pipeline));

  out.push('', `NEW SIGNUPS (${d.newSignups.length})`);
  if (!d.newSignups.length) out.push('  None this week.');
  d.newSignups.forEach((s) => out.push(`  ${line([s.name, s.email, s.created])}`));

  out.push('', `NEW BETA TESTERS (${d.newBeta.length})`);
  if (!d.newBeta.length) out.push('  None this week.');
  d.newBeta.forEach((b) => out.push(`  ${line([b.name, b.email, b.courseRequested, b.hasAccount ? 'has account' : 'no account yet'])}`));

  out.push('', `CAPSTONES SUBMITTED (${d.capstones.length})`);
  if (!d.capstones.length) out.push('  None this week.');
  d.capstones.forEach((c) => out.push(`  ${line([c.name, c.course, c.submitted, c.status])}`));

  out.push('', `MEMBER PROGRESS (${d.members.length})`);
  if (!d.members.length) out.push('  No members in a course yet.');
  d.members.forEach((m) => out.push(`  ${line([m.name, m.course, `${m.percentComplete}%${m.caughtUp ? ' of published (caught up)' : ''}`,
    `${m.modulesThisWeek} module${m.modulesThisWeek === 1 ? '' : 's'} this week`,
    m.currentModule ? `on: ${m.currentModule}` : null, `last active ${m.lastActive}`])}`));

  out.push('', `FOLLOW UP: INACTIVE ${data.INACTIVE_DAYS}+ DAYS (${d.followUp.length})`);
  if (!d.followUp.length) out.push('  Nobody. Everyone in a course has been active.');
  d.followUp.forEach((f) => out.push(`  ${line([f.name, f.email, f.course, `${f.percentComplete}%`, `last active ${f.lastActive}`])}`));

  out.push('', `Generated ${d.asOf}. Ask Claude for detail on anyone above.`);
  return out.join('\n');
}

function escHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderHtml(text) {
  return `<div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;line-height:1.5;white-space:pre-wrap;color:#111;">${escHtml(text)}</div>`;
}

// ── HTTP + triggers ───────────────────────────────────────────────────────

function digestSubject(d) {
  const leads = d.pipeline && d.pipeline.newLeads ? d.pipeline.newLeads.length : 0;
  const calls = d.pipeline && d.pipeline.callsAhead ? d.pipeline.callsAhead.length : 0;
  return `1P weekly digest: ${leads} new lead${leads === 1 ? '' : 's'}, ${calls} call${calls === 1 ? '' : 's'} ahead, `
    + `${d.newSignups.length} signups, ${d.capstones.length} capstones, ${d.followUp.length} to follow up`;
}

function makeDigestHandler({ getDb, getCompanyId, sendEmail, emailConfigured, timingSafeEqualStr, to, from }) {
  return async (req, res) => {
    const expected = (process.env.CRM_TICK_SECRET || '').trim();
    const given = (req.get('X-Tick-Secret') || '').trim();
    if (!expected) { res.status(503).json({ ok: false, error: 'CRM_TICK_SECRET is not set' }); return; }
    if (req.method !== 'POST' || !given || !timingSafeEqualStr(given, expected)) {
      res.status(403).json({ ok: false, error: 'forbidden' });
      return;
    }
    try {
      const db = getDb();
      let companyId = null;
      try { companyId = getCompanyId ? await getCompanyId(db) : null; } catch (e) { companyId = null; }
      const d = await collectDigest(db, Date.now(), { companyId });
      const text = renderText(d);
      const subject = digestSubject(d);
      if (req.query.dryRun === '1') { res.json({ ok: true, dryRun: true, subject, text }); return; }
      if (!emailConfigured()) { res.status(503).json({ ok: false, error: 'email is not configured' }); return; }
      await sendEmail({ to, from, subject, text, html: renderHtml(text), customArgs: { type: 'owner_digest' } });
      res.json({ ok: true, sent: true, subject });
    } catch (e) {
      console.error('[ownerDigest] failed:', e && e.message);
      res.status(500).json({ ok: false, error: 'digest failed' });
    }
  };
}

function notifyEnabled() {
  return String(process.env.NOTIFY_ON_PROGRESS || 'false').trim().toLowerCase() === 'true';
}

/** Firestore trigger body: a module just flipped to completed. */
function makeProgressNotifier({ getDb, sendEmail, emailConfigured, to, from }) {
  return async (event) => {
    if (!notifyEnabled() || !emailConfigured()) return;
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : {};
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after || after.completed !== true || before.completed === true) return;
    const db = getDb();
    const uid = event.params.uid;
    const [userSnap, catalog] = await Promise.all([db.collection('users').doc(uid).get(), data.loadCourses(db)]);
    const u = userSnap.exists ? { uid, ...userSnap.data() } : { uid };
    const pid = event.params.docId;
    let courseTitle = null;
    let moduleTitle = null;
    catalog.courses.forEach((c) => {
      const m = c.modules.find((x) => c.progressId(x.id) === pid);
      if (m && !courseTitle) { courseTitle = c.title; moduleTitle = m.title; }
    });
    const who = data.memberName(u) || u.email || uid;
    const subject = `${who} finished ${moduleTitle || `module ${pid}`}`;
    const text = `${who} (${u.email || 'no email'}) completed "${moduleTitle || pid}"`
      + `${courseTitle ? ` in ${courseTitle}` : ''} at ${data.isoChicago(Date.now())}.`;
    await sendEmail({ to, from, subject, text, customArgs: { type: 'owner_progress_alert' } });
  };
}

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Firestore trigger body: a recorded session or practicum was submitted.
 *
 * Always on, unlike the per-module alert above. A submission blocks a coach's
 * certificate until the owner scores it, and it used to wait in the review
 * queue until somebody happened to open it.
 *
 * Best-effort: the submission is already saved, so a mail failure is logged
 * and never retried (a retry could send the alert twice).
 */
function makeCapstoneNotifier({ getDb, sendEmail, emailConfigured, to, from, getAuthUser, reviewUrl }) {
  return async (event) => {
    try {
      const c = event.data ? event.data.data() : null;
      if (!c) return;
      const uid = event.params.uid;
      const member = { name: '', email: '' };
      try {
        const a = getAuthUser ? await getAuthUser(uid) : null;
        if (a) { member.email = a.email || ''; member.name = a.displayName || ''; }
      } catch (e) { /* no Auth account: the alert still goes out */ }
      try {
        const s = await getDb().collection('users').doc(uid).get();
        const u = s.exists ? s.data() : {};
        // The profile is the better source for a name, never for the address.
        // memberName() falls back to the profile's email, which is not used here.
        member.name = data.memberName({ ...u, email: '' }) || String(u.name || '').trim() || member.name;
      } catch (e) { /* the name is optional */ }
      const alert = certCore.submissionAlert({ data: c, member, reviewUrl });
      if (!alert) return;
      if (!emailConfigured()) {
        console.warn('[ownerCapstoneAlert] email is not configured; no alert sent');
        return;
      }
      const cell = 'padding:4px 12px 4px 0;color:#666;vertical-align:top;';
      const rows = [['From', alert.who], ...(alert.email ? [['Email', alert.email]] : []), ...Object.entries(alert.fields)];
      await sendEmail({
        to, from,
        // Replying to the alert writes to the coach who submitted.
        ...(alert.email ? { replyTo: alert.email } : {}),
        subject: alert.subject,
        text: `${alert.heading}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n`
          + `Submitted ${data.isoChicago(Date.now())}. Their certificate stays locked until you score it.\n`
          + `Review it: ${alert.reviewUrl}`,
        html: `<div style="font-family:Arial,sans-serif;color:#222;max-width:560px;margin:0 auto;">`
          + `<h2 style="color:#CC1B1B;margin-bottom:4px;">${esc(alert.heading)}</h2>`
          + `<p style="margin:0 0 16px;color:#666;font-size:13px;">Their certificate stays locked until you score it.</p>`
          + `<table style="font-size:14px;border-collapse:collapse;">`
          + rows.map(([k, v]) => `<tr><td style="${cell}">${esc(k)}</td><td style="padding:4px 0;">${esc(v)}</td></tr>`).join('')
          + `</table>`
          + `<p style="margin-top:20px;"><a href="${esc(alert.reviewUrl)}" style="display:inline-block;background:#CC1B1B;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none;font-weight:600;">Open the review queue</a></p>`
          + `</div>`,
        customArgs: { type: 'capstone_submitted' }
      });
    } catch (err) {
      console.error('[ownerCapstoneAlert] alert failed:', err && err.message);
    }
  };
}

module.exports = { collectDigest, renderText, digestSubject, makeDigestHandler, makeProgressNotifier, makeCapstoneNotifier };
