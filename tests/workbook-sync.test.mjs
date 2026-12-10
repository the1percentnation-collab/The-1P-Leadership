// Workbook answers kept on the account as well as in the browser: which copy
// wins when the two disagree, and that the pages use it.
//
// Run: node tests/workbook-sync.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { mergeAnswers, hasNewerThan, stampAnswer, LIMITS } from '../public/js/workbook-sync-core.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('workbook sync — one copy out of two');

ok('a phone\'s answers appear on a laptop that has none', () => {
  const m = mergeAnswers({ answers: {}, at: {} }, { answers: { m1_0: 'from my phone' }, at: { m1_0: 100 } });
  assert.deepStrictEqual(m, { answers: { m1_0: 'from my phone' }, at: { m1_0: 100 } });
});

ok('with no account copy yet, this browser\'s answers are kept and need uploading', () => {
  const local = { answers: { m1_0: 'typed here' }, at: {} };
  const m = mergeAnswers(local, null);
  assert.strictEqual(m.answers.m1_0, 'typed here');
  assert.strictEqual(hasNewerThan(m, null), true);
});

ok('the most recently typed answer wins, whichever side it is on', () => {
  const a = mergeAnswers({ answers: { k: 'older here' }, at: { k: 10 } }, { answers: { k: 'newer on account' }, at: { k: 20 } });
  assert.strictEqual(a.answers.k, 'newer on account');
  const b = mergeAnswers({ answers: { k: 'newer here' }, at: { k: 30 } }, { answers: { k: 'older on account' }, at: { k: 20 } });
  assert.strictEqual(b.answers.k, 'newer here');
});

ok('clearing an answer on purpose is respected when it is the newer edit', () => {
  const m = mergeAnswers({ answers: { k: '' }, at: { k: 50 } }, { answers: { k: 'old text' }, at: { k: 20 } });
  assert.strictEqual(m.answers.k, '');
});

ok('answers from before times were recorded: text beats an empty box', () => {
  const m = mergeAnswers({ answers: { k: 'written long ago' }, at: {} }, { answers: { k: '' }, at: {} });
  assert.strictEqual(m.answers.k, 'written long ago');
});

ok('two untimed answers with text settle on the account\'s, so devices agree', () => {
  const m = mergeAnswers({ answers: { k: 'laptop' }, at: {} }, { answers: { k: 'phone' }, at: {} });
  assert.strictEqual(m.answers.k, 'phone');
});

ok('answers to different questions from both sides are all kept', () => {
  const m = mergeAnswers({ answers: { a: '1' }, at: { a: 5 } }, { answers: { b: '2' }, at: { b: 6 } });
  assert.deepStrictEqual(Object.keys(m.answers).sort(), ['a', 'b']);
});

ok('nothing is uploaded when the account already has everything', () => {
  const remote = { answers: { a: '1', b: '2' }, at: { a: 5, b: 6 } };
  assert.strictEqual(hasNewerThan(mergeAnswers({ answers: { a: '1' }, at: { a: 5 } }, remote), remote), false);
});

ok('typing stamps the answer with the time', () => {
  const c = stampAnswer({ answers: {}, at: {} }, 'k', 'hello', 1234);
  assert.deepStrictEqual(c, { answers: { k: 'hello' }, at: { k: 1234 } });
});

ok('junk is dropped and sizes are capped', () => {
  const m = mergeAnswers({ answers: { n: 5, big: 'x'.repeat(LIMITS.MAX_CHARS + 50) }, at: { big: 'soon' } }, 'not a copy');
  assert.strictEqual('n' in m.answers, false);
  assert.strictEqual(m.answers.big.length, LIMITS.MAX_CHARS);
  assert.strictEqual(m.at.big, 0);
});

// ── The pages use it ───────────────────────────────────────────────
ok('I Can\'t syncs answers on open and saves them as they are typed', () => {
  const s = rd('public/js/icant-course.js');
  assert(/await Promise\.all\(\[syncRemoteProgress\(\), syncRemoteAnswers\(\)\]\)/.test(s));
  assert(/stampAnswer\(\{ answers: state\.answers, at: state\.answersAt \}, ta\.dataset\.key, ta\.value\)/.test(s));
  assert(/answerSaver\(\)\.queue\(\)/.test(s));
  assert(/answersAt: state\.answersAt/.test(s), 'times must be kept in the browser too');
});

ok('builder-authored courses sync their workbook the same way', () => {
  const s = rd('public/js/course-renderer.js');
  assert(/syncWorkbook\(course\.slug\)/.test(s));
  assert(/wbSaver\(slug\)\.queue\(\)/.test(s));
});

ok('the roadmap and certificate count I Can\'t progress from the account too', () => {
  const s = rd('public/js/course-progress.js');
  const block = s.slice(s.indexOf("course.slug === 'icant'"));
  assert(/completed = icantCompleted\(\);\s*\(await firestoreCompleted\('icant'\)\)\.forEach\(\(id\) => completed\.add\(id\)\)/.test(block));
});

ok('the pages no longer tell members their answers stay on one device', () => {
  assert(!/saved on this device/.test(rd('public/js/icant-course.js')));
  assert(!/saved locally/.test(rd('public/js/course-renderer.js')));
  assert(!/pick one device for the exercises/.test(rd('public/bundle.html')));
});

ok('a different account signing in clears the cached answers and their times', () => {
  const s = rd('public/js/auth.js');
  assert(/'1p_wb_'/.test(s), "the '1p_wb_' prefix covers both the answers and the 1p_wb_at_ times");
  assert(/'icant-course-v1'/.test(s));
});

console.log(`\n${passed} checks passed.`);
