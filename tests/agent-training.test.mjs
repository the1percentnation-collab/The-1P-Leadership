// Be the One They Call (/be-the-one): the dates never imply something untrue,
// the copy keeps the Aligned Wealth recruiting rules, and a sign-up is tagged
// as a recruit only when the agent asked to talk about the team.
//
// Run: node tests/agent-training.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { loadPure } from './_load-pure.mjs';

const { TRAINING, schedule, dayLabel, timeLabel } = await loadPure('agent-training-data.js');
const careers = createRequire(import.meta.url)('../functions/careers.js');
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('agent training: dates');
const cfg = { night1: '2027-02-02T19:00:00-06:00', night2: '2027-02-03T19:00:00-06:00' };
const at = (iso) => Date.parse(iso);

ok('no dates, half the dates, or dates out of order show no schedule', () => {
  assert.strictEqual(schedule({ night1: '', night2: '' }), null);
  assert.strictEqual(schedule({ ...cfg, night2: '' }, 0), null);
  assert.strictEqual(schedule({ night1: cfg.night2, night2: cfg.night1 }, 0), null);
  assert.strictEqual(schedule({ night1: 'soon', night2: 'later' }, 0), null);
});
ok('it counts to night one, then night two, then stops by itself', () => {
  assert.strictEqual(schedule(cfg, at('2027-01-20T12:00:00Z')).next, at(cfg.night1));
  assert.strictEqual(schedule(cfg, at('2027-02-03T12:00:00-06:00')).next, at(cfg.night2));
  assert.strictEqual(schedule(cfg, at('2027-02-04T12:00:00-06:00')), null);
});
ok('days and times are written in Central, with Eastern beside it', () => {
  assert.strictEqual(dayLabel(at(cfg.night1)), 'Tue, Feb 2');
  assert.strictEqual(timeLabel(at(cfg.night1)), '7 PM Central / 8 PM Eastern');
});
ok('the settings on the site are usable', () => {
  if (TRAINING.night1 || TRAINING.night2) assert.ok(schedule(TRAINING, 0), 'night1 and night2 must both be dates, in order');
  for (const k of ['videoUrl', 'captionsUrl']) assert.ok(!TRAINING[k] || /^(https:\/\/|\/)/.test(TRAINING[k]), k);
  assert.ok(!/\$\s?\d/.test(JSON.stringify(TRAINING.stories)), 'no dollar figures in a story');
});

console.log('agent training: the page');
const html = read('public/be-the-one.html');
const copy = html.split('<main')[1];
ok('no dollar figures, no promised results, no em dashes', () => {
  assert.ok(!/\$\s?\d|six.figure|commission|unlimited/i.test(copy));
  assert.ok(!/—/.test(html));
});
ok('it says it is building a team, and carries the contractor disclosure', () => {
  assert.ok(/I am building a team at Aligned Wealth/.test(copy));
  assert.ok(/separate company/.test(copy) && /independent contractors/.test(copy));
  assert.ok(/no salary and no guaranteed income/.test(copy) && /not an offer of employment/.test(copy));
});
ok('no text-message opt-in, and none asserted', () => {
  assert.ok(!/text messages|smsConsent/i.test(html));
  assert.ok(/consent: false/.test(read('public/js/agent-training-signup.js')));
});

console.log('agent training: the tags');
const src = read('functions/index.js');
const start = src.indexOf("const trainingRecruit = formType === 'agent-training'");
const block = src.slice(start, src.indexOf('\n  }\n', start) + 4);
const tagsFor = (formType, fields) => new Function('formType', 'fields', 'careerTags', 'ALIGNED_WEALTH_RECRUIT_TAG',
  `const tags = []; ${block} return tags;`)(formType, fields, careers.careerTags, careers.ALIGNED_WEALTH_RECRUIT_TAG);
ok('a plain seat is not a recruit, and other forms cannot borrow the rule', () => {
  assert.ok(start > 0 && /'agent-training': \{ source: 'Agent Training', tags: \['Agent Training'\] \}/.test(src));
  assert.deepStrictEqual(tagsFor('agent-training', { seat: 'room', licensed: 'no' }), []);
  assert.deepStrictEqual(tagsFor('newsletter', { seat: 'conversation' }), []);
});
ok('asking to talk is a recruit; a licensed agent is not sent the how-to-get-licensed emails', () => {
  const base = ['Recruiting', 'Recruit: Life Insurance'];
  assert.deepStrictEqual(tagsFor('agent-training', { seat: 'conversation', licensed: 'yes' }), base);
  assert.deepStrictEqual(tagsFor('agent-training', { seat: 'conversation', licensed: 'studying' }), [...base, 'Aligned Wealth: Recruit']);
});

console.log(`\n${passed} passed`);
