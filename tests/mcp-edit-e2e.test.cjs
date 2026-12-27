// End-to-end: the /mcp-edit handler (lookups plus change tools) against the
// Firestore emulator, driven by the official MCP client.
//
// Run from the repo root:
//   cd tests && npm run e2e:mcp-edit
//
// functions/index.js cannot be loaded here (it needs real config), so the
// portal helpers the edit tools call are stood in for by the minimal versions
// below. They write the same fields the real ones do.
const path = require('path');
const assert = require('assert');
const http = require('http');

const fnDir = path.join(__dirname, '..', 'functions');
const req = (m) => require(require.resolve(m, { paths: [fnDir] }));
const admin = req('firebase-admin');
const express = req('express');
const { Client } = req('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = req('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { makeHandler } = require(path.join(fnDir, 'mcp/server.js'));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('FIRESTORE_EMULATOR_HOST is not set; run under `firebase emulators:exec`.');
  process.exit(1);
}

admin.initializeApp({ projectId: 'demo-1p' });
const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const READ_KEY = 'read-key-'.padEnd(52, 'r');
const EDIT_KEY = 'edit-key-'.padEnd(52, 'e');
const LONG = `<p>${'word '.repeat(1200)}</p>`;

let passed = 0;
async function ok(name, run) {
  try { await run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.stack)); process.exitCode = 1; }
}

const RANK = { applied: 0, declined: 1, granted: 2, active: 3, completed: 4 };
const beta = (email) => db.collection('betaTesters').doc(String(email).toLowerCase());
async function advanceBetaStatus(_db, email, status, extra) {
  const snap = await beta(email).get();
  if (!snap.exists) return false;
  const cur = snap.data().status || 'applied';
  await beta(email).set({ ...(extra || {}), status: RANK[status] > RANK[cur] ? status : cur }, { merge: true });
  return true;
}
const helpers = {
  admin,
  getCompanyId: async () => 'co',
  applyGrant: async (_db, uid, slug, course, { note, grantedBy }) => {
    await db.doc(`users/${uid}`).set({ enrolledCourseSlugs: FV.arrayUnion(slug) }, { merge: true });
    await db.collection(`users/${uid}/purchases`).doc(`grant-${slug}`).set({ courseSlug: slug, mode: 'grant', note, grantedBy, status: 'granted' });
  },
  findUserByEmail: async (_db, email) => {
    const s = await db.collection('users').where('email', '==', String(email).toLowerCase()).limit(1).get();
    return s.empty ? null : s.docs[0];
  },
  markBetaGranted: (_db, email, { slug }) => advanceBetaStatus(db, email, 'granted', { betaGrantedSlugs: FV.arrayUnion(slug) }),
  markBetaActivated: (_db, email, uid) => advanceBetaStatus(db, email, 'active', { uid }),
  recordBetaApplication: async (_db, { name, email, phone, fields }, { source, addedBy, courseSlugs }) => {
    await beta(email).set({
      email, name, phone: phone || null, why: (fields || {}).why || null, status: 'applied',
      courseSlugs: courseSlugs && courseSlugs.length ? courseSlugs : ['icant'], source, addedBy, betaGrantedSlugs: []
    }, { merge: true });
  },
  advanceBetaStatus
};

async function seed() {
  const b = db.batch();
  b.set(db.doc('courses/1p-clc'), { title: '1P Certified Life Coach', status: 'live', contentSource: 'firestore' });
  b.set(db.doc('courses/1p-clc/modules/1'), { title: 'Foundations', sortOrder: 1, published: true, html: LONG });
  b.set(db.doc('courses/1p-clc/modules/2'), { title: 'The Framework', sortOrder: 2, published: false, html: LONG });
  b.set(db.doc('courses/1p-clc/modules/3'), { title: 'Sketch', sortOrder: 3, published: false, html: '<p>todo</p>' });
  b.set(db.doc('courses/focus'), { title: 'The Focus Tax', status: 'live', contentSource: 'firestore' });
  b.set(db.doc('courses/focus/modules/1'), { title: 'Focus One', sortOrder: 1, published: true, html: LONG });
  b.set(db.doc('courses/1p-clc-leader'), { title: '1P Certified Leader Coach', status: 'live' });
  b.set(db.doc('config/membership'), { includedSlugs: ['focus'] });
  b.set(db.doc('books/i-cant-audio'), { title: "I Can't", format: 'audio', status: 'live', tracks: [] });
  b.set(db.doc('products/icant-audiobook'), { name: "I Can't: The Audiobook", type: 'digital', price: 9.99, status: 'live', grantsBooks: ['i-cant-audio'] });
  b.set(db.doc('products/icant-paperback'), { name: "I Can't: Signed Paperback", type: 'physical', requiresShipping: true, price: 20, status: 'live' });
  b.set(db.doc('coupons/TAKEN'), { code: 'TAKEN', percentOff: 20, appliesTo: null, redemptions: 3, active: true });

  b.set(db.doc('users/carm1'), { displayName: 'Carmela Ruiz', email: 'carmela@example.com', enrolledCourseSlugs: ['1p-clc'] });
  b.set(db.doc('users/carm1/progress/1p-clc__m1'), { completed: true, completedAt: new Date(), notes: 'keep me' });
  b.set(db.doc('users/carm1/capstone/old'), { courseSlug: '1p-clc', status: 'revise', submittedAt: new Date(Date.now() - 9e8) });
  b.set(db.doc('users/carm1/capstone/new'), { courseSlug: '1p-clc', status: 'submitted', submittedAt: new Date(), url: 'https://example.com/v' });
  b.set(db.doc('users/buyer1'), { displayName: 'Bo Buyer', email: 'bo@example.com', enrolledCourseSlugs: ['focus'], membershipActive: true });
  b.set(db.doc('users/buyer1/purchases/p1'), { courseSlug: 'focus', mode: 'payment', status: 'paid', amount: 4900 });
  b.set(db.doc('users/lead1'), { displayName: 'Leo Leader', email: 'leo@example.com', enrolledCourseSlugs: ['1p-clc-leader'] });
  b.set(db.doc('betaTesters/carmela@example.com'), { name: 'Carmela Ruiz', email: 'carmela@example.com', status: 'active', courseSlugs: ['1p-clc'], betaGrantedSlugs: ['1p-clc'] });
  b.set(db.doc('betaTesters/newbie@example.com'), { name: 'New Person', email: 'newbie@example.com', status: 'applied', courseSlugs: ['icant'] });
  await b.commit();
}

function startServer({ editKey = EDIT_KEY, readKey = READ_KEY } = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const read = makeHandler({ getDb: () => db, getKey: () => readKey });
  const edit = makeHandler({ getDb: () => db, getKey: () => editKey, getReadKey: () => readKey, mount: 'mcp-edit', edit: helpers });
  app.all('/mcp', read);
  app.all('/mcp-edit', edit);
  app.all('/mcp-edit/:key', edit);
  return new Promise((resolve) => { const s = http.createServer(app).listen(0, () => resolve(s)); });
}

async function connect(base, mount, key) {
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/${mount}`), {
    requestInit: { headers: { Authorization: `Bearer ${key}` } }
  }));
  return client;
}

async function call(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  return { isError: !!r.isError, body: (() => { try { return JSON.parse(r.content[0].text); } catch (e) { return r.content[0].text; } })() };
}
const good = async (c, n, a) => { const r = await call(c, n, a); assert.ok(!r.isError, `${n}: ${JSON.stringify(r.body)}`); return r.body; };
const refused = async (c, n, a, re) => { const r = await call(c, n, a); assert.ok(r.isError && r.body.notDone, `${n} should refuse: ${JSON.stringify(r.body)}`); if (re) assert.match(r.body.notDone, re); };
const get = async (p) => { const s = await db.doc(p).get(); return s.exists ? s.data() : null; };
const auditCount = async () => (await db.collection('mcpAuditLog').get()).size;
const post = (base, p, key) => fetch(`${base}${p}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
});

(async () => {
  await seed();
  const srv = await startServer();
  const base = `http://127.0.0.1:${srv.address().port}`;

  await ok('edit endpoint: no key, wrong key and the READ key are all 401', async () => {
    assert.strictEqual((await post(base, '/mcp-edit')).status, 401);
    assert.strictEqual((await post(base, '/mcp-edit', 'nope')).status, 401);
    assert.strictEqual((await post(base, '/mcp-edit', READ_KEY)).status, 401);
    assert.strictEqual((await post(base, `/mcp-edit/${READ_KEY}`)).status, 401);
  });

  await ok('read endpoint: the edit key is 401, and it lists no change tools', async () => {
    assert.strictEqual((await post(base, '/mcp', EDIT_KEY)).status, 401);
    const c = await connect(base, 'mcp', READ_KEY);
    const { tools } = await c.listTools();
    assert.strictEqual(tools.length, 5);
    assert.ok(tools.every((t) => t.annotations.readOnlyHint === true));
    const r = await c.callTool({ name: 'grant_course_access', arguments: { uid: 'lead1', courseId: 'focus' } }).catch((e) => ({ isError: true, e }));
    assert.ok(r.isError, 'a change tool must not be callable on /mcp');
    assert.deepStrictEqual((await get('users/lead1')).enrolledCourseSlugs, ['1p-clc-leader']);
    await c.close();
  });

  await ok('same value for both keys → the edit endpoint refuses everything', async () => {
    const s2 = await startServer({ editKey: READ_KEY });
    const b2 = `http://127.0.0.1:${s2.address().port}`;
    assert.strictEqual((await post(b2, '/mcp-edit', READ_KEY)).status, 401);
    s2.close();
  });

  const c = await connect(base, 'mcp-edit', EDIT_KEY);

  await ok('edit endpoint lists 5 lookups + 8 change tools, flagged correctly', async () => {
    const { tools } = await c.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepStrictEqual(names, ['course_overview', 'create_promo_code', 'find_member', 'get_member_progress', 'grant_course_access',
      'import_prospects', 'list_beta_testers', 'list_members', 'mark_module_complete', 'remove_course_access', 'review_capstone',
      'set_modules_published', 'upsert_beta_tester']);
    const ro = tools.filter((t) => t.annotations.readOnlyHint === true).map((t) => t.name);
    assert.strictEqual(ro.length, 5);
    const destructive = tools.filter((t) => t.annotations.destructiveHint === true).map((t) => t.name).sort();
    assert.deepStrictEqual(destructive, ['remove_course_access', 'set_modules_published']);
    assert.ok((await good(c, 'find_member', { query: 'carm' })).matches.length === 1);
  });

  await ok('lookups and refusals write no audit rows', async () => {
    await refused(c, 'grant_course_access', { uid: 'nobody', courseId: 'focus' }, /No member account/);
    await refused(c, 'grant_course_access', { uid: 'carm1', courseId: 'nope-course' }, /No course matches/);
    await refused(c, 'grant_course_access', { uid: 'carm1', courseId: '1p-clc' }, /already enrolled/);
    await refused(c, 'grant_course_access', { courseId: 'focus' }, /uid or an email/);
    assert.strictEqual(await auditCount(), 0);
  });

  await ok('grant_course_access: enrolls, by email and course title, and is audited', async () => {
    const r = await good(c, 'grant_course_access', { email: 'Leo@Example.com', courseId: 'focus tax', note: 'gift' });
    assert.strictEqual(r.courseId, 'focus');
    assert.deepStrictEqual((await get('users/lead1')).enrolledCourseSlugs.sort(), ['1p-clc-leader', 'focus']);
    const a = (await db.collection('mcpAuditLog').get()).docs[0].data();
    assert.strictEqual(a.tool, 'grant_course_access');
    assert.strictEqual(a.target.uid, 'lead1');
    assert.strictEqual(a.actor, 'mcp-edit');
    assert.ok(a.at && a.result.ok);
  });

  await ok('remove_course_access: refuses a paid course, removes a granted one, keeps progress', async () => {
    await refused(c, 'remove_course_access', { uid: 'buyer1', courseId: 'focus' }, /paid for/);
    assert.deepStrictEqual((await get('users/buyer1')).enrolledCourseSlugs, ['focus']);
    await refused(c, 'remove_course_access', { uid: 'buyer1', courseId: '1p-clc' }, /not enrolled/);
    const forced = await good(c, 'remove_course_access', { uid: 'buyer1', courseId: 'focus', evenIfPaid: true });
    assert.ok(forced.wasPaid && /membership still includes/.test(forced.note));

    const r = await good(c, 'remove_course_access', { uid: 'carm1', courseId: '1p-clc' });
    assert.strictEqual(r.wasPaid, false);
    assert.deepStrictEqual((await get('users/carm1')).enrolledCourseSlugs, []);
    assert.deepStrictEqual((await get('betaTesters/carmela@example.com')).betaGrantedSlugs, []);
    assert.strictEqual((await get('users/carm1/progress/1p-clc__m1')).notes, 'keep me');
    const rev = (await db.collection('users/carm1/purchases').get()).docs.map((d) => d.data());
    assert.ok(rev.some((p) => p.mode === 'revoke' && p.revokedBy === 'mcp-edit'));
    await good(c, 'grant_course_access', { uid: 'carm1', courseId: '1p-clc' });
  });

  await ok('mark_module_complete: namespaced and bare ids, undo, drafts refused', async () => {
    await refused(c, 'mark_module_complete', { uid: 'carm1', courseId: '1p-clc', moduleId: 2 }, /no published module 2/);
    await refused(c, 'mark_module_complete', { uid: 'carm1', courseId: '1p-clc', moduleId: 1 }, /already completed/);
    await good(c, 'mark_module_complete', { uid: 'lead1', courseId: '1p-clc-leader', moduleId: 3 });
    const bare = await get('users/lead1/progress/3');
    assert.ok(bare.completed === true && bare.completedAt && bare.markedBy === 'mcp-edit');
    await good(c, 'mark_module_complete', { uid: 'carm1', courseId: '1p-clc', moduleId: 1, completed: false });
    const p = await get('users/carm1/progress/1p-clc__m1');
    assert.ok(p.completed === false && p.completedAt === null && p.notes === 'keep me');
    await good(c, 'mark_module_complete', { uid: 'carm1', courseId: '1p-clc', moduleId: '1' });
    const view = await good(c, 'get_member_progress', { uid: 'carm1', courseId: '1p-clc' });
    assert.strictEqual(view.courses[0].modulesCompleted, 1);
  });

  await ok('review_capstone: latest submission, feedback required to send back', async () => {
    await refused(c, 'review_capstone', { uid: 'lead1', decision: 'approved' }, /has not submitted/);
    await refused(c, 'review_capstone', { uid: 'carm1', decision: 'revise' }, /needs feedback/);
    const r = await good(c, 'review_capstone', { uid: 'carm1', decision: 'approved', feedback: 'Strong presence.', scores: { presence: 5, questions: 4 } });
    assert.strictEqual(r.submissionId, 'new');
    const cap = await get('users/carm1/capstone/new');
    assert.ok(cap.status === 'approved' && cap.reviewedBy === 'mcp-edit' && cap.rubricScores.presence === 5 && cap.url);
    assert.strictEqual((await get('users/carm1/capstone/old')).status, 'revise');
    await refused(c, 'review_capstone', { uid: 'carm1', decision: 'approved' }, /no capstone awaiting review/);
    await good(c, 'review_capstone', { uid: 'carm1', decision: 'revise', feedback: 'Redo the close.', submissionId: 'new' });
    assert.strictEqual((await get('users/carm1/capstone/new')).status, 'revise');
  });

  await ok('upsert_beta_tester: add, update, status rules, never grants access', async () => {
    await refused(c, 'upsert_beta_tester', { email: 'not-an-email' }, /valid email/);
    await refused(c, 'upsert_beta_tester', { email: 'fresh@example.com' }, /Give a name/);
    await refused(c, 'upsert_beta_tester', { email: 'fresh@example.com', name: 'F', courseIds: ['zzz'] }, /No course matches/);
    assert.strictEqual(await get('betaTesters/fresh@example.com'), null);
    const a = await good(c, 'upsert_beta_tester', { email: 'Fresh@Example.com', name: 'Fran Fresh', courseIds: ['Life Coach'], cohort: 'B2' });
    assert.ok(a.status === 'applied' && a.changed.includes('added'));
    const rec = await get('betaTesters/fresh@example.com');
    assert.ok(rec.addedBy === 'mcp-edit' && rec.cohort === 'B2');
    assert.deepStrictEqual(rec.courseSlugs, ['1p-clc']);

    await good(c, 'upsert_beta_tester', { email: 'newbie@example.com', courseIds: ['focus'], note: 'met at event' });
    assert.deepStrictEqual((await get('betaTesters/newbie@example.com')).courseSlugs, ['focus']);
    await good(c, 'upsert_beta_tester', { email: 'newbie@example.com', status: 'declined' });
    await good(c, 'upsert_beta_tester', { email: 'newbie@example.com', status: 'applied' });
    assert.strictEqual((await get('betaTesters/newbie@example.com')).status, 'applied');

    await refused(c, 'upsert_beta_tester', { email: 'carmela@example.com', status: 'declined' }, /already have beta access/);
    await refused(c, 'upsert_beta_tester', { email: 'carmela@example.com', status: 'applied' }, /undo a decision/);
    const skip = await good(c, 'upsert_beta_tester', { email: 'carmela@example.com', courseIds: ['focus'] });
    assert.match(skip.note, /Courses were not changed/);
    assert.ok(!(await get('users/carm1')).enrolledCourseSlugs.includes('focus'));
    const done = await good(c, 'upsert_beta_tester', { email: 'carmela@example.com', status: 'completed' });
    assert.strictEqual(done.status, 'completed');
  });

  await ok('set_modules_published: dry run, short-lesson guard, publish, unpublish', async () => {
    const before = await auditCount();
    const dry = await good(c, 'set_modules_published', { courseId: '1p-clc', moduleIds: [2], published: true, dryRun: true });
    assert.deepStrictEqual(dry.wouldChange, ['2']);
    assert.strictEqual((await get('courses/1p-clc/modules/2')).published, false);
    await refused(c, 'set_modules_published', { courseId: '1p-clc', moduleIds: [2, 3], published: true }, /look unfinished/);
    assert.strictEqual((await get('courses/1p-clc/modules/2')).published, false);
    await refused(c, 'set_modules_published', { courseId: '1p-clc', moduleIds: [2, 44], published: true }, /no lesson 44/);
    await refused(c, 'set_modules_published', { courseId: '1p-clc', moduleIds: [1], published: true }, /already published/);

    const r = await good(c, 'set_modules_published', { courseId: 'life coach', moduleIds: [1, 2], published: true });
    assert.deepStrictEqual(r.published, ['2']);
    const m2 = await get('courses/1p-clc/modules/2');
    assert.ok(m2.published === true && m2.updatedBy === 'mcp-edit' && m2.html === LONG && m2.title === 'The Framework');
    assert.strictEqual((await good(c, 'get_member_progress', { uid: 'carm1', courseId: '1p-clc' })).courses[0].modulesTotal, 2);

    const u = await good(c, 'set_modules_published', { courseId: '1p-clc', moduleIds: [2], published: false });
    assert.deepStrictEqual(u.unpublished, ['2']);
    assert.strictEqual((await get('courses/1p-clc/modules/2')).published, false);
    // dry run is audited too (it is a call on a change tool); refusals are not.
    assert.strictEqual(await auditCount(), before + 3);
  });

  await ok('create_promo_code: one item only, free codes are capped and digital, never overwrites', async () => {
    const before = await auditCount();
    const free = { code: 'danielaudio', percentOff: 100, productId: 'audiobook', maxUses: 1 };
    await refused(c, 'create_promo_code', { ...free, code: 'no spaces' }, /3 to 40 characters/);
    await refused(c, 'create_promo_code', { code: 'X1Y', percentOff: 100, maxUses: 1 }, /exactly one item/);
    await refused(c, 'create_promo_code', { ...free, courseId: 'focus' }, /exactly one item/);
    await refused(c, 'create_promo_code', { ...free, maxUses: undefined }, /needs maxUses/);
    await refused(c, 'create_promo_code', { ...free, productId: 'paperback' }, /cannot be given away/);
    await refused(c, 'create_promo_code', { ...free, productId: "i can't" }, /matches several products/);
    await refused(c, 'create_promo_code', { ...free, productId: 'nope' }, /No product matches/);
    await refused(c, 'create_promo_code', { ...free, expiresOn: '2020-01-01' }, /already passed/);
    await refused(c, 'create_promo_code', { ...free, expiresOn: '2031-02-31' }, /real date/);
    await refused(c, 'create_promo_code', { ...free, code: 'taken' }, /already exists/);
    assert.strictEqual((await get('coupons/TAKEN')).redemptions, 3, 'an existing code is left exactly as it was');
    assert.strictEqual(await get('coupons/DANIELAUDIO'), null);
    assert.strictEqual(await auditCount(), before, 'refusals write nothing');

    const r = await good(c, 'create_promo_code', free);
    assert.strictEqual(r.code, 'DANIELAUDIO');
    assert.strictEqual(r.discount, 'Free (comp)');
    assert.strictEqual(r.validFor, "I Can't: The Audiobook");
    assert.strictEqual(r.link, 'https://the1pnation.com/listen?book=i-cant-audio&promo=DANIELAUDIO');
    assert.strictEqual(r.emailSent, false);
    // The shape checkout's resolveCoupon and the Manage Store table read.
    const d = await get('coupons/DANIELAUDIO');
    assert.deepStrictEqual(
      { code: d.code, percentOff: d.percentOff, amountOff: d.amountOff, appliesTo: d.appliesTo, maxRedemptions: d.maxRedemptions, redemptions: d.redemptions, active: d.active, expiresAt: d.expiresAt, createdBy: d.createdBy },
      { code: 'DANIELAUDIO', percentOff: 100, amountOff: null, appliesTo: { kind: 'product', ids: ['icant-audiobook'] }, maxRedemptions: 1, redemptions: 0, active: true, expiresAt: null, createdBy: 'mcp-edit' });
    assert.ok(d.createdAt);
    await refused(c, 'create_promo_code', free, /already exists/);

    // A discount for a course: no cap needed, expiry runs through that day in Chicago, no listen link.
    const p = await good(c, 'create_promo_code', { code: 'FOCUS-20', percentOff: 20, courseId: 'focus tax', expiresOn: '2031-03-05' });
    assert.strictEqual(p.discount, '20% off');
    assert.strictEqual(p.validFor, 'The Focus Tax');
    assert.strictEqual(p.maxUses, null);
    assert.ok(!('link' in p));
    const f = await get('coupons/FOCUS-20');
    assert.deepStrictEqual(f.appliesTo, { kind: 'course', ids: ['focus'] });
    assert.strictEqual(f.expiresAt.toDate().toISOString(), '2031-03-06T05:59:59.000Z');
    // A paperback can still carry a discount, just not a free code.
    await good(c, 'create_promo_code', { code: 'PAPER10', percentOff: 10, productId: 'icant-paperback' });
    assert.strictEqual(await auditCount(), before + 3);
  });

  await ok('import_prospects: adds, holds the unsure, skips the known, and is safe to repeat', async () => {
    const contacts = db.collection('companies/co/contacts');
    await contacts.doc('jane').set({ name: 'Jane Smith', email: 'jane@example.com', stage: 'new', tags: [], createdAt: new Date() });
    const people = [{ name: 'Jane Smith', email: 'jane@example.com' }, { name: 'Jane Smith', email: 'other@example.com' }, { name: 'New Person', phone: '(405) 555-0111' }];
    const args = { people, listTag: 'Public agent list' };
    const dry = await good(c, 'import_prospects', { ...args, dryRun: true });
    assert.deepStrictEqual([dry.added, dry.addedForReview, dry.alreadyInCrm, (await contacts.get()).size], [1, 1, 1, 1]);
    const r = await good(c, 'import_prospects', args);
    assert.deepStrictEqual([r.added, r.addedForReview, r.alreadyInCrm, (await contacts.get()).size], [1, 1, 1, 3]);
    assert.ok((await contacts.get()).docs.every((d) => !('_automationSuppressed' in d.data())));
    const again = await good(c, 'import_prospects', args);
    assert.deepStrictEqual([again.added, again.addedForReview, (await contacts.get()).size], [0, 0, 3]);
    assert.ok(!/example\.com|555/.test(JSON.stringify((await db.collection('mcpAuditLog').where('tool', '==', 'import_prospects').get()).docs.map((d) => d.data()))));
  });

  await ok('every audit row names its tool, target and time; nothing sensitive in it', async () => {
    const rows = (await db.collection('mcpAuditLog').get()).docs.map((d) => d.data());
    assert.ok(rows.length >= 15);
    rows.forEach((r) => assert.ok(r.tool && r.at && r.actor === 'mcp-edit' && r.args && r.result));
    const blob = JSON.stringify(rows);
    assert.ok(!blob.includes(EDIT_KEY) && !blob.includes(READ_KEY));
  });

  await c.close();
  srv.close();
  console.log(`\n${passed} checks passed.`);
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
