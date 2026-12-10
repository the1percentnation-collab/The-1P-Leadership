// What one member may see of another's profile (getMemberProfile).
//
// Member docs are private, so the public profile is a fixed projection made
// server-side. These pin what is in it, what never is, and who may see whom.
//
// Run: node tests/member-profile.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');
const start = src.indexOf('const PUBLIC_PROFILE_FIELDS');
const end = src.indexOf('\n}\n', src.indexOf('function publicProfileFor', start)) + 3;
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(src.slice(start, end) + '\nthis.publicProfileFor = publicProfileFor;', sandbox);
const view = (args) => {
  const r = sandbox.publicProfileFor(args);
  return r ? JSON.parse(JSON.stringify(r)) : null;
};

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const target = {
  displayName: 'Dana', bio: 'Builds teams.', website: 'dana.example', email: 'dana@example.com',
  phone: '+15555550100', enrolledCourseSlugs: ['icant'], membership: { status: 'active' },
  crmContactId: 'c1', role: 'user', companyId: null, statsPoints: 40
};

console.log('member profile — the public projection');

ok('another member sees the name, bio and links', () => {
  const p = view({ target, targetUid: 'u1', viewer: { role: 'user', companyId: null } });
  assert.strictEqual(p.displayName, 'Dana');
  assert.strictEqual(p.bio, 'Builds teams.');
  assert.strictEqual(p.website, 'dana.example');
  assert.strictEqual(p.uid, 'u1');
});

ok('the email, phone, enrolments, membership and CRM link never leave', () => {
  const p = view({ target, targetUid: 'u1', viewer: { role: 'user', companyId: null } });
  ['email', 'phone', 'enrolledCourseSlugs', 'membership', 'crmContactId', 'companyId']
    .forEach((k) => assert(!(k in p), `${k} leaked`));
});

ok('a member of one company cannot open a member of another', () => {
  const p = view({ target: { ...target, companyId: 'co2' }, targetUid: 'u1', viewer: { role: 'user', companyId: 'co1' } });
  assert.strictEqual(p, null);
});

ok('colleagues in the same company can see each other', () => {
  const p = view({ target: { ...target, companyId: 'co1' }, targetUid: 'u1', viewer: { role: 'user', companyId: 'co1' } });
  assert.strictEqual(p.displayName, 'Dana');
});

ok('the owner can see anyone, and anyone can see the team', () => {
  assert(view({ target: { ...target, companyId: 'co2' }, targetUid: 'u1', viewer: {}, viewerIsOwner: true }));
  const staff = view({ target: { ...target, companyId: 'co2', role: 'staff' }, targetUid: 'u1', viewer: { role: 'user', companyId: 'co1' } });
  assert.strictEqual(staff.role, 'staff');
});

ok('a client company admin is not staff: no reach past their own company', () => {
  // Another company's admin cannot be looked up from outside it...
  assert.strictEqual(view({ target: { ...target, companyId: 'co2', role: 'admin' }, targetUid: 'u1', viewer: { role: 'user', companyId: 'co1' } }), null);
  // ...and being an admin does not open other companies' members.
  assert.strictEqual(view({ target: { ...target, companyId: 'co2' }, targetUid: 'u1', viewer: { role: 'admin', companyId: 'co1' } }), null);
  // Inside the company they keep the Admin badge.
  const own = view({ target: { ...target, companyId: 'co1', role: 'admin' }, targetUid: 'u1', viewer: { role: 'user', companyId: 'co1' } });
  assert.strictEqual(own.role, 'admin');
});

ok('a missing account is not found, and an empty one reads as "Member"', () => {
  assert.strictEqual(view({ target: null, targetUid: 'u9', viewer: {} }), null);
  assert.strictEqual(view({ target: {}, targetUid: 'u9', viewer: {} }).displayName, 'Member');
});

console.log(`\n${passed} checks passed.`);
