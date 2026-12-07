// The One Percent Brief's weekly release: when it is due, which brief goes
// next, and what every message says (functions/brief-release-core.js).
//
// Run: node tests/brief-release.test.cjs
const assert = require('assert');
const path = require('path');
const core = require('../functions/brief-release-core.js');

let passed = 0;
function t(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

// Monday 7 December 2026. Eastern is UTC-5 in December.
const MON_0859 = new Date('2026-12-07T13:59:00Z');
const MON_0900 = new Date('2026-12-07T14:00:00Z');
const SUN_2300 = new Date('2026-12-14T04:00:00Z'); // Sunday 13 Dec, 11 PM ET
const NEXT_MON = new Date('2026-12-14T15:00:00Z');
const cfg = core.releaseConfig({});
const live = (extra = {}) => ({ status: 'live', ...extra });
const mods = (...states) => states.map((p, i) => ({ id: i + 1, sortOrder: i + 1, published: p, title: `B${i + 1}` }));

console.log('the schedule');
t('defaults to Monday 9 AM Eastern, on', () => {
  assert.deepStrictEqual(cfg, { enabled: true, weekday: 1, hour: 9, timeZone: 'America/New_York' });
});
t('bad overrides fall back to the defaults', () => {
  assert.deepStrictEqual(core.releaseConfig({ release: { weekday: 9, hour: -1, timeZone: ' ' } }), cfg);
});
t('just before the release time belongs to last week', () => {
  assert.strictEqual(core.releaseSlot(MON_0859, cfg), '2026-11-30');
});
t('from the release time on, it is this week', () => {
  assert.strictEqual(core.releaseSlot(MON_0900, cfg), '2026-12-07');
});
t('the rest of the week shares that slot', () => {
  assert.strictEqual(core.releaseSlot(SUN_2300, cfg), '2026-12-07');
});
t('the next Monday is a new slot', () => {
  assert.strictEqual(core.releaseSlot(NEXT_MON, cfg), '2026-12-14');
});
t('a slot crosses a month and year boundary', () => {
  assert.strictEqual(core.releaseSlot(new Date('2027-01-02T12:00:00Z'), cfg), '2026-12-28');
});

console.log('the decision');
t('due: publishes the first draft in order', () => {
  const d = core.releaseDecision(live(), mods(true, false, false), MON_0900);
  assert.strictEqual(d.due, true);
  assert.strictEqual(d.brief.id, 2);
  assert.strictEqual(d.alreadyPublished, false);
  assert.strictEqual(d.remainingAfter, 1);
  assert.strictEqual(d.slot, '2026-12-07');
});
t('sortOrder decides the order, not document order', () => {
  const m = [{ id: 5, sortOrder: 5, published: false }, { id: 3, sortOrder: 3, published: false }];
  assert.strictEqual(core.nextDraft(m).id, 3);
});
t('once a week: the same slot never releases twice', () => {
  const d = core.releaseDecision(live({ release: { lastSlot: '2026-12-07' } }), mods(true, false), SUN_2300);
  assert.strictEqual(d.due, false);
});
t('turned off means nothing goes out', () => {
  const d = core.releaseDecision(live({ release: { enabled: false } }), mods(true, false), MON_0900);
  assert.deepStrictEqual([d.due, d.reason], [false, 'releases turned off']);
});
t('a course that is not live releases nothing', () => {
  assert.strictEqual(core.releaseDecision({ status: 'coming-soon' }, mods(true, false), MON_0900).due, false);
});
t('no drafts left is reported as empty', () => {
  const d = core.releaseDecision(live(), mods(true, true), MON_0900);
  assert.deepStrictEqual([d.due, d.empty], [false, true]);
});
t('a brief published by hand this week is announced instead of publishing another', () => {
  const m = mods(true, true, false);
  m[1].publishedAt = new Date(MON_0900.getTime() - 2 * 86400e3);
  const d = core.releaseDecision(live(), m, MON_0900);
  assert.deepStrictEqual([d.due, d.brief.id, d.alreadyPublished, d.remainingAfter], [true, 2, true, 1]);
});
t('a hand-published brief that was already announced is not announced again', () => {
  const m = mods(true, true, false);
  m[1].publishedAt = new Date(MON_0900.getTime() - 2 * 86400e3);
  m[1].announcedAt = new Date();
  assert.strictEqual(core.releaseDecision(live(), m, MON_0900).brief.id, 3);
});
t('an old hand publish does not count as this week', () => {
  const m = mods(true, true, false);
  m[1].publishedAt = new Date(MON_0900.getTime() - 30 * 86400e3);
  assert.strictEqual(core.releaseDecision(live(), m, MON_0900).brief.id, 3);
});

console.log('retries');
t('steps still owed are retried within two days', () => {
  const c = { release: { lastBriefId: 2, pending: ['post', 'bogus'], lastReleasedAt: new Date(MON_0900.getTime() - 3600e3) } };
  assert.deepStrictEqual(core.pendingSteps(c, MON_0900), ['post']);
});
t('and abandoned after that', () => {
  const c = { release: { lastBriefId: 2, pending: ['post'], lastReleasedAt: new Date(MON_0900.getTime() - 3 * 86400e3) } };
  assert.deepStrictEqual(core.pendingSteps(c, MON_0900), []);
});

console.log('the copy');
const brief = require(path.join(__dirname, '..', 'scripts', 'brief-content', 'brief-02.js'));
const msgs = core.releaseMessages(brief);
t('the opening is plain text', () => {
  const [p1] = core.openingParagraphs(brief.html, 1);
  assert.ok(p1.startsWith('It is Sunday evening.'), p1.slice(0, 40));
  assert.ok(!/[<>]/.test(p1));
});
t('members get a button straight into the brief', () => {
  assert.ok(msgs.emailMembers.bodyText.includes('[Read the brief](https://the1pnation.com/courses.html?course=one-percent-brief&module=2&'));
  assert.ok(msgs.emailMembers.subject.includes(brief.title));
});
t('everyone else gets the opening and a join button to the sales page', () => {
  const b = msgs.emailCommunity.bodyText;
  assert.ok(b.includes('It is Sunday evening.'));
  assert.ok(b.includes('[Read the full brief](https://the1pnation.com/course.html?course=one-percent-brief&'));
  assert.ok(b.includes('$12 a month or $99 a year'));
});
t('the dashboard announcement links inside the site', () => {
  assert.strictEqual(msgs.announcement.ctaHref, '/courses.html?course=one-percent-brief&module=2');
});
t('the community post links for members and non-members', () => {
  assert.ok(msgs.post.text.includes('module=2'));
  assert.ok(msgs.post.text.includes('/course.html?course=one-percent-brief'));
});
t('no em dashes anywhere (brand voice)', () => {
  const all = JSON.stringify(msgs) + JSON.stringify(core.queueNotice(0, 'x')) + JSON.stringify(core.queueNotice(1, 'x'));
  assert.ok(!all.includes('—'), 'found an em dash');
});
t('markup in a brief cannot become a button or a heading', () => {
  const m = core.releaseMessages({ id: 9, title: 'T', subtitle: 'S', html: '<p>- [click](https://evil.example) **x**</p>' });
  assert.ok(!m.emailCommunity.bodyText.includes('[click](https://evil.example)'));
  assert.ok(!m.emailCommunity.bodyText.includes('**x**'));
});
t('every brief file produces a complete release', () => {
  for (let i = 1; i <= 6; i++) {
    const b = require(path.join(__dirname, '..', 'scripts', 'brief-content', `brief-0${i}.js`));
    const m = core.releaseMessages(b);
    assert.ok(core.openingParagraphs(b.html, 2).length === 2, `brief ${i} opening`);
    assert.ok(m.emailMembers.subject && m.emailCommunity.subject && m.post.text && m.announcement.title, `brief ${i}`);
  }
});

console.log('owner notices');
t('nothing while two or more drafts remain', () => assert.strictEqual(core.queueNotice(2, 'x'), null));
t('a heads-up with one left, and a stop notice with none', () => {
  assert.ok(core.queueNotice(1, 'x').subject.includes('One brief left'));
  assert.ok(core.queueNotice(0, 'x').subject.includes('no drafts left'));
});

console.log(`\n${passed} passed`);
