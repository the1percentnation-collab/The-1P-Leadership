// End-to-end: the MCP handler against the Firestore emulator, driven by the
// official MCP client over Streamable HTTP (the same protocol path the MCP
// Inspector and claude.ai use).
//
// Run from the repo root:
//   cd tests && npm run e2e:mcp
// which is: firebase emulators:exec --only firestore --project demo-1p "node tests/mcp-e2e.test.cjs"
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
const { collectDigest, renderText, makeDigestHandler, makeProgressNotifier } = require(path.join(fnDir, 'mcp/digest.js'));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('FIRESTORE_EMULATOR_HOST is not set; run under `firebase emulators:exec`.');
  process.exit(1);
}

admin.initializeApp({ projectId: 'demo-1p' });
const db = admin.firestore();
const TS = admin.firestore.Timestamp;
const KEY = 'test-key-'.padEnd(52, 'x');
const now = Date.now();
const daysAgo = (n) => TS.fromMillis(now - n * 86400000);

let passed = 0;
async function ok(name, run) {
  try { await run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.stack)); process.exitCode = 1; }
}

async function seed() {
  const b = db.batch();
  b.set(db.doc('courses/1p-clc'), { title: '1P Certified Life Coach', status: 'live', contentSource: 'firestore' });
  ['Foundations of 1P Coaching', 'The A.L.I.G.N. Framework', 'Leadership of Self and Session', 'Identity Work']
    .forEach((t, i) => b.set(db.doc(`courses/1p-clc/modules/${i + 1}`), { title: t, sortOrder: i + 1, published: true }));
  b.set(db.doc('courses/1p-clc/modules/9'), { title: 'Draft lesson', published: false });
  b.set(db.doc('courses/icant'), { title: "I Can't", status: 'live' });
  b.set(db.doc('courses/1p-clc-leader'), { title: '1P Certified Leader Coach', status: 'coming-soon' });
  b.set(db.doc('config/membership'), { includedSlugs: ['icant'] });
  // A course still being written (one published module, one draft) and a bundle.
  b.set(db.doc('courses/solo'), { title: 'Solo Course', status: 'live', contentSource: 'firestore' });
  b.set(db.doc('courses/solo/modules/1'), { title: 'Only Published Lesson', sortOrder: 1, published: true });
  b.set(db.doc('courses/solo/modules/2'), { title: 'Draft Two', sortOrder: 2, published: false });
  b.set(db.doc('courses/bundle-x'), { title: 'The Bundle', status: 'bundle' });
  b.set(db.doc('users/solo1'), {
    displayName: 'Sam Solo', email: 'sam@example.com', enrolledCourseSlugs: ['solo', 'bundle-x'],
    createdAt: daysAgo(100), lastActiveAt: daysAgo(60)
  });
  b.set(db.doc('users/solo1/progress/solo__m1'), { completed: true, completedAt: daysAgo(60) });

  b.set(db.doc('users/carm1'), {
    displayName: 'Carmela Ruiz', email: 'carmela@example.com', role: 'user', tier: 'individual',
    enrolledCourseSlugs: ['1p-clc'], createdAt: daysAgo(3), lastActiveAt: daysAgo(1),
    stripeCustomerId: 'cus_SECRET', phone: '+15555550123', fcmTokens: ['tok']
  });
  b.set(db.doc('users/carm1/progress/1p-clc__m1'), { completed: true, completedAt: daysAgo(10), courseSlug: '1p-clc', moduleId: 1 });
  b.set(db.doc('users/carm1/progress/1p-clc__m2'), { completed: true, completedAt: daysAgo(2), courseSlug: '1p-clc', moduleId: 2 });
  b.set(db.doc('users/carm1/capstone/c1'), { courseSlug: '1p-clc', status: 'submitted', submittedAt: daysAgo(1), notes: 'n'.repeat(900) });
  b.set(db.doc('users/carm1/examAttempts/a1'), { courseSlug: '1p-clc', status: 'finished', score: 84, passed: true, finishedAt: daysAgo(1) });

  b.set(db.doc('users/lead1'), {
    displayName: 'Leo Leader', email: 'leo@example.com', enrolledCourseSlugs: ['1p-clc-leader'],
    currentModule: 2, createdAt: daysAgo(90), lastActiveAt: daysAgo(30)
  });
  b.set(db.doc('users/lead1/progress/0'), { completed: true, completedAt: daysAgo(40), notes: 'My leadership definition '.repeat(40) });
  b.set(db.doc('users/lead1/progress/1'), { completed: true, completedAt: daysAgo(31) });

  b.set(db.doc('users/mem1'), {
    displayName: 'Mia Member', email: 'mia@example.com', membershipActive: true,
    createdAt: daysAgo(20), lastActiveAt: daysAgo(5)
  });
  b.set(db.doc('users/mem1/progress/icant__m0'), { completed: true, completedAt: daysAgo(5) });

  b.set(db.doc('betaTesters/carmela@example.com'), { name: 'Carmela Ruiz', status: 'active', courseSlugs: ['1p-clc'], appliedAt: daysAgo(4), phone: '+15555550123' });
  b.set(db.doc('betaTesters/newbie@example.com'), { name: 'New Person', status: 'applied', courseSlugs: ['icant'], appliedAt: daysAgo(2) });
  await b.commit();
}

function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const h = makeHandler({ getDb: () => db, getKey: () => KEY });
  app.all('/mcp', h);
  app.all('/mcp/:key', h);
  return new Promise((resolve) => {
    const s = http.createServer(app).listen(0, () => resolve(s));
  });
}

async function connect(base, { header = true, pathKey = false } = {}) {
  const url = new URL(pathKey ? `${base}/mcp/${KEY}` : `${base}/mcp`);
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: header ? { headers: { Authorization: `Bearer ${KEY}` } } : {}
  });
  await client.connect(transport);
  return client;
}

async function call(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, `${name} returned an error: ${JSON.stringify(r.content)}`);
  return JSON.parse(r.content[0].text);
}

(async () => {
  await seed();
  const srv = await startServer();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const initBody = JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'curl', version: '1' } }
  });
  const post = (p, headers, body = initBody) => fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body
  });

  await ok('no key → 401 with an empty body', async () => {
    const r = await post('/mcp', {});
    assert.strictEqual(r.status, 401);
    assert.strictEqual(await r.text(), '');
  });
  await ok('wrong key → 401', async () => {
    assert.strictEqual((await post('/mcp', { Authorization: 'Bearer nope' })).status, 401);
    assert.strictEqual((await post('/mcp/nope', {})).status, 401);
  });
  await ok('GET and DELETE → 405 when authorized', async () => {
    for (const method of ['GET', 'DELETE']) {
      const r = await fetch(`${base}/mcp`, { method, headers: { Authorization: `Bearer ${KEY}` } });
      assert.strictEqual(r.status, 405);
    }
  });
  await ok('body over 100 KB → 413', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(110 * 1024) } });
    assert.strictEqual((await post('/mcp', { Authorization: `Bearer ${KEY}` }, big)).status, 413);
  });
  await ok('raw initialize over HTTP (what curl sees)', async () => {
    const r = await post('/mcp', { Authorization: `Bearer ${KEY}` });
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.result.serverInfo.name, '1p-portal');
    console.log('    initialize →', JSON.stringify(j.result).slice(0, 220));
  });

  const client = await connect(base);
  await ok('tools/list: five tools, all readOnlyHint', async () => {
    const { tools } = await client.listTools();
    assert.deepStrictEqual(tools.map((t) => t.name).sort(),
      ['course_overview', 'find_member', 'get_member_progress', 'list_beta_testers', 'list_members']);
    tools.forEach((t) => assert.strictEqual(t.annotations.readOnlyHint, true, t.name));
  });
  await ok('path-key URL works with no header', async () => {
    const c2 = await connect(base, { header: false, pathKey: true });
    const r = await call(c2, 'find_member', { query: 'leo' });
    assert.strictEqual(r.matches[0].uid, 'lead1');
    await c2.close();
  });

  await ok('find_member "Carmela"', async () => {
    const r = await call(client, 'find_member', { query: 'Carmela' });
    console.log('    find_member("Carmela") →', JSON.stringify(r));
    assert.strictEqual(r.matches.length, 1);
    assert.strictEqual(r.matches[0].email, 'carmela@example.com');
    assert.match(r.matches[0].lastActive, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-0[56]:00$/);
    const s = JSON.stringify(r);
    assert.ok(!s.includes('cus_SECRET') && !s.includes('5555550123') && !s.includes('tok'));
  });
  await ok('find_member with no match → notFound, not an error', async () => {
    assert.ok((await call(client, 'find_member', { query: 'zzzz' })).notFound);
  });

  await ok('get_member_progress: Life Coach, by email, course by title', async () => {
    const r = await call(client, 'get_member_progress', { email: 'CARMELA@example.com', courseId: 'life coach' });
    console.log('    get_member_progress →', JSON.stringify(r).slice(0, 400) + '…');
    const c = r.courses[0];
    assert.strictEqual(c.courseId, '1p-clc');
    assert.strictEqual(c.modulesTotal, 4, 'draft lesson must not count');
    assert.strictEqual(c.modulesCompleted, 2);
    assert.strictEqual(c.percentComplete, 50);
    assert.strictEqual(c.currentModule, 'Leadership of Self and Session');
    assert.strictEqual(c.modules[1].title, 'The A.L.I.G.N. Framework');
    assert.strictEqual(c.capstone.status, 'submitted');
    assert.strictEqual(c.exam.bestScore, 84);
    assert.ok(!JSON.stringify(r).includes('cus_SECRET'));
  });
  await ok('get_member_progress: Leader Coach (bare ids, currentModule, truncated notes)', async () => {
    const r = await call(client, 'get_member_progress', { uid: 'lead1' });
    const c = r.courses.find((x) => x.courseId === '1p-clc-leader');
    assert.strictEqual(c.modulesCompleted, 2);
    assert.strictEqual(c.modulesTotal, 7);
    assert.strictEqual(c.currentModule, 'Mindset Mastery for Leaders');
    assert.ok(c.modules[0].notes.length <= 501);
  });
  await ok('get_member_progress: membership opens icant', async () => {
    const r = await call(client, 'get_member_progress', { uid: 'mem1' });
    const c = r.courses.find((x) => x.courseId === 'icant');
    assert.ok(c && c.hasAccess && c.modulesCompleted === 1 && c.modules[0].title === 'Start Here: How This Works');
  });
  await ok('caught up on a course with drafts is not "completed"; bundles are hidden', async () => {
    const r = await call(client, 'get_member_progress', { uid: 'solo1' });
    assert.deepStrictEqual(r.courses.map((c) => c.courseId), ['solo']);
    const c = r.courses[0];
    assert.strictEqual(c.status, 'caught_up');
    assert.strictEqual(c.modulesNotYetPublished, 1);
    assert.match(c.note, /1 of 2 modules are published/);
    const lm = await call(client, 'list_members', { status: 'caught_up' });
    assert.deepStrictEqual(lm.rows.map((x) => x.uid), ['solo1']);
    const ov = await call(client, 'course_overview', { courseId: 'solo' });
    assert.deepStrictEqual([ov.courses[0].caughtUp, ov.courses[0].completed, ov.courses[0].inactive14Days], [1, 0, 0]);
  });
  await ok('get_member_progress: unknown member / course → notFound', async () => {
    assert.ok((await call(client, 'get_member_progress', { email: 'ghost@example.com' })).notFound);
    assert.ok((await call(client, 'get_member_progress', { uid: 'carm1', courseId: 'underwater basket' })).notFound);
    assert.ok((await call(client, 'get_member_progress', {})).notFound);
  });

  await ok('list_members: sorted by last active, filters work', async () => {
    const all = await call(client, 'list_members', {});
    assert.deepStrictEqual(all.rows.map((r) => r.uid), ['carm1', 'mem1', 'lead1', 'solo1']);
    const active = await call(client, 'list_members', { activeWithinDays: 7 });
    assert.deepStrictEqual(active.rows.map((r) => r.uid), ['carm1', 'mem1']);
    const lc = await call(client, 'list_members', { courseId: '1p-clc', status: 'in_progress' });
    assert.deepStrictEqual(lc.rows.map((r) => r.uid), ['carm1']);
    assert.ok((await call(client, 'list_members', { status: 'completed' })).notFound);
  });

  await ok('course_overview', async () => {
    const r = await call(client, 'course_overview', {});
    console.log('    course_overview →', JSON.stringify(r.courses));
    const clc = r.courses.find((c) => c.courseId === '1p-clc');
    assert.deepStrictEqual([clc.enrolled, clc.inProgress, clc.capstonesSubmitted, clc.inactive14Days], [1, 1, 1, 0]);
    const leader = r.courses.find((c) => c.courseId === '1p-clc-leader');
    assert.strictEqual(leader.inactive14Days, 1);
  });

  await ok('list_beta_testers: account match on email, no phone', async () => {
    const r = await call(client, 'list_beta_testers', {});
    const carm = r.testers.find((t) => t.email === 'carmela@example.com');
    const newbie = r.testers.find((t) => t.email === 'newbie@example.com');
    assert.strictEqual(carm.hasAccount, true);
    assert.strictEqual(carm.courseRequested, '1P Certified Life Coach');
    assert.strictEqual(newbie.hasAccount, false);
    assert.ok(!JSON.stringify(r).includes('5555550123'));
  });
  await client.close();

  await ok('nothing was written by the MCP calls', async () => {
    const users = await db.collection('users').get();
    assert.strictEqual(users.size, 4);
    const carm = (await db.doc('users/carm1').get()).data();
    assert.strictEqual(carm.lastActiveAt.toMillis(), daysAgo(1).toMillis());
  });

  await ok('owner digest content', async () => {
    const d = await collectDigest(db, now);
    const text = renderText(d);
    console.log(text.split('\n').map((l) => '    | ' + l).join('\n'));
    assert.deepStrictEqual(d.newSignups.map((s) => s.name), ['Carmela Ruiz']);
    assert.strictEqual(d.newBeta.length, 2);
    assert.strictEqual(d.capstones.length, 1);
    assert.deepStrictEqual(d.followUp.map((f) => f.name), ['Leo Leader']);
    const carm = d.members.find((m) => m.name === 'Carmela Ruiz');
    assert.strictEqual(carm.modulesThisWeek, 1);
  });

  await ok('ownerDigest handler: secret gate, dry run, send', async () => {
    process.env.CRM_TICK_SECRET = 'tick-secret';
    const sent = [];
    const h = makeDigestHandler({
      getDb: () => db, sendEmail: async (m) => { sent.push(m); return {}; }, emailConfigured: () => true,
      timingSafeEqualStr: (a, b) => a === b, to: 'owner@example.com', from: { email: 'from@example.com' }
    });
    const res = () => { const r = { code: 200, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
    const mk = (secret, query = {}) => ({ method: 'POST', query, get: (n) => (n === 'X-Tick-Secret' ? secret : '') });
    let r = res(); await h(mk('wrong'), r); assert.strictEqual(r.code, 403);
    r = res(); await h(mk('tick-secret', { dryRun: '1' }), r); assert.ok(r.body.dryRun && sent.length === 0);
    r = res(); await h(mk('tick-secret'), r); assert.ok(r.body.sent && sent.length === 1 && sent[0].to === 'owner@example.com');
  });

  await ok('progress alert: off by default, fires on a fresh completion when on', async () => {
    const sent = [];
    const n = makeProgressNotifier({ getDb: () => db, sendEmail: async (m) => { sent.push(m); }, emailConfigured: () => true, to: 'o@example.com', from: { email: 'f@example.com' } });
    const ev = { params: { uid: 'carm1', docId: '1p-clc__m3' }, data: {
      before: { exists: false }, after: { exists: true, data: () => ({ completed: true }) } } };
    delete process.env.NOTIFY_ON_PROGRESS;
    await n(ev); assert.strictEqual(sent.length, 0);
    process.env.NOTIFY_ON_PROGRESS = 'true';
    await n(ev); assert.strictEqual(sent.length, 1);
    assert.match(sent[0].subject, /Carmela Ruiz finished Leadership of Self and Session/);
    await n({ ...ev, data: { before: { exists: true, data: () => ({ completed: true }) }, after: ev.data.after } });
    assert.strictEqual(sent.length, 1, 'already-complete module must not re-alert');
  });

  srv.close();
  console.log(`\n${passed} checks passed.`);
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
