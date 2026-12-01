// Streak days and the points chart are counted in the member's own time
// zone, not UTC. A member in Chicago who visits at 6pm Monday and 9pm
// Tuesday has shown up two days running; counted in UTC the second visit is
// already Wednesday, which skipped a day and wiped the streak.
//
// Run: node tests/streak.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');
function fnSource(name) {
  const start = src.indexOf(`\nfunction ${name}(`);
  assert(start >= 0, `function ${name} not found`);
  return src.slice(start, src.indexOf('\n}\n', start) + 3);
}
const sandbox = { Intl };
vm.createContext(sandbox);
vm.runInContext(
  ['utcDayKey', 'safeTimeZone', 'zoneDayKey', 'nextStreak', 'previousUtcDayKey'].map(fnSource).join('\n')
    + '\nthis.api = { utcDayKey, safeTimeZone, zoneDayKey, nextStreak };',
  sandbox
);
const { safeTimeZone, zoneDayKey, nextStreak } = sandbox.api;
const plain = (v) => JSON.parse(JSON.stringify(v));

let passed = 0;
const pending = [];
function ok(name, run) {
  pending.push(Promise.resolve().then(run).then(
    () => { passed++; console.log('  ✓ ' + name); },
    (e) => { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
  ));
}

console.log('streak — days in the member\'s own time zone');

const CHI = 'America/Chicago';
// 9pm Tuesday 2027-03-02 in Chicago is 03:00 UTC on Wednesday 2027-03-03.
const TUE_9PM_CHI = new Date(Date.UTC(2027, 2, 3, 3, 0));

ok('an evening visit is counted on the local day, not UTC\'s tomorrow', () => {
  assert.strictEqual(zoneDayKey(TUE_9PM_CHI, CHI), '2027-03-02');
  assert.strictEqual(zoneDayKey(TUE_9PM_CHI, null), '2027-03-03');
});

ok('an unknown or malformed zone falls back to UTC', () => {
  assert.strictEqual(safeTimeZone('Not/AZone'), null);
  assert.strictEqual(safeTimeZone('America/Chicago; drop'), null);
  assert.strictEqual(safeTimeZone(42), null);
  assert.strictEqual(zoneDayKey(TUE_9PM_CHI, 'Not/AZone'), '2027-03-03');
});

ok('Monday evening then Tuesday evening is a two-day streak', () => {
  const r = plain(nextStreak({ last: '2027-03-01', today: zoneDayKey(TUE_9PM_CHI, CHI), current: 1, longest: 1 }));
  assert.deepStrictEqual(r, { current: 2, longest: 2, day: '2027-03-02', changed: true });
});

ok('a second visit the same day changes nothing', () => {
  const r = plain(nextStreak({ last: '2027-03-02', today: '2027-03-02', current: 4, longest: 9 }));
  assert.deepStrictEqual(r, { current: 4, longest: 9, day: '2027-03-02', changed: false });
});

ok('a missed day starts the streak over but keeps the best', () => {
  const r = plain(nextStreak({ last: '2027-02-27', today: '2027-03-02', current: 6, longest: 6 }));
  assert.deepStrictEqual(r, { current: 1, longest: 6, day: '2027-03-02', changed: true });
});

ok('a first visit is day one', () => {
  const r = plain(nextStreak({ last: null, today: '2027-03-02', current: 0, longest: 0 }));
  assert.deepStrictEqual(r, { current: 1, longest: 1, day: '2027-03-02', changed: true });
});

ok('moving from UTC days to local days never wipes a streak', () => {
  // Stored under UTC as 03-03; the first local-zone visit reads as 03-02.
  const r = plain(nextStreak({ last: '2027-03-03', today: '2027-03-02', current: 12, longest: 12 }));
  assert.deepStrictEqual(r, { current: 12, longest: 12, day: '2027-03-03', changed: false });
});

ok('the month rolls over correctly', () => {
  const r = plain(nextStreak({ last: '2027-02-28', today: '2027-03-01', current: 3, longest: 3 }));
  assert.strictEqual(r.current, 4);
});

ok('the chart counts days the same way the server does', async () => {
  const ph = await import('../public/js/points-history.js');
  assert.strictEqual(ph.zoneDayKey(TUE_9PM_CHI, CHI), zoneDayKey(TUE_9PM_CHI, CHI));
  assert.deepStrictEqual(ph.dayKeysEndingAt('2027-03-02', 3), ['2027-02-28', '2027-03-01', '2027-03-02']);
  const series = ph.dailySeries({ '2027-03-02': 15, '2027-03-03': 99 }, { days: 2, now: TUE_9PM_CHI.getTime(), timeZone: CHI });
  assert.deepStrictEqual(series.map((d) => [d.key, d.value, d.isToday]),
    [['2027-03-01', 0, false], ['2027-03-02', 15, true]]);
});

ok('with no zone the chart is unchanged (UTC)', async () => {
  const ph = await import('../public/js/points-history.js');
  const series = ph.dailySeries({ '2027-03-03': 5 }, { days: 1, now: TUE_9PM_CHI.getTime() });
  assert.deepStrictEqual(series.map((d) => [d.key, d.value]), [['2027-03-03', 5]]);
});

Promise.all(pending).then(() => console.log(`\n${passed} checks passed.`));
