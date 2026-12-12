// What the sequences did, and the go-live list, against the shipped
// arithmetic (public/js/sequence-results-core.js).
//
// The list used to say how many people were in a sequence right now and
// nothing about the rest. This counts how each run ended, in the engine's own
// words, and must never call a sequence a success on two people.
//
// Run: node tests/sequence-results.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { loadPure } from './_load-pure.mjs';

const {
  stopKind, sequenceResults, responded, responseRate, resultsLine, resultsDetail,
  readinessChecks, readinessHeadline
} = await loadPure('sequence-results-core.js');

const src = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../public/js/sequences-page.js', import.meta.url), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('how a run ended');

ok('the reasons are the ones the engine writes', () => {
  // If the backend rewords one of these, results would file it under "other"
  // without anyone noticing. Each must still be in the source.
  ["'replied by email'", "'replied by SMS'", "'called in'", "'booked an appointment'", "'made a purchase'"].forEach((r) => {
    assert.ok(src.includes(r), r + ' is no longer what the backend writes');
  });
  assert.strictEqual(stopKind('replied by email'), 'replied');
  assert.strictEqual(stopKind('replied by SMS'), 'replied');
  assert.strictEqual(stopKind('called in'), 'replied');
  assert.strictEqual(stopKind('booked an appointment'), 'booked');
  assert.strictEqual(stopKind('made a purchase'), 'bought');
});
ok('anything else is a stop, not a response', () => {
  ['manual', 'superseded by Alignment Audit: Request to Booked', 'opted out of SMS', 'added to do-not-call',
    'recruiting: Interviewed', 'sequence inactive', 'call no_answer', '', null, undefined].forEach((r) => {
    assert.strictEqual(stopKind(r), 'other', String(r));
  });
  // Not fooled by a reason that merely contains the word.
  assert.strictEqual(stopKind('not replied'), 'other');
});

const run = (sequenceId, status, stoppedReason) => ({ sequenceId, status, stoppedReason: stoppedReason || null });
const ROWS = [
  run('a', 'active'), run('a', 'active'),
  run('a', 'completed'), run('a', 'completed'), run('a', 'completed'),
  run('a', 'stopped', 'replied by email'), run('a', 'stopped', 'called in'),
  run('a', 'stopped', 'booked an appointment'),
  run('a', 'stopped', 'made a purchase'),
  run('a', 'stopped', 'manual'),
  run('b', 'stopped', 'replied by SMS'),
  run('c', 'active'),
  { status: 'active' },            // no sequence: counted nowhere
  null
];

ok('every run is counted once, under how it ended', () => {
  const r = sequenceResults(ROWS);
  assert.deepStrictEqual(r.a, { started: 10, active: 2, finished: 3, replied: 2, booked: 1, bought: 1, stopped: 1 });
  assert.deepStrictEqual(r.b, { started: 1, active: 0, finished: 0, replied: 1, booked: 0, bought: 0, stopped: 0 });
  assert.deepStrictEqual(Object.keys(r).sort(), ['a', 'b', 'c']);
  Object.values(r).forEach((x) => assert.strictEqual(x.started, x.active + x.finished + x.replied + x.booked + x.bought + x.stopped));
  assert.deepStrictEqual(sequenceResults(null), {});
});
ok('a status the page does not know is a stop, never a response', () => {
  assert.deepStrictEqual(sequenceResults([run('z', 'paused')]).z, { started: 1, active: 0, finished: 0, replied: 0, booked: 0, bought: 0, stopped: 1 });
});

console.log('the rate');

ok('it is the share who responded among runs that are over', () => {
  const r = sequenceResults(ROWS).a;
  assert.strictEqual(responded(r), 4);
  // 4 of the 8 whose run is over. The 2 still in progress are left out.
  assert.strictEqual(responseRate(r), 50);
});
ok('no rate until five runs are over', () => {
  assert.strictEqual(responseRate(sequenceResults(ROWS).b), null);
  const four = sequenceResults([run('s', 'stopped', 'replied by email'), run('s', 'completed'), run('s', 'completed'), run('s', 'completed'), run('s', 'active'), run('s', 'active')]).s;
  assert.strictEqual(responseRate(four), null);
  const five = sequenceResults([run('s', 'stopped', 'replied by email'), run('s', 'completed'), run('s', 'completed'), run('s', 'completed'), run('s', 'completed')]).s;
  assert.strictEqual(responseRate(five), 20);
  assert.strictEqual(responseRate(undefined), null);
});

console.log('how it reads');

ok('the list line leaves out what did not happen', () => {
  const r = sequenceResults(ROWS);
  assert.strictEqual(resultsLine(r.a), '10 started · 2 in progress · 2 replied · 1 booked · 1 bought');
  assert.strictEqual(resultsLine(r.b), '1 started · 1 replied');
  assert.strictEqual(resultsLine(r.c), '1 started · 1 in progress');
  assert.strictEqual(resultsLine(undefined), 'Nobody has started it yet');
});
ok('the editor says the rest, and when the rate will appear', () => {
  const r = sequenceResults(ROWS);
  assert.strictEqual(resultsDetail(r.a),
    '10 people started. 2 still in progress. 2 replied, 1 booked, 1 bought. 3 finished every step without answering. 1 stopped for another reason. Response rate: 50% of the 8 whose run is over.');
  assert.strictEqual(resultsDetail(r.b),
    '1 person started. 1 replied, 0 booked, 0 bought. 0 finished every step without answering. Response rate appears after 5 runs are over (1 so far).');
  assert.ok(/^Nobody has started this sequence yet\./.test(resultsDetail(undefined)));
  [resultsLine(r.a), resultsDetail(r.a)].forEach((t) => assert.ok(!/[—–]/.test(t)));
});
ok('the page shows both, escaped', () => {
  assert.ok(/data-seq-results="\$\{escapeHtml\(s\.id\)\}">\$\{escapeHtml\(resultsLine\(results\[s\.id\]\)\)\}/.test(page));
  assert.ok(/id="seq-results">\$\{escapeHtml\(resultsDetail\(sequenceResults\(state\.enrollments\)\[state\.editing\]\)\)\}/.test(page));
});

console.log('the go-live list');

const GOOD = {
  clock: { lastFinishedAt: 1, minutesAgo: 3, running: true, lastOk: true },
  email: { ready: true, replyTo: 'crm@reply.example.com', replyToSet: true },
  sms: { ready: false },
  calendar: { connected: true, watching: true }
};
const emailSeq = (active) => ({ active, stopOnBooking: true, steps: [{ channel: 'email' }, { channel: 'task' }] });
const textSeq = (active) => ({ active, stopOnBooking: true, steps: [{ channel: 'sms' }] });
const states = (res) => Object.fromEntries(res.items.map((i) => [i.id, i.state]));

ok('everything in place reads as ready', () => {
  const res = readinessChecks(GOOD, [emailSeq(false), emailSeq(false)]);
  assert.deepStrictEqual(states(res), { clock: 'ok', email: 'ok', replyTo: 'ok', calendar: 'ok', sequences: 'note' });
  assert.strictEqual(res.ready, true);
  assert.strictEqual(res.fixes, 0);
  assert.strictEqual(readinessHeadline(res), 'Go-live check: ready');
  assert.strictEqual(res.items.find((i) => i.id === 'sequences').detail, 'All 2 are paused. Nothing is being sent.');
  assert.strictEqual(res.items.find((i) => i.id === 'replyTo').detail, 'Replies go to crm@reply.example.com.');
});
ok('a clock that never ran, stopped, or failed is something to fix', () => {
  const never = readinessChecks({ ...GOOD, clock: { lastFinishedAt: null, minutesAgo: null, running: false, lastOk: null } }, []);
  assert.strictEqual(states(never).clock, 'fix');
  assert.ok(/It has never run\./.test(never.items[0].detail));
  const stale = readinessChecks({ ...GOOD, clock: { lastFinishedAt: 1, minutesAgo: 540, running: false, lastOk: true } }, []);
  assert.ok(/It last ran 9 h ago\./.test(stale.items[0].detail));
  const failed = readinessChecks({ ...GOOD, clock: { lastFinishedAt: 1, minutesAgo: 2, running: true, lastOk: false } }, []);
  assert.strictEqual(states(failed).clock, 'fix');
  assert.ok(/part of that run failed/.test(failed.items[0].detail));
  [never, stale, failed].forEach((r) => assert.strictEqual(r.ready, false));
});
ok('no Reply-to is something to fix, and says where', () => {
  const res = readinessChecks({ ...GOOD, email: { ready: true, replyTo: '', replyToSet: false } }, [emailSeq(true)]);
  assert.strictEqual(states(res).replyTo, 'fix');
  assert.ok(/CRM > Settings > Email/.test(res.items.find((i) => i.id === 'replyTo').detail));
  assert.strictEqual(readinessHeadline(res), 'Go-live check: 1 thing to fix first');
});
ok('email that cannot send is something to fix', () => {
  const res = readinessChecks({ ...GOOD, email: { ready: false, replyTo: 'a@b.co', replyToSet: true } }, []);
  assert.strictEqual(states(res).email, 'fix');
});
ok('the calendar matters only while a sequence stops on a booking', () => {
  const off = { ...GOOD, calendar: { connected: false, watching: false } };
  assert.strictEqual(states(readinessChecks(off, [emailSeq(true)])).calendar, 'fix');
  assert.strictEqual(states(readinessChecks(off, [{ active: true, stopOnBooking: false, steps: [{ channel: 'email' }] }])).calendar, undefined);
});
ok('texts are checked only when a sequence has a text step', () => {
  assert.strictEqual(states(readinessChecks(GOOD, [emailSeq(true)])).sms, undefined);
  const res = readinessChecks(GOOD, [emailSeq(true), textSeq(false)]);
  assert.strictEqual(states(res).sms, 'fix');
  assert.ok(/Email and task steps are unaffected/.test(res.items.find((i) => i.id === 'sms').detail));
  assert.strictEqual(states(readinessChecks({ ...GOOD, sms: { ready: true } }, [textSeq(true)])).sms, 'ok');
});
ok('the count of what is on is a note, never a blocker', () => {
  const some = readinessChecks(GOOD, [emailSeq(true), emailSeq(false), emailSeq(undefined)]);
  assert.strictEqual(some.items.find((i) => i.id === 'sequences').detail, '2 of 3 are on.');
  assert.strictEqual(readinessChecks(GOOD, [emailSeq(true), emailSeq(false)]).items.find((i) => i.id === 'sequences').detail, '1 of 2 is on.');
  assert.strictEqual(readinessChecks(GOOD, []).items.find((i) => i.id === 'sequences').detail, 'None yet.');
  assert.strictEqual(some.ready, true);
});
ok('a check that could not be reached says so and claims nothing', () => {
  const res = readinessChecks(null, [emailSeq(true)]);
  assert.deepStrictEqual(states(res), { unknown: 'note', sequences: 'note' });
  assert.strictEqual(res.ready, false);
  assert.strictEqual(readinessHeadline(res), 'Go-live check');
});
ok('several problems are counted, and nothing reads with a long dash', () => {
  const res = readinessChecks({
    clock: { lastFinishedAt: null, minutesAgo: null, running: false, lastOk: null },
    email: { ready: false, replyTo: '', replyToSet: false }, sms: { ready: false }, calendar: { connected: false }
  }, [emailSeq(true), textSeq(true)]);
  assert.strictEqual(res.fixes, 5);
  assert.strictEqual(readinessHeadline(res), 'Go-live check: 5 things to fix first');
  res.items.forEach((i) => assert.ok(!/[—–]/.test(i.title + i.detail)));
});
ok('the page draws the list from these, escaped, and opens it when something needs fixing', () => {
  assert.ok(/readinessChecks\(await getSequenceReadiness\(state\.companyId\), state\.sequences\)/.test(page));
  assert.ok(/<details class="card" id="seq-golive-card"[^>]*\$\{result\.fixes \? 'open' : ''\}>/.test(page));
  assert.ok(/\$\{escapeHtml\(i\.title\)\}/.test(page) && /\$\{escapeHtml\(i\.detail\)\}/.test(page));
  assert.ok(/\$\{escapeHtml\(readinessHeadline\(result\)\)\}/.test(page));
});

console.log(`\n${passed} passed`);
