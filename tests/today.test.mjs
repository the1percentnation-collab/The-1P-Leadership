// The dashboard's Today list, against the shipped rules
// (public/js/today-core.js).
//
// Today has one job: put the people closest to a signed client at the top,
// once each, and leave everyone else off. These pin the order, the promise
// behind the scorecard row, when a hot lead stops being one, and that an
// empty CRM reads as clear and not as broken.
//
// Run: node tests/today.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { loadPure } from './_load-pure.mjs';

const {
  buildToday, todaySummary, hotTagOf, ago, until, ms, RANK, KIND_LABEL, HOT_TAGS,
  HOT_WINDOW_DAYS, LOOKBACK_DAYS, SCORECARD_HOURS
} = await loadPure('today-core.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const HOUR = 3600000;
const DAY = 24 * HOUR;
// Noon local time on a fixed day, so "today" has room on both sides.
const NOW = new Date(2026, 11, 9, 12, 0, 0).getTime();
const ts = (t) => ({ toMillis: () => t });
const iso = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const kinds = (r) => r.items.map((i) => i.kind);
const keys = (r) => r.items.map((i) => i.key);
const run = (input) => buildToday({ now: NOW, ...input });

ok('an empty CRM is clear, not broken', () => {
  const r = buildToday();
  assert.deepStrictEqual(r.items, []);
  assert.strictEqual(r.total, 0);
  assert.strictEqual(todaySummary(r), 'Nothing is waiting on you.');
  assert.deepStrictEqual(run({ contacts: [null, {}], tasks: [null], appts: [null], opps: [null], scorecards: [null], conversations: [null] }).items, []);
});

ok('every kind has a rank and a label', () => {
  assert.deepStrictEqual(Object.keys(RANK).sort(), Object.keys(KIND_LABEL).sort());
  assert.deepStrictEqual(Object.keys(RANK), ['scorecard', 'session', 'outcome', 'hot', 'reply', 'nextstep', 'task']);
});

ok('the order is closeness to a client: scorecard, session, outcome, hot lead, reply, deal, task', () => {
  const r = run({
    contacts: [
      { id: 'hot', name: 'Hot Lead', tags: ['Alignment Audit'], createdAt: ts(NOW - 3 * HOUR), stage: 'new' },
      { id: 'reply', name: 'Reply', emailUnreadCount: 2, lastEmailAt: ts(NOW - 2 * HOUR) },
      { id: 'deal', name: 'Deal' },
      { id: 'sess', name: 'Session' },
      { id: 'old', name: 'Old Session' },
      { id: 'sc', name: 'Scorecard' }
    ],
    tasks: [{ id: 't1', title: 'Send the invoice', status: 'open', dueAt: ts(NOW - 2 * DAY) }],
    opps: [{ id: 'o1', status: 'open', contactId: 'deal', title: 'Core annual program', value: 65000 }],
    appts: [
      { id: 'a1', status: 'scheduled', contactId: 'sess', title: 'Alignment Audit', startAt: ts(NOW + 2 * HOUR) },
      { id: 'a2', status: 'scheduled', contactId: 'old', title: 'Discovery call', startAt: ts(NOW - 2 * DAY) }
    ],
    scorecards: [{ id: 's1', status: 'draft', sessionDate: iso(NOW - DAY), orgName: 'Northwind', contactId: 'sc' }]
  });
  assert.deepStrictEqual(kinds(r), ['scorecard', 'session', 'outcome', 'hot', 'reply', 'nextstep', 'task']);
  assert.strictEqual(r.total, 7);
  assert.strictEqual(todaySummary(r), '1 scorecard owed · 1 session today · 1 session to close out · 1 hot lead · 1 reply waiting · 1 deal with no next step · 1 task due');
});

ok('a scorecard is owed from the session day, for 48 hours, and not before', () => {
  const draft = (sessionDate, extra = {}) => ({ id: 'x', status: 'draft', sessionDate, orgName: 'Northwind', ...extra });
  assert.strictEqual(SCORECARD_HOURS, 48);
  assert.deepStrictEqual(kinds(run({ scorecards: [draft(iso(NOW + 2 * DAY))] })), [], 'a session two days out owes nothing yet');
  const today = run({ scorecards: [draft(iso(NOW))] }).items[0];
  assert.ok(today && today.kind === 'scorecard' && /is due in 2d\./.test(today.why), today && today.why);
  const late = run({ scorecards: [draft(iso(NOW - 4 * DAY))] }).items[0];
  assert.ok(/session is \d+[hd] overdue\./.test(late.why) && !/due \d+[hd] overdue/.test(late.why) && late.urgent === true, late.why);
  assert.strictEqual(late.href, '/scorecards.html?id=x');
  assert.deepStrictEqual(kinds(run({ scorecards: [draft(iso(NOW - DAY), { status: 'delivered' })] })), [], 'delivered is done');
  assert.deepStrictEqual(kinds(run({ scorecards: [draft('')] })), [], 'no session date, nothing owed yet');
});

ok('an Audit session that was held with no scorecard started is the top of the list', () => {
  // Asked three weeks ago, so the hot lead rule is out of the picture here.
  const contacts = [{ id: 'c', name: 'Dana Cole', tags: ['Alignment Audit'], createdAt: ts(NOW - 21 * DAY) }];
  const appts = [{ id: 'a', status: 'completed', contactId: 'c', startAt: ts(NOW - 20 * HOUR) }];
  const r = run({ contacts, appts });
  assert.deepStrictEqual(keys(r), ['scorecard-new:c']);
  assert.ok(/No scorecard started/.test(r.items[0].why) && /Due in 1d\./.test(r.items[0].why), r.items[0].why);
  // A scorecard exists for them: the draft row speaks for it, or nothing does.
  assert.deepStrictEqual(keys(run({ contacts, appts, scorecards: [{ id: 's', status: 'delivered', sessionDate: iso(NOW - DAY), contactId: 'c' }] })), []);
  // A canceled session was never held.
  assert.deepStrictEqual(keys(run({ contacts, appts: [{ ...appts[0], status: 'canceled' }] })), []);
  // Someone who is not an Audit request owes no scorecard.
  assert.deepStrictEqual(keys(run({ contacts: [{ id: 'c', name: 'Dana', tags: ['Member'] }], appts })), []);
  // Too long ago to chase.
  assert.deepStrictEqual(keys(run({ contacts, appts: [{ ...appts[0], startAt: ts(NOW - (LOOKBACK_DAYS + 1) * DAY) }] })), []);
});

ok('sessions: today is listed in time order, a held one asks for its outcome, a canceled one is gone', () => {
  const contacts = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Cy' }];
  const r = run({
    contacts,
    appts: [
      { id: '2', status: 'scheduled', contactId: 'b', title: 'Call', startAt: ts(NOW + 3 * HOUR) },
      { id: '1', status: 'scheduled', contactId: 'a', title: 'Call', startAt: ts(NOW + 1 * HOUR) },
      { id: '3', status: 'canceled', contactId: 'c', title: 'Call', startAt: ts(NOW + 2 * HOUR) },
      { id: '4', status: 'scheduled', contactId: 'c', title: 'Call', startAt: ts(NOW + 2 * DAY) },
      { id: '5', status: 'completed', contactId: 'c', title: 'Call', startAt: ts(NOW - 2 * DAY) },
      { id: '6', status: 'scheduled', title: 'Focus block', startAt: ts(NOW - 2 * DAY) }
    ]
  });
  assert.deepStrictEqual(keys(r), ['session:1', 'session:2']);
  assert.strictEqual(r.items[0].urgent, true, 'within two hours');
  assert.strictEqual(r.items[1].urgent, false);
  const held = run({ contacts, appts: [{ id: '7', status: 'scheduled', contactId: 'a', title: 'Discovery call', startAt: ts(NOW - 3 * DAY) }] });
  assert.deepStrictEqual(keys(held), ['outcome:7']);
  assert.ok(/set the next step/.test(held.items[0].why));
});

ok('a hot lead stays until a person reaches them, they book, or two weeks pass', () => {
  const lead = (extra = {}) => ({ id: 'h', name: 'Lee', tags: ['Speaking Request'], createdAt: ts(NOW - 5 * HOUR), stage: 'new', ...extra });
  const one = (input) => keys(run(input));
  assert.deepStrictEqual(one({ contacts: [lead()] }), ['hot:h']);
  assert.ok(/Asked about speaking 5h ago\. No reply from you yet\./.test(run({ contacts: [lead()] }).items[0].why));
  // Reached by a person after they arrived.
  assert.deepStrictEqual(one({ contacts: [lead({ lastContactedAt: ts(NOW - HOUR), lastContactDirection: 'out' })] }), []);
  // They wrote in: that is not the owner reaching them.
  assert.deepStrictEqual(one({ contacts: [lead({ lastContactedAt: ts(NOW - HOUR), lastContactDirection: 'in' })] }), ['hot:h']);
  // Outreach from before this request does not count.
  assert.deepStrictEqual(one({ contacts: [lead({ lastContactedAt: ts(NOW - 9 * DAY), lastContactDirection: 'out' })] }), ['hot:h']);
  // A sequence emailed them and left the owner a task: still on the list, naming the task.
  const withTask = run({
    contacts: [lead({ lastContactedAt: ts(NOW - HOUR), lastContactDirection: 'out' })],
    tasks: [{ id: 't', status: 'open', contactId: 'h', title: 'Call about the keynote', dueAt: ts(NOW + HOUR) }]
  });
  assert.deepStrictEqual(keys(withTask), ['hot:h']);
  assert.ok(/Task: Call about the keynote\./.test(withTask.items[0].why));
  assert.deepStrictEqual(withTask.items[0].also, [], 'the task is not repeated underneath');
  // Booked: the calendar carries it now.
  assert.deepStrictEqual(one({ contacts: [lead()], appts: [{ id: 'a', status: 'scheduled', contactId: 'h', startAt: ts(NOW + 3 * DAY) }] }), []);
  // Too old, a customer, lost, or not a hot tag.
  assert.deepStrictEqual(one({ contacts: [lead({ createdAt: ts(NOW - (HOT_WINDOW_DAYS + 1) * DAY) })] }), []);
  assert.deepStrictEqual(one({ contacts: [lead({ stage: 'customer' })] }), []);
  assert.deepStrictEqual(one({ contacts: [lead({ stage: 'lost' })] }), []);
  assert.deepStrictEqual(one({ contacts: [lead({ tags: ['Member', 'Newsletter'] })] }), []);
  assert.deepStrictEqual(one({ contacts: [lead({ createdAt: null })] }), []);
});

ok('hot leads are ordered by what they asked for, then newest first', () => {
  assert.strictEqual(HOT_TAGS[0].tag, 'Alignment Audit');
  assert.strictEqual(hotTagOf({ tags: ['Contact Form', 'Alignment Audit'] }).tag, 'Alignment Audit');
  assert.strictEqual(hotTagOf({ tags: [] }), null);
  assert.strictEqual(hotTagOf(null), null);
  const r = run({ contacts: [
    { id: 'msg', tags: ['Contact Form'], createdAt: ts(NOW - HOUR) },
    { id: 'audit-old', tags: ['Alignment Audit'], createdAt: ts(NOW - 3 * DAY) },
    { id: 'speak', tags: ['Speaking Request'], createdAt: ts(NOW - 2 * HOUR) },
    { id: 'audit-new', tags: ['Alignment Audit'], createdAt: ts(NOW - HOUR) }
  ] });
  assert.deepStrictEqual(keys(r), ['hot:audit-new', 'hot:audit-old', 'hot:speak', 'hot:msg']);
});

ok('replies: unread email and unread texts, oldest first', () => {
  const r = run({
    contacts: [
      { id: 'e', name: 'Em', emailUnreadCount: 1, lastEmailAt: ts(NOW - 3 * HOUR) },
      { id: 'read', name: 'Read', emailUnreadCount: 0, lastEmailAt: ts(NOW - HOUR) },
      { id: 's', name: 'Sam' }
    ],
    conversations: [
      { id: 's', unreadCount: 3, lastMessageAt: ts(NOW - 5 * HOUR) },
      { id: 'stranger', unreadCount: 1, contactPhone: '+15550100', lastMessageAt: ts(NOW - HOUR) },
      { id: 'quiet', unreadCount: 0 }
    ]
  });
  assert.deepStrictEqual(keys(r), ['reply-sms:s', 'reply-email:e', 'reply-sms:stranger']);
  assert.strictEqual(r.items[0].href, '/conversations.html');
  assert.strictEqual(r.items[1].href, '/contact?id=e');
  assert.strictEqual(r.items[2].name, '+15550100');
});

ok('an open deal is listed only when nothing is ahead of it on the calendar', () => {
  const contacts = [{ id: 'd', name: 'Drew' }];
  const deal = { id: 'o', status: 'open', contactId: 'd', title: 'Leadership retreat', value: 22000 };
  const one = (input) => keys(run({ contacts, opps: [deal], ...input }));
  assert.deepStrictEqual(one({}), ['nextstep:o']);
  assert.ok(/\(\$22,000\)\. Nothing on the calendar\./.test(run({ contacts, opps: [deal] }).items[0].why));
  assert.deepStrictEqual(one({ appts: [{ id: 'a', status: 'scheduled', contactId: 'd', startAt: ts(NOW + 2 * DAY) }] }), [], 'a future session is a next step');
  assert.deepStrictEqual(one({ tasks: [{ id: 't', status: 'open', contactId: 'd', title: 'Send proposal', dueAt: ts(NOW + 3 * DAY) }] }), [], 'a dated task is a next step');
  // A task with no date, a finished task and a past session are not.
  assert.deepStrictEqual(one({ tasks: [{ id: 't', status: 'open', contactId: 'd', title: 'Someday' }] }), ['nextstep:o']);
  assert.deepStrictEqual(one({ tasks: [{ id: 't', status: 'done', contactId: 'd', dueAt: ts(NOW + DAY) }] }), ['nextstep:o']);
  assert.deepStrictEqual(one({ appts: [{ id: 'a', status: 'completed', contactId: 'd', startAt: ts(NOW - 20 * DAY) }] }), ['nextstep:o']);
  // Won and lost deals are not open.
  assert.deepStrictEqual(keys(run({ contacts, opps: [{ ...deal, status: 'won' }, { ...deal, id: 'p', status: 'lost' }] })), []);
  // The bigger deal comes first.
  const two = run({ contacts: [...contacts, { id: 'e', name: 'Eve' }], opps: [deal, { id: 'big', status: 'open', contactId: 'e', value: 65000 }] });
  assert.deepStrictEqual(keys(two), ['nextstep:big', 'nextstep:o']);
});

ok('tasks: overdue and due today only, oldest first', () => {
  const r = run({ tasks: [
    { id: 'today', status: 'open', title: 'Send recap', dueAt: ts(NOW + 2 * HOUR) },
    { id: 'late', status: 'open', title: 'Call back', dueAt: ts(NOW - 3 * DAY) },
    { id: 'later', status: 'open', title: 'Plan Q2', dueAt: ts(NOW + 5 * DAY) },
    { id: 'done', status: 'done', title: 'Done', dueAt: ts(NOW - DAY) },
    { id: 'nodate', status: 'open', title: 'Someday' }
  ] });
  assert.deepStrictEqual(keys(r), ['task:late', 'task:today']);
  assert.ok(/^Overdue since/.test(r.items[0].why) && r.items[1].why === 'Due today.');
  // A task with nobody on it is named by its title, not by the word "Task".
  assert.deepStrictEqual(r.items.map((i) => i.name), ['Call back', 'Send recap']);
  const withPerson = run({ contacts: [{ id: 'p', name: 'Pia' }], tasks: [{ id: 'x', status: 'open', contactId: 'p', title: 'Send recap', dueAt: ts(NOW + HOUR) }] }).items[0];
  assert.ok(withPerson.name === 'Pia' && withPerson.why === 'Send recap. Due today.', JSON.stringify(withPerson));
  assert.strictEqual(r.items[0].href, '/tasks.html');
});

ok('one row per person, at their highest rank, with the rest underneath', () => {
  const r = run({
    contacts: [{ id: 'c', name: 'Casey', emailUnreadCount: 1, lastEmailAt: ts(NOW - HOUR) }],
    appts: [{ id: 'a', status: 'scheduled', contactId: 'c', title: 'Proposal review', startAt: ts(NOW + 4 * HOUR) }],
    opps: [{ id: 'o', status: 'open', contactId: 'c', title: 'Core', value: 65000 }],
    tasks: [{ id: 't', status: 'open', contactId: 'c', title: 'Bring the scorecard', dueAt: ts(NOW - DAY) }]
  });
  assert.strictEqual(r.total, 1);
  assert.strictEqual(r.items[0].kind, 'session');
  assert.strictEqual(r.items[0].also.length, 2, JSON.stringify(r.items[0].also));
  assert.ok(/Emailed you/.test(r.items[0].also[0]) && /Bring the scorecard/.test(r.items[0].also[1]));
  assert.deepStrictEqual(r.counts, { scorecard: 0, session: 1, outcome: 0, hot: 0, reply: 0, nextstep: 0, task: 0 });
  assert.ok(!('sort' in r.items[0]), 'the sort key is internal');
});

ok('times read plainly and tolerate every stored shape', () => {
  assert.strictEqual(ago(NOW - 2 * 60000, NOW), 'just now');
  assert.strictEqual(ago(NOW - 40 * 60000, NOW), '40m ago');
  assert.strictEqual(ago(NOW - 5 * HOUR, NOW), '5h ago');
  assert.strictEqual(ago(NOW - 3 * DAY, NOW), '3d ago');
  assert.strictEqual(ago(0, NOW), '');
  assert.strictEqual(until(NOW + 5 * HOUR, NOW), 'in 5h');
  assert.strictEqual(until(NOW - 3 * HOUR, NOW), '3h overdue');
  assert.strictEqual(until(NOW + 2 * DAY, NOW), 'in 2d');
  assert.strictEqual(ms(null), 0);
  assert.strictEqual(ms(ts(5)), 5);
  assert.strictEqual(ms(new Date(7)), 7);
  assert.strictEqual(ms({ seconds: 2, nanoseconds: 0 }), 2000);
  assert.strictEqual(ms('2026-12-09T00:00:00Z'), Date.UTC(2026, 11, 9));
  assert.strictEqual(ms('not a date'), 0);
  assert.strictEqual(ms(NaN), 0);
});

ok('the dashboard renders Today first, escapes every field and survives a refused scorecard read', () => {
  const src = fs.readFileSync(new URL('../public/js/crm-dashboard.js', import.meta.url), 'utf8');
  assert.ok(/from '\.\/today-core\.js'/.test(src), 'the dashboard does not use the shipped rules');
  assert.ok(src.indexOf('id="crm-today"') > 0 && src.indexOf('id="crm-today"') < src.indexOf('class="crm-widgets"'), 'Today is not above the numbers');
  const row = src.slice(src.indexOf('function todayRowHtml'), src.indexOf('function renderToday'));
  ['i.href', 'i.name', 'i.why', 'i.cta', 'a'].forEach((f) => {
    assert.ok(row.includes(`escapeHtml(${f})`), `${f} reaches the page unescaped`);
  });
  const load = src.slice(src.indexOf('async function loadScorecards'), src.indexOf('function todayRowHtml'));
  assert.ok(/catch \(e\) \{\s*return \[\];/.test(load), 'a refused scorecard read would break the page');
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  ['.today-card', '.today-row', '.today-kind', '.today-cta', '.today-more', '.today-clear'].forEach((c) => {
    assert.ok(css.includes(c + ' {'), `no style for ${c}`);
  });
});

console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
