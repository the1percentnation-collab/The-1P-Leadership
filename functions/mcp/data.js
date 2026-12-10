// Read-only query helpers shared by the MCP server (functions/mcp/server.js)
// and the owner digest (functions/mcp/digest.js).
//
// NOTHING IN THIS FILE WRITES. Every Firestore call here is a get/list. The
// MCP connector is read-only by contract, and the digest reuses these same
// helpers, so keeping writes out of this module keeps both honest.
//
// Output is built from an explicit allow-list of fields. Raw user docs carry
// Stripe ids, FCM tokens, phone numbers, referral tokens and CRM links; none
// of that is ever copied through, because only the fields named below are.

const { CODE_COURSES, CERTIFICATION_SLUGS, DEFAULT_MEMBERSHIP_SLUGS } = require('./course-meta');

const TZ = 'America/Chicago';
const DAY_MS = 24 * 60 * 60 * 1000;
const INACTIVE_DAYS = 14;
const NOTE_LIMIT = 500;

// ── Small pure helpers ─────────────────────────────────────────────────────

function toMillis(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  return null;
}

const _fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZoneName: 'longOffset'
});

/** ISO 8601 in America/Chicago, e.g. 2026-12-02T20:15:00-06:00. */
function isoChicago(v) {
  const ms = toMillis(v);
  if (ms == null) return null;
  const p = {};
  _fmt.formatToParts(new Date(ms)).forEach(({ type, value }) => { p[type] = value; });
  const off = (p.timeZoneName || 'GMT').replace('GMT', '') || '+00:00';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}

function clip(s, n = NOTE_LIMIT) {
  const t = String(s == null ? '' : s).trim();
  if (!t) return null;
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function lower(s) { return String(s == null ? '' : s).trim().toLowerCase(); }

/** uid that owns a doc at users/{uid}/<sub>/{id}. */
function ownerUid(docSnap) {
  const parent = docSnap.ref.parent.parent;
  return parent && parent.parent && parent.parent.id === 'users' ? parent.id : null;
}

// ── Courses ────────────────────────────────────────────────────────────────

/**
 * Every course with its modules in course order:
 *   Map slug → { slug, title, status, certification, progressId(id), modules:[{id,title}] }
 *
 * Code-rendered courses take their titles from course-meta.js; everything
 * else from courses/{slug}/modules (drafts excluded, as members never see
 * them). One collection-group read covers every course's modules.
 */
async function loadCourses(db) {
  const [courseSnap, moduleSnap, memberCfg] = await Promise.all([
    db.collection('courses').get(),
    db.collectionGroup('modules').get(),
    db.collection('config').doc('membership').get()
  ]);

  const modsBySlug = {};
  const draftsBySlug = {};
  moduleSnap.docs.forEach((d) => {
    const courseRef = d.ref.parent.parent;
    if (!courseRef || !courseRef.parent || courseRef.parent.id !== 'courses') return;
    const m = d.data() || {};
    // Drafts are invisible to members, so they are not modules a member can
    // finish. They are counted, though: a member who has finished every
    // published module of a course still being written is caught up, not done.
    if (m.published === false) { draftsBySlug[courseRef.id] = (draftsBySlug[courseRef.id] || 0) + 1; return; }
    const id = /^\d+$/.test(d.id) ? Number(d.id) : d.id;
    (modsBySlug[courseRef.id] = modsBySlug[courseRef.id] || []).push({
      id,
      title: m.title || `Module ${d.id}`,
      order: typeof m.sortOrder === 'number' ? m.sortOrder : (typeof id === 'number' ? id : 9999)
    });
  });

  const courses = new Map();
  const add = (slug, data) => {
    const code = data.contentSource !== 'firestore' ? CODE_COURSES[slug] : null;
    const modules = code
      ? code.modules.map((m) => ({ id: m.id, title: m.title }))
      : (modsBySlug[slug] || []).sort((a, b) => a.order - b.order).map(({ id, title }) => ({ id, title }));
    courses.set(slug, {
      slug,
      title: data.title || slug,
      status: data.status || 'live',
      // A bundle is a product that grants other courses (already expanded
      // into enrolledCourseSlugs); it has no modules of its own.
      isBundle: data.status === 'bundle' || data.isBundle === true,
      draftModules: code ? 0 : (draftsBySlug[slug] || 0),
      certification: CERTIFICATION_SLUGS.includes(slug) || data.certification === true,
      progressId: code ? code.progressId : (id) => `${slug}__m${id}`,
      modules
    });
  };
  courseSnap.docs.forEach((d) => add(d.id, d.data() || {}));
  // A code course with no Firestore record still has members' progress.
  Object.keys(CODE_COURSES).forEach((slug) => { if (!courses.has(slug)) add(slug, {}); });

  const cfg = memberCfg.exists ? memberCfg.data() : null;
  const list = cfg && Array.isArray(cfg.includedSlugs) ? cfg.includedSlugs : DEFAULT_MEMBERSHIP_SLUGS;
  const membershipSlugs = [...new Set(list.map(String))].filter((s) => s && !CERTIFICATION_SLUGS.includes(s));

  return { courses, membershipSlugs };
}

/** Match a course by slug or (partial, case-insensitive) title. */
function resolveCourse(courses, query) {
  const q = lower(query);
  if (!q) return null;
  if (courses.has(q)) return courses.get(q);
  const all = [...courses.values()];
  return all.find((c) => lower(c.title) === q)
    || all.find((c) => lower(c.title).includes(q) || c.slug.includes(q))
    || null;
}

// ── Members ────────────────────────────────────────────────────────────────

/**
 * Every member doc. Firestore has no case-insensitive or substring search,
 * so name/email lookups load the users collection and filter in memory.
 * That is the right trade at this size (well under ~2,000 members): one read
 * per member, no extra index, no denormalized search field to keep in sync.
 * Past a few thousand members, add a lowercased search field and query it.
 */
async function loadUsers(db) {
  const snap = await db.collection('users').get();
  return snap.docs.map((d) => ({ uid: d.id, ...(d.data() || {}) }));
}

function memberName(u) {
  return u.displayName
    || [u.firstName, u.lastName].filter(Boolean).join(' ')
    || (u.email ? String(u.email).split('@')[0] : null)
    || null;
}

/** The safe, public-to-the-owner summary of a member. Allow-list only. */
function memberSummary(u) {
  return {
    uid: u.uid,
    name: memberName(u),
    email: u.email || null,
    role: u.role || 'user',
    tier: u.tier || 'individual',
    membershipActive: u.membershipActive === true,
    created: isoChicago(u.createdAt),
    lastActive: isoChicago(u.lastActiveAt)
  };
}

function findMembers(users, query, limit = 10) {
  const q = lower(query);
  if (!q) return [];
  const scored = [];
  users.forEach((u) => {
    const name = lower(memberName(u));
    const email = lower(u.email);
    let score = 0;
    if (email === q || name === q) score = 3;
    else if (name.split(/\s+/).some((w) => w.startsWith(q)) || email.startsWith(q)) score = 2;
    else if (name.includes(q) || email.includes(q)) score = 1;
    if (score) scored.push({ u, score });
  });
  scored.sort((a, b) => (b.score - a.score)
    || ((toMillis(b.u.lastActiveAt) || 0) - (toMillis(a.u.lastActiveAt) || 0)));
  return scored.slice(0, limit).map(({ u }) => memberSummary(u));
}

// ── Activity (progress, capstones, completions, exams) ────────────────────

function emptyActivity() {
  return { progress: new Map(), capstones: [], completions: {}, exams: [] };
}

function addActivity(act, kind, d) {
  const data = d.data() || {};
  if (kind === 'progress') act.progress.set(d.id, data);
  else if (kind === 'capstone') act.capstones.push({ id: d.id, ...data });
  else if (kind === 'courseCompletions') act.completions[d.id] = data;
  else if (kind === 'examAttempts') act.exams.push(data);
}

const ACTIVITY_KINDS = ['progress', 'capstone', 'courseCompletions', 'examAttempts'];

/** One member's activity: four subcollection reads. */
async function loadUserActivity(db, uid) {
  const act = emptyActivity();
  const ref = db.collection('users').doc(uid);
  const snaps = await Promise.all(ACTIVITY_KINDS.map((k) => ref.collection(k).get()));
  snaps.forEach((s, i) => s.docs.forEach((d) => addActivity(act, ACTIVITY_KINDS[i], d)));
  return act;
}

/** Every member's activity: four collection-group reads, grouped by uid. */
async function loadAllActivity(db) {
  const byUid = new Map();
  const snaps = await Promise.all(ACTIVITY_KINDS.map((k) => db.collectionGroup(k).get()));
  snaps.forEach((s, i) => s.docs.forEach((d) => {
    const uid = ownerUid(d);
    if (!uid) return;
    if (!byUid.has(uid)) byUid.set(uid, emptyActivity());
    addActivity(byUid.get(uid), ACTIVITY_KINDS[i], d);
  }));
  return byUid;
}

// ── Per-course progress ────────────────────────────────────────────────────

/** Slugs a member can open, plus any course they have progress in. */
function memberCourseSlugs(u, act, courses, membershipSlugs) {
  const access = new Set(Array.isArray(u.enrolledCourseSlugs) ? u.enrolledCourseSlugs.map(String) : []);
  if (u.membershipActive === true) membershipSlugs.forEach((s) => access.add(s));
  const started = new Set();
  courses.forEach((c) => {
    if (c.modules.some((m) => (act.progress.get(c.progressId(m.id)) || {}).completed === true)) started.add(c.slug);
  });
  const real = (s) => {
    const c = courses.get(s);
    return c && !c.isBundle && (c.modules.length > 0 || c.draftModules > 0);
  };
  return { access, all: [...new Set([...access, ...started])].filter(real) };
}

function capstoneStatus(course, act) {
  const mine = act.capstones.filter((c) => (c.courseSlug || '1p-clc') === course.slug);
  if (!mine.length) return course.certification ? { status: 'not started' } : null;
  mine.sort((a, b) => (toMillis(b.submittedAt) || 0) - (toMillis(a.submittedAt) || 0));
  const approved = mine.find((c) => c.status === 'approved');
  const pick = approved || mine[0];
  const label = { approved: 'approved', revise: 'needs revision', submitted: 'submitted' }[pick.status] || pick.status || 'submitted';
  const out = {
    status: label,
    submitted: isoChicago(pick.submittedAt),
    reviewed: isoChicago(pick.reviewedAt),
    submissions: mine.length
  };
  const notes = clip(pick.notes);
  if (notes) out.notes = notes;
  if (pick.status !== 'submitted' && pick.feedback) out.feedback = clip(pick.feedback);
  return out;
}

function examSummary(course, act) {
  const mine = act.exams.filter((e) => e.courseSlug === course.slug && e.status === 'finished');
  if (!mine.length) return null;
  const best = Math.max(...mine.map((e) => Number(e.score) || 0));
  return {
    attempts: mine.length,
    bestScore: best,
    passed: mine.some((e) => e.passed === true),
    lastTaken: isoChicago(Math.max(...mine.map((e) => toMillis(e.finishedAt) || 0)) || null)
  };
}

/**
 * Where a member is in one course. `detail` adds the per-module list and
 * stored notes (truncated); summaries for lists leave them out.
 */
function courseProgress(course, u, act, { access = true, detail = false } = {}) {
  let done = 0;
  let lastAt = null;
  const modules = course.modules.map((m) => {
    const p = act.progress.get(course.progressId(m.id)) || {};
    const completed = p.completed === true;
    const at = toMillis(p.completedAt);
    if (completed) { done += 1; if (at && (!lastAt || at > lastAt)) lastAt = at; }
    const row = { id: m.id, title: m.title, completed, completedAt: completed ? isoChicago(at) : null };
    if (detail) {
      const notes = clip(p.notes);
      if (notes) row.notes = notes;
      if (p.noteSlots && typeof p.noteSlots === 'object') {
        const slots = {};
        Object.entries(p.noteSlots).forEach(([k, v]) => { const c = clip(v); if (c) slots[k] = c; });
        if (Object.keys(slots).length) row.noteSlots = slots;
      }
    }
    return row;
  });
  const total = modules.length;
  const completion = act.completions[course.slug];
  const allPublishedDone = total > 0 && done >= total;
  const isComplete = !!completion || (allPublishedDone && !course.draftModules);
  // caught_up: finished everything published, but more modules are still in
  // draft, so the course itself is not finished.
  const status = isComplete ? 'completed'
    : allPublishedDone ? 'caught_up'
      : (done > 0 ? 'in_progress' : 'not_started');

  // The Leader Coach records where the member is on the user doc; every other
  // course is "the first module not yet finished".
  let current = null;
  if (course.slug === '1p-clc-leader' && typeof u.currentModule === 'number') {
    const m = course.modules.find((x) => x.id === u.currentModule);
    current = m ? m.title : null;
  }
  if (!current && !isComplete) {
    const next = modules.find((m) => !m.completed);
    current = next ? next.title : (course.draftModules ? 'Waiting on the next module to be published' : null);
  }

  const out = {
    courseId: course.slug,
    course: course.title,
    hasAccess: access,
    status,
    percentComplete: total ? Math.round((done / total) * 100) : 0,
    modulesCompleted: done,
    modulesTotal: total,
    ...(course.draftModules ? {
      modulesNotYetPublished: course.draftModules,
      note: `${total} of ${total + course.draftModules} modules are published; percentComplete counts published modules only.`
    } : {}),
    currentModule: current,
    lastModuleCompletedAt: isoChicago(lastAt),
    completedAt: completion ? isoChicago(completion.completedAt) : null
  };
  const cap = capstoneStatus(course, act);
  if (cap) out.capstone = cap;
  const exam = examSummary(course, act);
  if (exam) out.exam = exam;
  if (detail) out.modules = modules;
  return out;
}

/** Every course row for one member, optionally narrowed to one course. */
function memberCourseRows(u, act, catalog, { courseSlug = null, detail = false } = {}) {
  const { courses, membershipSlugs } = catalog;
  const { access, all } = memberCourseSlugs(u, act, courses, membershipSlugs);
  const slugs = courseSlug ? [courseSlug] : all;
  return slugs
    .filter((s) => courses.has(s))
    .map((s) => courseProgress(courses.get(s), u, act, { access: access.has(s), detail }));
}

// ── Beta testers ───────────────────────────────────────────────────────────

async function loadBetaTesters(db) {
  const snap = await db.collection('betaTesters').get();
  return snap.docs.map((d) => ({ email: d.id, ...(d.data() || {}) }));
}

function betaSummary(t, usersByEmail, courses) {
  const slugs = Array.isArray(t.courseSlugs) && t.courseSlugs.length
    ? t.courseSlugs.map(String)
    : (t.courseSlug ? [String(t.courseSlug)] : []);
  const titles = slugs.map((s) => (courses.get(s) || {}).title || s);
  const account = usersByEmail.get(lower(t.email));
  return {
    name: t.name || null,
    email: t.email,
    status: t.status || 'applied',
    courseRequested: titles.length ? titles.join(', ') : (t.courseName || null),
    signedUp: isoChicago(t.appliedAt || t.createdAt),
    hasAccount: !!(account || t.uid),
    uid: (account && account.uid) || t.uid || null
  };
}

module.exports = {
  TZ, DAY_MS, INACTIVE_DAYS,
  toMillis, isoChicago, clip, lower,
  loadCourses, resolveCourse,
  loadUsers, memberName, memberSummary, findMembers,
  loadUserActivity, loadAllActivity, emptyActivity,
  courseProgress, memberCourseRows,
  loadBetaTesters, betaSummary
};
