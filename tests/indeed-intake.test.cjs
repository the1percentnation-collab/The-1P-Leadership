// Indeed applicants → CRM: the Gmail-side parser and the server-side gate.
//
// The Apps Script (scripts/apps-script/indeed-to-crm.gs) runs in Google, not
// here, so its pure parsing functions are loaded straight from the file. The
// samples mirror the shape of real Indeed emails with made-up people.
//
// Run: node tests/indeed-intake.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const gs = fs.readFileSync(path.join(root, 'scripts/apps-script/indeed-to-crm.gs'), 'utf8');
const script = new Function(gs + '\nreturn { buildPayload_, parseApplication_, jobTitleFromSubject_, candidateLink_, parseMessagePhone_ };')();
const server = require('../functions/indeed-intake.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const RELAY = 'conversation-janedoe-financialservicesprofe-abc@indeedemail.com';
const APP_SUBJECT = '[Action required] New application for Financial Representative Trainee: Life & Securities Licensing Path, Oklahoma City, OK';
const APP_BODY = [
  'Jane Doe applied to the Financial Representative Trainee position posted on Indeed. You will find their information below and resume attached (if one was provided).',
  '',
  'https://account.indeed.com/o/myaccess/switch/confirm?employerId=abc123&continue=https%3A%2F%2Femployers.indeed.com%2Fcandidates%2Fview%3Fid%3De71d019e114c%26refUid%3D1k8p%26ctx%3Demail-application',
  '',
  'Name: Jane Doe',
  'Email: ' + RELAY,
  '',
  'This message is part of a thread with multiple recipients.'
].join('\n');
const FROM = 'Jane Doe <' + RELAY + '>';

console.log('Apps Script parser');

ok('reads name, relay, job title and candidate link from an application', () => {
  const p = script.buildPayload_(APP_SUBJECT, FROM, APP_BODY, new Date('2026-12-01T15:00:52Z'), 'msg1');
  assert.strictEqual(p.kind, 'application');
  assert.strictEqual(p.name, 'Jane Doe');
  assert.strictEqual(p.email, RELAY);
  assert.strictEqual(p.jobTitle, 'Financial Representative Trainee: Life & Securities Licensing Path');
  assert.strictEqual(p.applicationUrl, 'https://employers.indeed.com/candidates/view?id=e71d019e114c');
  assert.strictEqual(p.receivedAt, '2026-12-01T15:00:52.000Z');
  assert.strictEqual(p.messageId, 'msg1');
});

ok('job title survives a title with no colon', () => {
  assert.strictEqual(script.jobTitleFromSubject_('[Action required] New application for Financial Services Professional, Oklahoma City, OK'),
    'Financial Services Professional');
});

ok('falls back to the From header when the body lines are missing', () => {
  const p = script.parseApplication_(APP_SUBJECT, FROM, 'no name or email lines here');
  assert.strictEqual(p.name, 'Jane Doe');
  assert.strictEqual(p.email, RELAY);
});

ok('picks a phone number out of an applicant message', () => {
  const body = 'Sure, call me at (405) 555-0123 anytime after 3.\n ͏ ͏\n\n| |\n### You\'ve received a new message from Jane Doe';
  const p = script.buildPayload_('New Message from Jane Doe - Financial Services Professional', FROM, body, new Date(), 'msg2');
  assert.deepStrictEqual(p, { kind: 'message', email: RELAY, phone: '+14055550123', messageId: 'msg2' });
});

ok('a message with only times in it sends nothing', () => {
  const body = '4pm CST In Monday, Dec 7, 12:00pm CST on Tuesday, Dec 8\n\n| |\n### You\'ve received a new message';
  assert.strictEqual(script.buildPayload_('New Message from Jane Doe - X', FROM, body, new Date(), 'm3'), null);
});

ok('ignores a number that only appears in Indeed\'s footer', () => {
  const body = 'Thanks!\n\n| |\n### You\'ve received a new message\n| Call 405-555-0199 |';
  assert.strictEqual(script.parseMessagePhone_(body), null);
});

ok('other Indeed mail is skipped', () => {
  assert.strictEqual(script.buildPayload_('Your job is getting views', FROM, 'hello', new Date(), 'm4'), null);
});

console.log('server gate');

ok('accepts a well-formed application', () => {
  const r = server.parseIntake({ kind: 'application', name: ' Jane  Doe ', email: RELAY.toUpperCase(), jobTitle: 'Financial Services Professional',
    applicationUrl: 'https://employers.indeed.com/candidates/view?id=e71d019e114c', receivedAt: '2026-12-01T15:00:52Z', messageId: '1a23220f632e52e2' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.value.name, 'Jane Doe');
  assert.strictEqual(r.value.email, RELAY);
  assert.strictEqual(r.value.receivedAt, '2026-12-01T15:00:52.000Z');
});

ok('refuses an address that is not an Indeed relay', () => {
  const r = server.parseIntake({ kind: 'application', name: 'X', email: 'someone@gmail.com', messageId: 'a' });
  assert.strictEqual(r.ok, false);
});

ok('refuses a look-alike relay domain', () => {
  const r = server.parseIntake({ kind: 'application', name: 'X', email: 'conversation-x@indeedemail.com.evil.test', messageId: 'a' });
  assert.strictEqual(r.ok, false);
});

ok('drops a candidate link that is not on indeed.com', () => {
  const r = server.parseIntake({ kind: 'application', name: 'X', email: RELAY, applicationUrl: 'https://indeed.com.evil.test/x', messageId: 'a' });
  assert.ok(r.ok);
  assert.strictEqual(r.value.applicationUrl, null);
});

ok('needs a message id so a retry cannot log twice', () => {
  assert.strictEqual(server.parseIntake({ kind: 'application', name: 'X', email: RELAY }).ok, false);
  const r = server.parseIntake({ kind: 'application', name: 'X', email: RELAY, messageId: 'ab/../cd' });
  assert.strictEqual(r.value.messageId, 'abcd');
});

ok('a message must carry a real US number', () => {
  assert.strictEqual(server.parseIntake({ kind: 'message', email: RELAY, phone: 'call me', messageId: 'a' }).ok, false);
  const r = server.parseIntake({ kind: 'message', email: RELAY, phone: '+1 405.555.0123', messageId: 'a' });
  assert.strictEqual(r.value.phone, '+14055550123');
});

ok('unknown kinds are refused', () => {
  assert.strictEqual(server.parseIntake({ kind: 'delete', email: RELAY, messageId: 'a' }).ok, false);
});

ok('applicants join the recruiting pipeline', () => {
  assert.deepStrictEqual(server.indeedTags('Recruiting'), ['Indeed applicant', 'Recruiting']);
});

console.log('wiring');

ok('the endpoint checks the secret before reading the body', () => {
  const src = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
  const a = src.indexOf('exports.indeedApplicantIntake');
  assert.ok(a > 0, 'endpoint missing');
  const body = src.slice(a, a + 1500);
  assert.ok(body.indexOf('timingSafeEqualStr') > 0 && body.indexOf('timingSafeEqualStr') < body.indexOf('parseIntake'));
});

ok('the deploy writes INDEED_INTAKE_SECRET into the functions env', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/firebase-deploy-backend.yml'), 'utf8');
  assert.ok(/INDEED_INTAKE_SECRET: \$\{\{ secrets\.INDEED_INTAKE_SECRET \}\}/.test(wf), 'env mapping missing');
  assert.ok(/for name in[\s\S]*INDEED_INTAKE_SECRET[\s\S]*; do/.test(wf), 'not in the write loop');
});

console.log(`\n${passed} passed`);
