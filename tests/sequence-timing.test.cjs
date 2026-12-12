// When a sequence step may go out, against the shipped source.
//
// The two pure functions that decide quiet hours are extracted from
// functions/index.js and run. The wiring around them (the text is checked
// before it is sent, the first step runs on enrollment behind the burst cap,
// one tick at a time, replies follow the company's Reply-to) is pinned by
// reading the source, because those paths need Firestore to execute.
// tests/sequence-e2e.test.mjs runs them for real on the emulators.
//
// Run: node tests/sequence-timing.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');

function grab(name) {
  let i = src.indexOf(`\nasync function ${name}(`);
  if (i < 0) i = src.indexOf(`\nfunction ${name}(`);
  if (i < 0) throw new Error('not found: ' + name);
  const bodyStart = src.indexOf(') {', i) + 2;
  let d = 0, started = false;
  for (let j = bodyStart; j < src.length; j++) {
    if (src[j] === '{') { d++; started = true; }
    else if (src[j] === '}') { d--; if (started && d === 0) return src.slice(i + 1, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}
function block(from, to) {
  const a = src.indexOf(from);
  assert.ok(a > 0, 'could not locate ' + JSON.stringify(from));
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, 'could not locate ' + JSON.stringify(to) + ' after it');
  return src.slice(a, b);
}

const smsQuietUntil = new Function(grab('smsQuietUntil') + '\nreturn smsQuietUntil;')();
const sequenceQuietHours = new Function(
  "const SEQUENCE_TIME_ZONE_DEFAULT = 'America/Chicago';\n" + grab('sequenceQuietHours') + '\nreturn sequenceQuietHours;')();

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const at = (iso) => Date.parse(iso);
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const CT = { start: 21, end: 8, timeZone: 'America/Chicago' };

console.log('quiet hours, 9pm to 8am Central');

ok('2:00pm is fine', () => {
  assert.strictEqual(smsQuietUntil(at('2026-12-10T20:00:00Z'), CT), null);
});
ok('8:59pm is fine', () => {
  assert.strictEqual(smsQuietUntil(at('2026-12-11T02:59:30Z'), CT), null);
});
ok('9:00pm is held until 8:00am the next morning', () => {
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-11T03:00:00Z'), CT)), '2026-12-11T14:00:00.000Z');
});
ok('3:17am is held until 8:00am the same morning', () => {
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-11T09:17:42Z'), CT)), '2026-12-11T14:00:00.000Z');
});
ok('7:59am is held for the last minute', () => {
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-11T13:59:10Z'), CT)), '2026-12-11T14:00:00.000Z');
});
ok('8:00am is fine', () => {
  assert.strictEqual(smsQuietUntil(at('2026-12-11T14:00:00Z'), CT), null);
});
ok('summer time moves the window with the clock (11:30pm CDT)', () => {
  assert.strictEqual(iso(smsQuietUntil(at('2026-07-10T04:30:00Z'), CT)), '2026-07-10T13:00:00.000Z');
});

console.log('other windows and zones');

ok('the window is read on the given zone (6:30am Pacific is held)', () => {
  const pt = { start: 21, end: 8, timeZone: 'America/Los_Angeles' };
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-11T14:30:00Z'), pt)), '2026-12-11T16:00:00.000Z');
});
ok('a window that does not cross midnight (1am to 5am)', () => {
  const w = { start: 1, end: 5, timeZone: 'America/Chicago' };
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-10T09:00:00Z'), w)), '2026-12-10T11:00:00.000Z');
  assert.strictEqual(smsQuietUntil(at('2026-12-10T12:00:00Z'), w), null);
  assert.strictEqual(smsQuietUntil(at('2026-12-10T05:00:00Z'), w), null);
});
ok('an unknown zone falls back to Central instead of throwing', () => {
  const bad = { start: 21, end: 8, timeZone: 'Not/AZone' };
  assert.strictEqual(iso(smsQuietUntil(at('2026-12-11T03:00:00Z'), bad)), '2026-12-11T14:00:00.000Z');
});

console.log('the company settings behind the window');

ok('no settings means 9pm to 8am Central', () => {
  assert.deepStrictEqual(sequenceQuietHours(null), { start: 21, end: 8, timeZone: 'America/Chicago' });
  assert.deepStrictEqual(sequenceQuietHours({}), { start: 21, end: 8, timeZone: 'America/Chicago' });
});
ok("the dialer's hours are used, midnight included", () => {
  assert.deepStrictEqual(sequenceQuietHours({ dialer: { quietHoursStart: 20, quietHoursEnd: 9 } }),
    { start: 20, end: 9, timeZone: 'America/Chicago' });
  assert.strictEqual(sequenceQuietHours({ dialer: { quietHoursStart: 0, quietHoursEnd: 7 } }).start, 0);
});
ok('unticking the dialer warning does not switch quiet hours off for texts', () => {
  const q = sequenceQuietHours({ dialer: { quietHoursEnabled: false, quietHoursStart: 21, quietHoursEnd: 8 } });
  assert.deepStrictEqual(q, { start: 21, end: 8, timeZone: 'America/Chicago' });
  assert.ok(!/quietHoursEnabled/.test(grab('sequenceQuietHours')), 'sequenceQuietHours reads the warning toggle');
});
ok('an empty or broken window falls back instead of meaning "never quiet"', () => {
  assert.deepStrictEqual(sequenceQuietHours({ dialer: { quietHoursStart: 8, quietHoursEnd: 8 } }), { start: 21, end: 8, timeZone: 'America/Chicago' });
  assert.deepStrictEqual(sequenceQuietHours({ dialer: { quietHoursStart: 'late', quietHoursEnd: 99 } }), { start: 21, end: 8, timeZone: 'America/Chicago' });
});
ok("a company's own time zone wins", () => {
  assert.strictEqual(sequenceQuietHours({ timeZone: 'America/New_York' }).timeZone, 'America/New_York');
});

console.log('the wiring');

const stepFn = grab('executeSequenceStep');
ok('a sequence text is checked against quiet hours before it is sent', () => {
  const q = stepFn.indexOf('smsQuietUntil(');
  const send = stepFn.indexOf('sendTelnyxSms(');
  assert.ok(q > 0, 'executeSequenceStep never asks smsQuietUntil');
  assert.ok(send > q, 'the text is sent before quiet hours are checked');
  assert.ok(/return \{ deferUntil: holdUntil/.test(stepFn), 'a held text no longer defers the step');
});
ok('consent is still checked first, so a text that can never send is not parked overnight', () => {
  assert.ok(stepFn.indexOf('smsSendBlockReason(contact)') < stepFn.indexOf('smsQuietUntil('), 'quiet hours now run before the consent check');
});
ok("a reply to a sequence email follows the company's saved Reply-to before a login address", () => {
  assert.ok(/replyTo: replyAddressFor\(companyId, contact\.id\) \|\| savedReplyTo \|\| \(ownerDoc && ownerDoc\.email\) \|\| REPLY_TO/.test(stepFn),
    'the order is no longer: per-contact address, saved Reply-to, login address, default');
  assert.ok(/const savedReplyTo = String\(emailCfg\.replyTo \|\| emailCfg\.fromEmail \|\| ''\)\.trim\(\);/.test(stepFn),
    'the saved Reply-to is no longer read from the company email settings');
});
ok('the clock and the enrollment trigger share one claim', () => {
  assert.ok(/runEnrollmentStep\(db, d\.ref\)/.test(grab('processDueEnrollments')), 'the clock has its own copy of the claim again');
  const runner = grab('runEnrollmentStep');
  assert.ok(/db\.runTransaction/.test(runner), 'runEnrollmentStep no longer claims in a transaction');
  assert.ok(runner.indexOf('db.runTransaction') < runner.indexOf('executeSequenceStep('), 'the step is sent before it is claimed');
});
ok('a held step is not advanced or counted', () => {
  const runner = grab('runEnrollmentStep');
  const held = runner.slice(runner.indexOf('result.deferUntil'), runner.indexOf('const outcome = String(result)'));
  assert.ok(held.length > 0 && !/currentStep/.test(held) && !/sentCount|skippedCount/.test(held), 'a deferral now moves the enrollment on');
});
ok('the first step runs on enrollment, behind the burst cap', () => {
  const trig = block('exports.onEnrollmentCreated = onDocumentCreated(', '\n);');
  assert.ok(/companies\/\{companyId\}\/enrollments\/\{enrollmentId\}/.test(trig), 'the trigger is on a different path');
  const slot = trig.indexOf('takeInstantStepSlot(');
  const run = trig.indexOf('runEnrollmentStep(');
  assert.ok(slot > 0 && run > slot, 'a step can be sent without taking a burst slot');
  assert.ok(/const INSTANT_STEP_MAX = \d+;/.test(src), 'the burst cap constant is gone');
});
ok('one tick at a time, and the lease is given back even when a tick throws', () => {
  const handler = block('exports.runAutomationTick = onRequest(', '\n});');
  const claim = handler.indexOf('claimTickLease(db)');
  const run = handler.lastIndexOf('runTick(db');
  assert.ok(claim > 0 && run > claim, 'a real tick runs without claiming the lease');
  assert.ok(/finally \{\s*await releaseTickLease\(db, summary\);/.test(handler), 'the lease is not released in a finally');
});

console.log(`\n${passed} checks passed${process.exitCode ? ', with failures above' : ''}`);
