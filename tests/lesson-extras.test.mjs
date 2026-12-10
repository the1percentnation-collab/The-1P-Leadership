// Quiz and tracker lessons: reading what the owner types, marking a quiz,
// keeping tracker ticks, and never letting typed text through as markup.
//
// Run: node tests/lesson-extras.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { loadPure } from './_load-pure.mjs';

const core = await loadPure('lesson-extras-core.js');
const {
  parseQuiz, quizToText, cleanQuiz, gradeQuiz, encodeQuizAttempt, decodeQuizAttempt, quizPassed,
  cleanTracker, decodeTicks, toggleTick, trackerProgress, cleanPassPct, cleanDays
} = core;

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const TEXT = `What does A stand for?
* Awareness
- Action
- Alignment
> Awareness comes first.

2) Which is a limiting belief?
- I have not learned that yet
* I am not a numbers person`;

console.log('reading a quiz');
const parsed = parseQuiz(TEXT);
ok('two questions, no problems', () => {
  assert.equal(parsed.problems.length, 0, parsed.problems.join(' '));
  assert.equal(parsed.questions.length, 2);
});
ok('the starred line is the answer and the > line the explanation', () => {
  assert.equal(parsed.questions[0].answer, 0);
  assert.equal(parsed.questions[0].explain, 'Awareness comes first.');
  assert.equal(parsed.questions[1].answer, 1);
  assert.equal(parsed.questions[1].explain, null);
});
ok('a leading number on the question is dropped', () => {
  assert.equal(parsed.questions[1].q, 'Which is a limiting belief?');
});
ok('a question with no correct answer is reported, not saved', () => {
  const r = parseQuiz('Q?\n- a\n- b');
  assert.equal(r.questions.length, 0);
  assert(/no correct answer/.test(r.problems[0]));
});
ok('two correct answers are reported', () => {
  assert(/Mark only one/.test(parseQuiz('Q?\n* a\n* b').problems[0]));
});
ok('one answer is not a question', () => {
  assert(/at least two answers/.test(parseQuiz('Q?\n* a').problems[0]));
});
ok('text round-trips through the stored form', () => {
  const quiz = { questions: parsed.questions, passPct: 80 };
  assert.deepEqual(parseQuiz(quizToText(quiz)).questions, parsed.questions);
});
ok('nothing typed is no quiz', () => {
  assert.equal(parseQuiz('  \n ').questions.length, 0);
  assert.equal(cleanQuiz({ questions: [] }), null);
  assert.equal(cleanQuiz(null), null);
});
ok('a stored question with a bad answer index is dropped', () => {
  assert.equal(cleanQuiz({ questions: [{ q: 'Q', options: ['a', 'b'], answer: 5 }] }), null);
});
ok('pass mark is kept between 1 and 100, 70 by default', () => {
  assert.equal(cleanPassPct('abc'), 70);
  assert.equal(cleanPassPct(0), 1);
  assert.equal(cleanPassPct(250), 100);
});

console.log('marking a quiz');
const quiz = { questions: parsed.questions, passPct: 100 };
ok('all right passes at 100%', () => {
  const g = gradeQuiz(quiz, [0, 1]);
  assert.equal(g.correct, 2);
  assert.equal(g.passed, true);
});
ok('one wrong of two is 50% and fails a 100% pass mark', () => {
  const g = gradeQuiz(quiz, [0, 0]);
  assert.equal(g.pct, 50);
  assert.equal(g.passed, false);
});
ok('the same score passes a 50% pass mark', () => {
  assert.equal(gradeQuiz({ ...quiz, passPct: 50 }, [0, 0]).passed, true);
});
ok('an unanswered question is not complete', () => {
  const g = gradeQuiz(quiz, [0]);
  assert.equal(g.complete, false);
  assert.equal(g.answered, 1);
});
ok('a saved attempt is re-marked, never trusted', () => {
  assert.equal(quizPassed(quiz, encodeQuizAttempt(quiz, [0, 1])), true);
  assert.equal(quizPassed(quiz, JSON.stringify({ c: [0, 0], pct: 100, passed: true })), false);
  assert.equal(quizPassed(quiz, ''), false);
  assert.equal(quizPassed(quiz, 'not json'), false);
});
ok('a saved attempt reads back', () => {
  assert.deepEqual(decodeQuizAttempt(encodeQuizAttempt(quiz, [0, 0])).choices, [0, 0]);
});

console.log('tracker');
const tracker = { title: 'Week one', days: 3, items: ['Read', 'Train'] };
ok('a tracker with no habits is no tracker', () => {
  assert.equal(cleanTracker({ items: ['  '] }), null);
  assert.equal(cleanTracker(null), null);
});
ok('days default to 7 and stop at 31', () => {
  assert.equal(cleanDays(''), 7);
  assert.equal(cleanDays(90), 31);
});
ok('ticking and unticking a cell', () => {
  let raw = toggleTick('', tracker, 0, 0);
  assert.equal(raw, '0:0');
  raw = toggleTick(raw, tracker, 1, 2);
  assert.equal(raw, '0:0,1:2');
  assert.equal(toggleTick(raw, tracker, 0, 0), '1:2');
});
ok('ticks outside the grid are ignored', () => {
  assert.equal(decodeTicks('0:0,9:9,0:3,junk', tracker).size, 1);
});
ok('progress counts cells, rows and full days', () => {
  const p = trackerProgress('0:0,1:0,0:1', tracker);
  assert.equal(p.done, 3);
  assert.equal(p.total, 6);
  assert.equal(p.pct, 50);
  assert.deepEqual(p.perItem, [2, 1]);
  assert.equal(p.fullDays, 1);
});

console.log('the tabs');
const ui = await loadPure('lesson-extras.js');
const evil = '<img src=x onerror=alert(1)>';
ok('quiz text typed by the owner is escaped', () => {
  const html = ui.quizTabHtml({ id: 1, quiz: { questions: [{ q: evil, options: [evil, 'b'], answer: 0, explain: evil }] } }, '', false);
  assert(!html.includes('<img'), 'markup reached the page');
  assert(html.includes('&lt;img'));
});
ok('tracker text typed by the owner is escaped', () => {
  const html = ui.trackerTabHtml({ id: 1, tracker: { title: evil, intro: evil, items: [evil] } }, '');
  assert(!html.includes('<img'));
});
ok('the right answer is not marked until the quiz is checked', () => {
  const m = { id: 1, quiz };
  assert(!/is-right/.test(ui.quizTabHtml(m, '', false)));
  assert(/is-right/.test(ui.quizTabHtml(m, encodeQuizAttempt(quiz, [0, 0]), true)));
});
ok('a failed attempt says what is needed, a pass says so', () => {
  const m = { id: 1, quiz };
  assert(/You need 100% to pass/.test(ui.quizTabHtml(m, encodeQuizAttempt(quiz, [0, 0]), true)));
  assert(/You passed/.test(ui.quizTabHtml(m, encodeQuizAttempt(quiz, [0, 1]), true)));
});
ok('lessons without one get no tab content', () => {
  assert.equal(ui.hasQuiz({}), false);
  assert.equal(ui.hasTracker({ tracker: { items: [] } }), false);
  assert.equal(ui.hasTracker({ tracker }), true);
});

console.log('wiring');
const renderer = fs.readFileSync(new URL('../public/js/course-renderer.js', import.meta.url), 'utf8');
const builder = fs.readFileSync(new URL('../public/js/course-builder.js', import.meta.url), 'utf8');
const player = fs.readFileSync(new URL('../public/js/course-player.js', import.meta.url), 'utf8');
ok('the player adds the tabs only when a lesson has one', () => {
  assert(/if \(modules\.some\(hasQuiz\)\)/.test(renderer));
  assert(/if \(modules\.some\(hasTracker\)\)/.test(renderer));
});
ok('a required quiz holds the lesson open, and preview is never held', () => {
  assert(/canComplete: \(id\) => \{\s*if \(includeDrafts\) return null;/.test(renderer));
  assert(/progress\.canComplete \? progress\.canComplete\(mod\.id\) : null/.test(player));
});
ok('the builder saves both and refuses a quiz with a mistake', () => {
  assert(/quiz,\s*tracker,\s*published:/.test(builder));
  assert(/if \(problems\.length\) throw new Error\(`Quiz: \$\{problems\[0\]\}`\)/.test(builder));
});

console.log(`\n${passed} checks passed.`);
