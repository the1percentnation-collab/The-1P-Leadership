// A campaign audience with nothing picked is nobody, not everybody.
//
// collectRecipients (functions/index.js) reads the campaign's recipientFilter.
// Its "By stage", "By tag" and "Assigned to admin" branches each required a
// non-empty pick, and anything that matched no branch fell through to the
// last one: every contact in the CRM. So choosing "By tag", ticking no tag
// and pressing Send now mailed the whole list, with a confirm dialog that
// showed no count.
//
// This runs the real function against a fake Firestore and checks that an
// empty pick reads no contacts and returns no one, while a real pick and
// "All CRM contacts" still work.
//
// Run: node tests/campaign-audience.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');

const start = src.indexOf('async function collectRecipients(');
assert.ok(start !== -1, 'collectRecipients is gone from functions/index.js; update this test to follow it.');
const end = src.indexOf('\n}\n', start);
assert.ok(end !== -1, 'could not find the end of collectRecipients.');
const fnSrc = src.slice(start, end + 2);

const collectRecipients = new Function('isEmailSuppressed', 'ensureUnsubToken',
  `${fnSrc}\nreturn collectRecipients;`)(
  (c) => c.emailOptOut === true,
  async () => 'tok'
);

const CONTACTS = [
  { id: 'a', email: 'a@example.com', name: 'Ann A', stage: 'new', tags: ['Corporate'], ownerUid: 'u1' },
  { id: 'b', email: 'b@example.com', name: 'Bo B', stage: 'customer', tags: [], ownerUid: null },
  { id: 'c', email: 'c@example.com', name: 'Cy C', stage: 'new', tags: ['Recruiting'], ownerUid: 'u2' }
];

// The smallest Firestore that collectRecipients touches. `reads` records
// every query against contacts, so "returned nobody" can be told apart from
// "read everybody and filtered".
function fakeDb() {
  const reads = [];
  const docs = (rows) => ({ docs: rows.map((r) => ({ id: r.id, ref: { id: r.id }, data: () => r })) });
  const contacts = {
    where(field, op, value) {
      return {
        async get() {
          reads.push(`${field} ${op}`);
          if (op === 'in') return docs(CONTACTS.filter((c) => value.includes(c[field])));
          if (op === 'array-contains-any') return docs(CONTACTS.filter((c) => (c[field] || []).some((t) => value.includes(t))));
          return docs(CONTACTS.filter((c) => c[field] === value));
        }
      };
    },
    async get() { reads.push('all'); return docs(CONTACTS); }
  };
  const db = {
    collection: () => ({ doc: () => ({ collection: () => contacts }) })
  };
  return { db, reads };
}

const emails = (rows) => rows.map((r) => r.email).sort();

const cases = [];
const ok = (name, run) => cases.push([name, run]);

for (const [label, filter] of [
  ['By stage, no stage ticked', { mode: 'stages', stages: [] }],
  ['By stage, stages missing', { mode: 'stages' }],
  ['By tag, no tag ticked', { mode: 'tags', tags: [] }],
  ['By tag, tags missing', { mode: 'tags' }],
  ['Assigned to admin, none chosen', { mode: 'owner', ownerUid: '' }]
]) {
  ok(`${label}: nobody, and no contacts are read`, async () => {
    const { db, reads } = fakeDb();
    const r = await collectRecipients(db, 'co', filter);
    assert.deepStrictEqual(r, []);
    assert.deepStrictEqual(reads, []);
  });
}

ok('By stage with a pick still returns that stage', async () => {
  const { db } = fakeDb();
  assert.deepStrictEqual(emails(await collectRecipients(db, 'co', { mode: 'stages', stages: ['new'] })),
    ['a@example.com', 'c@example.com']);
});

ok('By tag with a pick still returns that tag', async () => {
  const { db } = fakeDb();
  assert.deepStrictEqual(emails(await collectRecipients(db, 'co', { mode: 'tags', tags: ['Recruiting'] })),
    ['c@example.com']);
});

ok('Assigned to admin with a pick still returns their contacts', async () => {
  const { db } = fakeDb();
  assert.deepStrictEqual(emails(await collectRecipients(db, 'co', { mode: 'owner', ownerUid: 'u1' })),
    ['a@example.com']);
});

ok('All CRM contacts, and a filter with no mode, still return everyone', async () => {
  for (const filter of [{ mode: 'all_contacts' }, {}, null]) {
    const { db } = fakeDb();
    assert.strictEqual((await collectRecipients(db, 'co', filter)).length, 3, JSON.stringify(filter));
  }
});

(async () => {
  let passed = 0;
  for (const [name, run] of cases) {
    try { await run(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
  }
  console.log(`\n${passed} passed`);
})();
