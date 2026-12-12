// "Lead goes quiet": who a sequence may write to, and when it may look.
//
// Every other trigger is an event. This one reads a date, and a rule that
// reads a date can reach the whole back book the day it is switched on. The
// rules that prevent it are pure (functions/quiet-leads.js) and are run here;
// the wiring around them in functions/index.js is read as source. The whole
// path runs on the emulators in tests/followup-e2e.test.mjs.
//
// Run: node tests/quiet-leads.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const src = read('functions/index.js');
const q = require('../functions/quiet-leads.js');
const careers = require('../functions/careers.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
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

const DAY = q.DAY_MS;
const NOW = Date.UTC(2026, 11, 9, 16, 0, 0); // a Wednesday, 10am Central
const ago = (days) => NOW - days * DAY;
const stamp = (ms) => ({ toMillis: () => ms });
const SEQ = { trigger: { type: 'went_quiet', value: '30' }, onlyIfTagged: ['Alignment Audit', 'Priority Lead', 'Speaking Request'] };
const lead = (extra = {}) => ({
  id: 'c1', email: 'lead@example.test', stage: 'contacted', tags: ['Alignment Audit', 'Corporate'],
  lastContactedAt: stamp(ago(35)), createdAt: stamp(ago(90)), ...extra
});
const opts = (extra = {}) => ({ nowMs: NOW, inSequence: new Set(), alreadyHad: new Set(), recruitTags: careers.RECRUIT_SEQUENCE_TAGS, ...extra });
const why = (c, seq = SEQ, o = {}) => q.quietSkipReason(c, seq, opts(o));

console.log('the number of days');

ok('empty or nonsense reads as 30', () => {
  [null, undefined, '', 'soon', 0, -5, NaN].forEach((v) => assert.strictEqual(q.quietDays(v), 30, String(v)));
});
ok('a typed number is kept, as a whole number of days', () => {
  assert.strictEqual(q.quietDays('45'), 45);
  assert.strictEqual(q.quietDays(60), 60);
  assert.strictEqual(q.quietDays('30.4'), 30);
});
ok('it cannot be set so short that it chases, or so long that it means nothing', () => {
  assert.strictEqual(q.quietDays(1), q.QUIET_DAYS_MIN);
  assert.strictEqual(q.quietDays(9999), q.QUIET_DAYS_MAX);
  assert.ok(q.QUIET_DAYS_MIN >= 7);
});

console.log('the window');

ok('a lead qualifies from the mark until 14 days after it', () => {
  const w = q.quietWindow('30', NOW);
  assert.strictEqual(w.toMs, ago(30));
  assert.strictEqual(w.fromMs, ago(44));
  assert.strictEqual(q.QUIET_WINDOW_DAYS, 14);
});
ok('inside the window: taken', () => {
  [30.01, 35, 43.9].forEach((d) => assert.strictEqual(why(lead({ lastContactedAt: stamp(ago(d)) })), null, d + ' days'));
});
ok('not quiet long enough: left alone', () => {
  [0, 5, 29.9].forEach((d) => assert.strictEqual(why(lead({ lastContactedAt: stamp(ago(d)) })), 'not quiet long enough', d + ' days'));
});
ok('the back book is never swept: quiet for longer than the window is left alone', () => {
  [44.1, 60, 200, 900].forEach((d) => assert.strictEqual(why(lead({ lastContactedAt: stamp(ago(d)) })), 'quiet too long', d + ' days'));
});

console.log('what counts as the last contact');

ok('real outreach, when there has been any', () => {
  assert.strictEqual(q.lastTouchMs({ lastContactedAt: stamp(5), createdAt: stamp(1) }), 5);
});
ok('a lead nobody has written to is judged from the day they arrived', () => {
  assert.strictEqual(q.lastTouchMs({ createdAt: stamp(7) }), 7);
  assert.strictEqual(why(lead({ lastContactedAt: null, createdAt: stamp(ago(40)) })), null);
  assert.strictEqual(why(lead({ lastContactedAt: null, createdAt: stamp(ago(300)) })), 'quiet too long');
});
ok('a record edit is not contact: it never restarts the clock, it only holds the note for a week', () => {
  // The silence is still measured from real outreach alone.
  assert.strictEqual(q.lastTouchMs({ lastContactedAt: stamp(ago(35)), lastActivityAt: stamp(ago(1)) }), ago(35));
  const touch = /function lastTouchMs\([\s\S]*?\n\}/.exec(read('functions/quiet-leads.js'))[0];
  assert.ok(!/lastActivityAt/.test(touch), 'a record edit moves the date silence is counted from');
  // Held this week, taken once the card has been still for seven days.
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(1)) })), 'active on the card this week');
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(8)) })), null);
});
ok('no date at all: not taken', () => {
  assert.strictEqual(why(lead({ lastContactedAt: null, createdAt: null })), 'no date to judge by');
});
ok('Firestore timestamps, dates and numbers are all read', () => {
  assert.strictEqual(q.lastTouchMs({ lastContactedAt: new Date(9) }), 9);
  assert.strictEqual(q.lastTouchMs({ lastContactedAt: 11 }), 11);
});

console.log('who is never taken');

ok('no email address', () => {
  assert.strictEqual(why(lead({ email: '' })), 'no email');
  assert.strictEqual(why(lead({ email: null })), 'no email');
});
ok('unsubscribed, by the flag or by the tag', () => {
  assert.strictEqual(why(lead({ emailOptOut: true })), 'unsubscribed');
  assert.strictEqual(why(lead({ tags: ['Alignment Audit', 'Unsubscribed'] })), 'unsubscribed');
  // The same test the campaign sender applies.
  assert.ok(/c\.emailOptOut === true/.test(grab('isEmailSuppressed')) && /'Unsubscribed'/.test(grab('isEmailSuppressed')));
});
ok('a customer, by stage or by tag', () => {
  assert.strictEqual(why(lead({ stage: 'customer' })), 'stage customer');
  assert.strictEqual(why(lead({ tags: ['Alignment Audit', 'Customer'] })), 'customer');
  assert.ok(/tags: \['Customer'\]/.test(grab('purchaseContactPatch')), 'a purchase no longer writes the Customer tag');
});
ok('a deal the owner is working by hand', () => {
  // An automated "still on your list?" has no place in a live negotiation.
  assert.strictEqual(why(lead({ stage: 'negotiating' })), 'stage negotiating');
  assert.strictEqual(why(lead({ stage: 'qualified' })), null, 'a qualified lead who went quiet is who this is for');
  assert.strictEqual(why(lead({ stage: 'new' })), null);
});
ok('a lead the owner closed', () => {
  assert.strictEqual(why(lead({ stage: 'lost' })), 'stage lost');
  const stages = /export const STAGES = \[([\s\S]*?)\];/.exec(read('public/js/crm.js'))[1];
  q.QUIET_CLOSED_STAGES.forEach((s) => assert.ok(stages.includes(`id: '${s}'`), s + ' is not a CRM stage'));
});
ok('a recruit, by pipeline or by any recruiting tag', () => {
  assert.strictEqual(why(lead({ recruitTrack: 'coach' })), 'recruit');
  careers.RECRUIT_SEQUENCE_TAGS.forEach((t) => assert.strictEqual(why(lead({ tags: ['Alignment Audit', t] })), 'recruit', t));
});
ok('a contact held back from automation', () => {
  assert.strictEqual(why(lead({ _automationSuppressed: true })), 'automation paused for this contact');
});
ok('anyone already in a sequence, or who has had this one', () => {
  assert.strictEqual(why(lead(), SEQ, { inSequence: new Set(['c1']) }), 'already in a sequence');
  assert.strictEqual(why(lead(), SEQ, { alreadyHad: new Set(['c1']) }), 'already had this sequence');
});

console.log('the audience');

ok('with tags named, only leads carrying one of them', () => {
  assert.strictEqual(why(lead({ tags: ['Newsletter'] })), 'not in the audience');
  assert.strictEqual(why(lead({ tags: [] })), 'not in the audience');
  assert.strictEqual(why(lead({ tags: ['priority lead'] })), null, 'tag case should not matter');
});
ok('with no tags named, every other lead qualifies', () => {
  assert.strictEqual(why(lead({ tags: ['Newsletter'] }), { trigger: SEQ.trigger }), null);
  assert.strictEqual(why(lead({ tags: ['Newsletter'] }), { trigger: SEQ.trigger, onlyIfTagged: [] }), null);
});
ok('a skip tag still wins', () => {
  assert.strictEqual(why(lead({ tags: ['Alignment Audit', 'Do Not Email'] }), { ...SEQ, skipIfTagged: ['do not email'] }), 'carries a skip tag');
});

console.log('when it may look');

const clock = (weekday, minutes, date = '2026-12-09') => ({ date, weekday, minutes });
ok('weekdays, 9am to 5pm on the company clock', () => {
  assert.strictEqual(q.quietRunDue({}, clock(3, 10 * 60)).due, true);
  assert.strictEqual(q.quietRunDue({}, clock(3, 9 * 60)).due, true);
  assert.strictEqual(q.quietRunDue({}, clock(3, 9 * 60 - 1)).why, 'outside 9am to 5pm');
  assert.strictEqual(q.quietRunDue({}, clock(3, 17 * 60)).why, 'outside 9am to 5pm');
  assert.strictEqual(q.quietRunDue({}, clock(6, 10 * 60)).why, 'weekend');
  assert.strictEqual(q.quietRunDue({}, clock(0, 10 * 60)).why, 'weekend');
});
ok('once a day per sequence', () => {
  assert.strictEqual(q.quietRunDue({ quietRun: { day: '2026-12-09' } }, clock(3, 10 * 60)).why, 'already ran today');
  assert.strictEqual(q.quietRunDue({ quietRun: { day: '2026-12-08' } }, clock(3, 10 * 60)).due, true);
});
ok('no clock, no run', () => {
  assert.strictEqual(q.quietRunDue({}, null).due, false);
});

console.log('how many');

ok('up to 20 a day by default, longest quiet first, and the rest counted as waiting', () => {
  const many = Array.from({ length: 27 }, (_, i) => lead({ id: 'c' + i, lastContactedAt: stamp(ago(31 + i * 0.4)) }));
  const r = q.pickQuietLeads(many, SEQ, opts());
  assert.strictEqual(r.picked.length, 20);
  assert.strictEqual(r.waiting, 7);
  assert.strictEqual(r.picked[0].id, 'c26');
  assert.ok(q.lastTouchMs(r.picked[0]) < q.lastTouchMs(r.picked[19]));
});
ok('the cap can be changed per sequence, within limits', () => {
  assert.strictEqual(q.quietDailyCap({}), 20);
  assert.strictEqual(q.quietDailyCap({ dailyCap: 5 }), 5);
  assert.strictEqual(q.quietDailyCap({ dailyCap: 5000 }), q.QUIET_DAILY_CAP_MAX);
  assert.strictEqual(q.quietDailyCap({ dailyCap: 'lots' }), 20);
});
ok('everyone left out is counted by reason', () => {
  const r = q.pickQuietLeads([
    lead({ id: 'a' }), lead({ id: 'b', stage: 'lost' }), lead({ id: 'c', tags: ['Newsletter'] }),
    lead({ id: 'd', lastContactedAt: stamp(ago(300)) }), lead({ id: 'e', lastContactedAt: stamp(ago(300)) })
  ], SEQ, opts());
  assert.deepStrictEqual(r.picked.map((c) => c.id), ['a']);
  assert.deepStrictEqual(r.skipped, { 'stage lost': 1, 'not in the audience': 1, 'quiet too long': 2 });
});

console.log('the wiring');

const step = grab('enrollQuietLeads');
const find = grab('findQuietLeads');
ok('the clock runs it, and a dry run only counts', () => {
  assert.ok(/step\('quietLeads', enrollQuietLeads\(db, \{ dryRun, now \}\)\)/.test(grab('runTick')));
  assert.ok(/if \(dryRun\) \{\s*would\.push\(/.test(step));
  const dry = step.indexOf('if (dryRun) {');
  assert.ok(dry > 0 && dry < step.indexOf('runTransaction'), 'a dry run must stop before the day is claimed');
});
ok('only sequences that are switched on, unless it is a dry run', () => {
  assert.ok(/where\('trigger\.type', '==', 'went_quiet'\)/.test(step));
  assert.ok(/if \(!dryRun\) q = q\.where\('active', '==', true\)/.test(step));
});
ok('the day is claimed in a transaction before anyone is enrolled', () => {
  const claim = step.indexOf('runTransaction');
  const enroll = step.indexOf('autoEnroll(');
  assert.ok(claim > 0 && enroll > claim);
  assert.ok(/live\.active !== true\) return false/.test(step), 'a sequence switched off a moment ago must not run');
  assert.ok(/quietRun: \{ day: clock\.date/.test(step));
});
ok('each lead goes into the one sequence that chose them', () => {
  assert.ok(/\{ onlySequenceId: s\.id \}/.test(step));
  const auto = grab('autoEnroll');
  assert.ok(/if \(onlySequenceId && s\.id !== onlySequenceId\) continue;/.test(auto));
});
ok('the audience flag is honoured by every trigger, not only this one', () => {
  assert.ok(/Array\.isArray\(seq\.onlyIfTagged\) && seq\.onlyIfTagged\.length && !hasAnyTag\(contact, seq\.onlyIfTagged\)\) continue;/.test(grab('autoEnroll')));
});
ok('the search is bounded to the window, by the two dates it reads', () => {
  assert.ok(/where\('lastContactedAt', '>=', from\)\.where\('lastContactedAt', '<=', to\)/.test(find));
  assert.ok(/where\('createdAt', '>=', from\)\.where\('createdAt', '<=', to\)/.test(find));
  assert.ok(/if \(!c\.lastContactedAt && !rows\.has\(d\.id\)\)/.test(find), 'a lead written to last week must not be taken for arriving 40 days ago');
  assert.ok(/recruitTags: RECRUIT_SEQUENCE_TAGS/.test(find));
});
ok('the company clock is the one sequences already use', () => {
  assert.ok(/sequenceQuietHours\(co\.data\(\) \|\| \{\}\)\.timeZone/.test(step));
  assert.ok(/commitmentLocalClock\(now, zone\)/.test(step));
});
ok('the test clock is honoured on the emulator only', () => {
  const tick = src.slice(src.indexOf('exports.runAutomationTick'), src.indexOf('// ── One tick at a time'));
  assert.ok(/process\.env\.FUNCTIONS_EMULATOR === 'true' && req\.query\.now/.test(tick));
});
ok('the count button reads and never writes', () => {
  const cb = src.slice(src.indexOf('exports.previewQuietLeads'), src.indexOf('// ── A delivered scorecard'));
  assert.ok(/assertCompanyAdmin\(db, companyId, request\)/.test(cb));
  assert.ok(/findQuietLeads\(/.test(cb));
  assert.ok(!/\.set\(|\.add\(|\.update\(|autoEnroll\(/.test(cb.replace(/rateLimitCaller\([^)]*\)/, '')), 'the preview writes something');
});

console.log('the editor');

const crm = read('public/js/crm.js');
const page = read('public/js/sequences-page.js');
ok('the trigger is offered, and the editor agrees with the server on the numbers', () => {
  assert.ok(/\{ id: 'went_quiet', label: 'Lead goes quiet/.test(crm));
  assert.ok(new RegExp(`export const QUIET_DAYS_DEFAULT = ${q.QUIET_DAYS_DEFAULT};`).test(crm));
  assert.ok(new RegExp(`export const QUIET_WINDOW_DAYS = ${q.QUIET_WINDOW_DAYS};`).test(crm));
  assert.ok(new RegExp(`min="${q.QUIET_DAYS_MIN}" max="${q.QUIET_DAYS_MAX}"`).test(page));
  assert.ok(new RegExp(`enrolls up to ${q.QUIET_DAILY_CAP_DEFAULT} leads a day`).test(page));
  assert.ok(/weekdays between 9am and 5pm/.test(page));
  assert.strictEqual(q.QUIET_SEND_FROM_MIN, 9 * 60);
  assert.strictEqual(q.QUIET_SEND_UNTIL_MIN, 17 * 60);
});
ok('the audience tags are saved, and cleared when the trigger changes', () => {
  assert.ok(/onlyIfTagged: parseTagList\(data\.onlyIfTagged\)/.test(crm));
  assert.ok(/if \(patch\.onlyIfTagged !== undefined\) clean\.onlyIfTagged = parseTagList\(patch\.onlyIfTagged\)/.test(crm));
  assert.ok(/if \(was === 'went_quiet' && d\.trigger\.type !== 'went_quiet'\) d\.onlyIfTagged = \[\];/.test(page));
});
ok('the editor says who is never taken, and can count before the switch', () => {
  assert.ok(/never sweeps your old list/.test(page));
  assert.ok(/Customers, closed leads, deals in Negotiating, recruits, unsubscribed contacts and anyone already in a sequence are never taken/.test(page));
  assert.ok(/id="seq-quiet-preview"/.test(page) && /previewQuietLeads\(state\.companyId, state\.editing\)/.test(page));
});
ok('a lead with a session since the last message is in a conversation, not quiet', () => {
  const sessions = (at) => new Map([['c1', at]]);
  assert.strictEqual(why(lead()), null, 'the plain quiet lead still qualifies');
  // Booked for next week, held last week, or held the day after the last email.
  assert.strictEqual(why(lead(), SEQ, { sessions: sessions(NOW + 7 * DAY) }), 'has a session since the last contact');
  assert.strictEqual(why(lead(), SEQ, { sessions: sessions(ago(6)) }), 'has a session since the last contact');
  assert.strictEqual(why(lead(), SEQ, { sessions: sessions(ago(34)) }), 'has a session since the last contact');
  // A session from before the last message does not excuse the silence after it.
  assert.strictEqual(why(lead(), SEQ, { sessions: sessions(ago(40)) }), null);
  // Somebody else's session is not theirs.
  assert.strictEqual(why(lead(), SEQ, { sessions: new Map([['other', NOW]]) }), null);
});
ok('anything recorded on the card this week holds the note back', () => {
  assert.strictEqual(q.QUIET_RECENT_ACTIVITY_DAYS, 7);
  // A form sent, a booking or a purchase moves lastActivityAt and not lastContactedAt.
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(2)) })), 'active on the card this week');
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(6)) })), 'active on the card this week');
  // Older than a week, or the same moment as the last message: still quiet.
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(9)) })), null);
  assert.strictEqual(why(lead({ lastActivityAt: stamp(ago(35)) })), null);
  assert.strictEqual(why(lead({ lastActivityAt: null })), null);
});
ok('the finder reads the calendar and hands each lead their latest live session', () => {
  const body = grab('findQuietLeads');
  assert.ok(/collection\('appointments'\)\.where\('startAt', '>=', from\)\.limit\(2000\)/.test(body), 'no bounded calendar read');
  assert.ok(/a\.status === 'canceled' \|\| a\.status === 'cancelled'/.test(body), 'a canceled session would count');
  assert.ok(/sessions\s*\n?\s*\}\);/.test(body) || /recruitTags: RECRUIT_SEQUENCE_TAGS,\s*sessions/.test(body), 'sessions never reach the rules');
});
ok('a typed tag list is tidied the same way every time', () => {
  const parseTagList = new Function(/export function parseTagList\(text\) \{[\s\S]*?\n\}/.exec(crm)[0].replace('export ', '') + '\nreturn parseTagList;')();
  assert.deepStrictEqual(parseTagList(' Alignment Audit, #Priority Lead ,, alignment audit '), ['Alignment Audit', 'Priority Lead']);
  assert.deepStrictEqual(parseTagList(['A', 'B']), ['A', 'B']);
  assert.deepStrictEqual(parseTagList(null), []);
});

console.log('the sequence editor and the engine around it');
ok('the day count the editor shows is the day count the finder uses', () => {
  const body = /export function clampQuietDays\(v\) \{[\s\S]*?\n\}/.exec(crm)[0].replace('export ', '');
  const min = Number(/export const QUIET_DAYS_MIN = (\d+)/.exec(crm)[1]);
  const max = Number(/export const QUIET_DAYS_MAX = (\d+)/.exec(crm)[1]);
  const def = Number(/export const QUIET_DAYS_DEFAULT = (\d+)/.exec(crm)[1]);
  const clamp = new Function('QUIET_DAYS_MIN', 'QUIET_DAYS_MAX', 'QUIET_DAYS_DEFAULT', body + '\nreturn clampQuietDays;')(min, max, def);
  for (const v of [undefined, '', 'abc', 0, 3, 7, 30, 45.4, 365, 4000]) {
    assert.strictEqual(clamp(v), q.quietDays(v), `editor and finder disagree on ${v}`);
  }
});
ok('a new quiet-lead sequence cannot be saved switched on before it has been counted', () => {
  const page = read('public/js/sequences-page.js');
  assert.ok(/function newQuiet\(d\)/.test(page), 'no rule for a new quiet-lead sequence');
  assert.ok(/d\.active = newQuiet\(d\) \? false : \$\('seq-active'\)\.checked;/.test(page), 'a new one can be saved active');
  assert.ok(/Saved paused\. Count who qualifies/.test(page), 'the owner is not told it was saved paused');
});
ok('the duplicate check and the enrollment are one transaction', () => {
  const body = grab('autoEnroll');
  const tx = body.slice(body.indexOf('db.runTransaction'), body.indexOf('if (!claimed) continue;'));
  assert.ok(tx.length > 0, 'no transaction');
  assert.ok(/tx\.get\(enrollments\.where\('contactId', '==', contact\.id\)\.where\('sequenceId', '==', s\.id\)\)/.test(tx), 'the check is outside the transaction');
  assert.ok(/tx\.create\(enrRef,/.test(tx), 'the enrollment is written outside the transaction');
  assert.ok(!/enrollments'\)\.add\(/.test(body), 'an enrollment is still added without the check');
});
ok('a sequence that ends the others spares itself and a recruiting stage sequence', () => {
  const body = grab('autoEnroll');
  assert.ok(body.indexOf('if (!claimed) continue;') < body.indexOf('stopEnrollmentsForContact('), 'others are stopped before the enrollment is claimed');
  assert.ok(/exceptIds: \[enrRef\.id\]/.test(body), 'it would stop itself');
  assert.ok(/exceptIf: \(other\) => !!\(other\.trigger && other\.trigger\.type === 'recruit_stage'\)/.test(body), 'a stage sequence would be ended by a tag');
  const stop = grab('stopEnrollmentsForContact');
  assert.ok(/if \(exceptIf && s\.exists && exceptIf\(s\.data\(\)\)\) keep\.add\(id\);/.test(stop));
  assert.ok(/spare\.has\(d\.id\)/.test(stop));
});
ok('a hot lead text is capped per lead and per hour', () => {
  const body = grab('alertOwnerOfHotLead');
  const quiet = body.indexOf('held: quiet hours');
  const send = body.indexOf('await sendTelnyxSms(');
  const caps = body.slice(quiet, send);
  assert.ok(quiet > 0 && send > quiet, 'the order changed');
  assert.ok(/action: 'hotLeadTextOne', key: `\$\{companyId\}:\$\{contactId\}:\$\{key\}`, max: HOT_LEAD_TEXT_PER_LEAD/.test(caps), 'no cap per lead');
  assert.ok(/action: 'hotLeadText', key: `co:\$\{companyId\}`, max: HOT_LEAD_TEXTS_PER_HOUR, windowSec: 3600/.test(caps), 'no cap per hour');
  assert.ok(/const HOT_LEAD_TEXTS_PER_HOUR = 6;/.test(src) && /const HOT_LEAD_TEXT_PER_LEAD = 1;/.test(src));
});

ok('"Run due steps now" has the index its one-company query needs', () => {
  // The emulator answers any query. The live database refuses one with no
  // index, and the button would report a failed run on a healthy system.
  assert.ok(/db\.collection\('companies'\)\.doc\(companyId\)\.collection\('enrollments'\)\s*\n\s*: db\.collectionGroup\('enrollments'\);\s*\n\s*q = q\.where\('status', '==', 'active'\)\.where\('nextRunAt', '<=', now\)/.test(src), 'the due query changed: check its indexes');
  const idx = JSON.parse(read('firestore.indexes.json')).indexes
    .filter((i) => i.collectionGroup === 'enrollments' && i.fields.map((f) => f.fieldPath).join() === 'status,nextRunAt')
    .map((i) => i.queryScope).sort();
  assert.deepStrictEqual(idx, ['COLLECTION', 'COLLECTION_GROUP']);
});

console.log(`\n${passed} passed`);
