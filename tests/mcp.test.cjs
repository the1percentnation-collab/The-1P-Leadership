// Unit checks for the 1P Portal MCP connector (functions/mcp). No emulator.
// Run: node tests/mcp.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const fn = (p) => path.join(root, 'functions', p);
const { CODE_COURSES } = require(fn('mcp/course-meta.js'));
const data = require(fn('mcp/data.js'));
const server = require(fn('mcp/server.js'));

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

ok('hardcoded module titles still match the browser source', () => {
  const src = {
    '1p-clc-leader': fs.readFileSync(path.join(root, 'public/js/modules.js'), 'utf8'),
    icant: fs.readFileSync(path.join(root, 'public/js/icant-course.js'), 'utf8')
  };
  Object.entries(CODE_COURSES).forEach(([slug, c]) => {
    c.modules.forEach((m) => {
      const t = m.title.replace(/'/g, "\\'");
      assert.ok(src[slug].includes(m.title) || src[slug].includes(t),
        `${slug} module ${m.id} "${m.title}" is no longer in the browser source; update functions/mcp/course-meta.js`);
    });
  });
});

ok('progress ids follow each course\'s scheme', () => {
  assert.strictEqual(CODE_COURSES['1p-clc-leader'].progressId(3), '3');
  assert.strictEqual(CODE_COURSES.icant.progressId(3), 'icant__m3');
});

ok('dates render as ISO in America/Chicago (CST and CDT)', () => {
  assert.strictEqual(data.isoChicago(Date.UTC(2026, 11, 3, 2, 0, 0)), '2026-12-02T20:00:00-06:00');
  assert.strictEqual(data.isoChicago(Date.UTC(2026, 6, 1, 17, 30, 0)), '2026-07-01T12:30:00-05:00');
  assert.strictEqual(data.isoChicago(null), null);
});

ok('notes are truncated to 500 characters', () => {
  assert.strictEqual(data.clip('x'.repeat(800)).length, 501);
  assert.strictEqual(data.clip('  '), null);
});

ok('find_member matches partial, case-insensitive names and emails', () => {
  const users = [
    { uid: 'a', displayName: 'Carmela Ruiz', email: 'cr@example.com', stripeCustomerId: 'cus_x', phone: '+15555550100' },
    { uid: 'b', displayName: 'Bob', email: 'carmelafan@example.com' },
    { uid: 'c', displayName: 'Zed', email: 'zed@example.com' }
  ];
  const r = data.findMembers(users, 'CARM');
  assert.deepStrictEqual(r.map((x) => x.uid), ['a', 'b']);
  const json = JSON.stringify(r);
  assert.ok(!json.includes('cus_') && !json.includes('5555550100'), 'sensitive fields leaked');
});

ok('member summary is an allow-list', () => {
  const s = data.memberSummary({ uid: 'u', email: 'e@x.co', fcmTokens: ['t'], stripe: { id: 'cus' }, referralToken: 'r' });
  assert.deepStrictEqual(Object.keys(s).sort(),
    ['created', 'email', 'lastActive', 'membershipActive', 'name', 'role', 'tier', 'uid']);
});

function fakeReq({ auth, path: p = '/mcp' } = {}) {
  return { path: p, get: (h) => (h.toLowerCase() === 'authorization' ? auth : undefined) };
}
const KEY = 'k'.repeat(48);

ok('auth: bearer header, path key, and rejections', () => {
  assert.strictEqual(server.authorized(fakeReq({ auth: `Bearer ${KEY}` }), KEY), true);
  assert.strictEqual(server.authorized(fakeReq({ path: `/mcp/${KEY}` }), KEY), true);
  assert.strictEqual(server.authorized(fakeReq({ path: `/${KEY}` }), KEY), true);
  assert.strictEqual(server.authorized(fakeReq({}), KEY), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: 'Bearer wrong' }), KEY), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: `Bearer ${KEY}x` }), KEY), false);
  // An unset or short secret fails closed, even if the caller sends the same value.
  assert.strictEqual(server.authorized(fakeReq({ auth: 'Bearer ' }), ''), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: 'Bearer short' }), 'short'), false);
});

ok('edit endpoint auth: own key only, never the read key, never when both match', () => {
  const EDIT = 'e'.repeat(48);
  const opts = { mount: 'mcp-edit', mustDifferFrom: KEY };
  assert.strictEqual(server.authorized(fakeReq({ auth: `Bearer ${EDIT}` }), EDIT, opts), true);
  assert.strictEqual(server.authorized(fakeReq({ path: `/mcp-edit/${EDIT}` }), EDIT, opts), true);
  assert.strictEqual(server.authorized(fakeReq({ path: '/mcp-edit' }), EDIT, opts), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: `Bearer ${KEY}` }), EDIT, opts), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: `Bearer ${KEY}` }), KEY, opts), false);
  assert.strictEqual(server.authorized(fakeReq({ auth: 'Bearer ' }), '', opts), false);
});

ok('change tools live only in edit.js and are never marked read-only', () => {
  const edit = fs.readFileSync(fn('mcp/edit.js'), 'utf8');
  assert.ok(!/readOnlyHint: true/.test(edit));
  const tools = edit.match(/^  tool\('/gm) || [];
  const flagged = edit.match(/annotations: (CHANGE|REMOVAL|CREATE)/g) || [];
  assert.strictEqual(tools.length, 7);
  assert.strictEqual(flagged.length, tools.length);
  // The read endpoint builds its server without `edit`, so none are registered.
  const idx = fs.readFileSync(fn('mcp/index.js'), 'utf8');
  const readBlock = idx.slice(idx.indexOf('mcp: onRequest'), idx.indexOf('mcpEdit: onRequest'));
  assert.ok(!/edit/i.test(readBlock), 'the read endpoint must not be handed the edit helpers');
  assert.ok(/secrets: \[mcpEditKey, mcpApiKey\]/.test(idx));
});

ok('the MCP code contains no Firestore writes', () => {
  ['data.js', 'server.js', 'course-meta.js'].forEach((f) => {
    const src = fs.readFileSync(fn(`mcp/${f}`), 'utf8').replace(/\/\/.*$/gm, '')
      .replace(/createHash\('sha256'\)\.update\(/g, 'createHash(')
      .replace(/res\.status\(\d+\)\.set\(/g, 'res.header(');
    const hit = /\.(update|create|delete)\s*\(|runTransaction|\.batch\s*\(|bulkWriter|FieldValue|\)\s*\.(set|add)\s*\(/.exec(src);
    assert.ok(!hit, `${f} has a write call: ${hit && hit[0]}`);
    // `.set(` is allowed only on in-memory Maps, never on a Firestore ref.
    const sets = src.match(/[\w.]+\.set\s*\(/g) || [];
    const allowed = /^(act\.progress|courses|stats|byUid)\.set/;
    sets.forEach((s) => assert.ok(allowed.test(s), `${f}: unexpected ${s}`));
  });
});

ok('every MCP tool is annotated read-only', () => {
  const src = fs.readFileSync(fn('mcp/server.js'), 'utf8');
  const tools = src.match(/registerTool\(/g) || [];
  const ro = src.match(/annotations: READ_ONLY/g) || [];
  assert.ok(tools.length >= 5);
  assert.strictEqual(ro.length, tools.length);
  assert.ok(/READ_ONLY = \{ readOnlyHint: true/.test(src));
});

ok('no scheduler in the MCP module either', () => {
  const src = fs.readdirSync(fn('mcp')).map((f) => fs.readFileSync(fn(`mcp/${f}`), 'utf8')).join('\n')
    .replace(/\/\/.*$/gm, '');
  assert.ok(!/onSchedule\s*\(|v2\/scheduler/.test(src));
});

console.log(`\n${passed} checks passed.`);
