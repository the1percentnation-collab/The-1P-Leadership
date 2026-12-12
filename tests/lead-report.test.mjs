// The dashboard's "Where leads come from" report, against the shipped
// arithmetic (public/js/lead-report-core.js).
//
// The report it replaces counted a customer only when someone had moved the
// stage by hand, and revenue only from deals marked won. This one has to
// count what the CRM records on its own, never count one sale twice, and
// never show a lead under a channel nobody recorded.
//
// Run: node tests/lead-report.test.mjs
import assert from 'node:assert';
import { loadPure } from './_load-pure.mjs';

const { leadReport, periodStart, keyOf, pct, ms, describeFirstTouch, PERIODS, VIEWS, NOT_RECORDED } = await loadPure('lead-report-core.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const NOW = Date.UTC(2026, 11, 11);
const DAY = 86400000;
const ts = (daysAgo) => ({ toMillis: () => NOW - daysAgo * DAY });
const paid = { channel: 'Paid social', source: 'facebook', medium: 'paid', campaign: 'spring-audit', landing: '/corporate' };
const search = { channel: 'Organic search', referrer: 'google.com', landing: '/speaking' };

const contacts = [
  { id: 'a', source: 'Alignment Audit', createdAt: ts(3), attribution: paid, stage: 'new' },
  { id: 'b', source: 'Alignment Audit', createdAt: ts(10), attribution: paid, stage: 'new', purchaseCount: 1, lifetimeValue: 5000 },
  { id: 'c', source: 'Speaking Request', createdAt: ts(40), attribution: search, stage: 'customer' },
  { id: 'd', source: 'Newsletter', createdAt: ts(200), stage: 'new' },
  { id: 'e', createdAt: ts(400), stage: 'new' },
  { id: 'f', source: 'CSV Import', stage: 'new' } // no creation date at all
];
const opps = [
  { contactId: 'b', status: 'won', value: 5000 },      // the same sale the purchase recorded
  { contactId: 'c', status: 'won', amountPaid: 7500 },
  { contactId: 'c', status: 'won', value: 2500 },
  { contactId: 'a', status: 'open', value: 65000 },     // not won: no revenue yet
  { contactId: 'gone', status: 'won', value: 999 }      // a contact that no longer exists
];
const appts = [
  { contactId: 'a', status: 'scheduled' },
  { contactId: 'a', status: 'completed' },             // two bookings, one person
  { contactId: 'd', status: 'cancelled' },
  { contactId: 'c', status: 'scheduled' }
];
const run = (view, period = 'all') => leadReport({ contacts, opps, appts, view, sinceMs: periodStart(period, NOW) });
const row = (r, key) => r.rows.find((x) => x.key === key);

console.log('lead report: what is counted');

ok('a booking counts the person once, and a cancelled one does not count', () => {
  const r = run('source');
  assert.strictEqual(row(r, 'Alignment Audit').booked, 1);
  assert.strictEqual(row(r, 'Newsletter').booked, 0);
  assert.strictEqual(r.totals.booked, 2);
});

ok('a customer is anyone who bought, was marked a customer, or has a won deal', () => {
  const r = run('source');
  assert.strictEqual(row(r, 'Alignment Audit').customers, 1, 'a recorded purchase with the stage untouched');
  assert.strictEqual(row(r, 'Speaking Request').customers, 1);
  assert.strictEqual(r.totals.customers, 2);
});

ok('a sale that was charged and also marked won is counted once', () => {
  const r = run('source');
  assert.strictEqual(row(r, 'Alignment Audit').revenue, 5000);
  assert.strictEqual(row(r, 'Speaking Request').revenue, 10000, 'two won deals for one person add up');
  assert.strictEqual(r.totals.revenue, 15000, 'an open deal, or one for a deleted contact, was counted');
});

ok('rows are ordered by what they earned, then by how far the leads got', () => {
  assert.deepStrictEqual(run('source').rows.map((x) => x.key), ['Speaking Request', 'Alignment Audit', 'CSV Import', 'Newsletter', 'Unknown']);
});

ok('the total row is the sum of the rows', () => {
  ['source', 'channel'].forEach((view) => {
    const r = run(view);
    ['leads', 'booked', 'customers', 'revenue'].forEach((k) =>
      assert.strictEqual(r.rows.reduce((n, x) => n + x[k], 0), r.totals[k], view + ' ' + k));
  });
});

console.log('lead report: the period');

ok('the period keeps only leads who arrived in it', () => {
  assert.strictEqual(run('source', '30').totals.leads, 2);
  assert.strictEqual(run('source', '90').totals.leads, 3);
  assert.strictEqual(run('source', '365').totals.leads, 4);
  assert.strictEqual(run('source', 'all').totals.leads, 6);
});

ok('a contact with no arrival date appears only under all time', () => {
  assert(!row(run('source', '365'), 'CSV Import'));
  assert.strictEqual(row(run('source', 'all'), 'CSV Import').leads, 1);
});

ok('revenue follows the lead, not the date of the sale', () => {
  assert.strictEqual(run('source', '30').totals.revenue, 5000);
  assert.strictEqual(run('source', '90').totals.revenue, 15000);
});

ok('an unknown period means all time, and each period is on the picker once', () => {
  assert.strictEqual(periodStart('nonsense', NOW), 0);
  assert.strictEqual(periodStart('30', NOW), NOW - 30 * DAY);
  assert.strictEqual(new Set(PERIODS.map((p) => p.id)).size, PERIODS.length);
  assert.deepStrictEqual(VIEWS.map((v) => v.id), ['source', 'channel', 'campaign']);
});

console.log('lead report: how they found you');

ok('a lead with no recorded arrival is "Not recorded", never guessed', () => {
  const r = run('channel');
  assert.strictEqual(row(r, NOT_RECORDED).leads, 3);
  assert.strictEqual(row(r, 'Paid social').leads, 2);
  assert.strictEqual(row(r, 'Paid social').revenue, 5000);
  assert.strictEqual(row(r, 'Organic search').customers, 1);
  assert(!row(r, 'Direct'), 'a gap was reported as Direct');
});

ok('the campaign view lists only leads whose link named one', () => {
  const r = run('campaign');
  assert.deepStrictEqual(r.rows.map((x) => [x.key, x.leads, x.booked, x.customers]), [['spring-audit', 2, 1, 1]]);
  assert.strictEqual(r.totals.leads, 2);
  assert.strictEqual(keyOf({ attribution: { channel: 'Direct' } }, 'campaign'), null);
});

ok('nothing to report is an empty table, not an error', () => {
  const r = leadReport();
  assert.deepStrictEqual(r, { rows: [], totals: { leads: 0, booked: 0, customers: 0, revenue: 0 } });
  assert.strictEqual(pct(0, 0), '0%');
  assert.strictEqual(pct(1, 3), '33%');
});

ok('dates are read whether they are a Timestamp, a Date, a number or text', () => {
  assert.strictEqual(ms({ toMillis: () => 5 }), 5);
  assert.strictEqual(ms({ seconds: 2 }), 2000);
  assert.strictEqual(ms(new Date(7)), 7);
  assert.strictEqual(ms(9), 9);
  assert.strictEqual(ms('2026-12-11T00:00:00Z'), NOW);
  assert.strictEqual(ms(null), 0);
  assert.strictEqual(ms('not a date'), 0);
});

ok('the contact card line reads in plain words, and is blank when nothing was recorded', () => {
  assert.strictEqual(describeFirstTouch(paid), 'Paid social · facebook / paid · campaign spring-audit · landed on /corporate');
  assert.strictEqual(describeFirstTouch(search), 'Organic search · from google.com · landed on /speaking');
  assert.strictEqual(describeFirstTouch(null), '');
  assert.strictEqual(describeFirstTouch({}), '');
});

console.log(`\n${passed} passed` + (process.exitCode ? ', with failures' : ''));
