// Performance & Discipline, the second core self-paced course. The shared
// checks are in core-course-check.cjs; the ones below are its own.
// Run: node tests/performance-course.test.cjs
const assert = require('node:assert');
const { checkCoreCourse } = require('./core-course-check.cjs');

checkCoreCourse({
  name: 'performance & discipline — the second core course',
  seed: 'scripts/seed-performance.js',
  contentDir: 'scripts/performance-content',
  workflow: '.github/workflows/seed-performance.yml',
  rewirements: ['The willpower audit', 'Remove one point of friction tonight', 'Set your daily non-negotiables',
    'The energy ledger', 'Book your weekly review'],
  entryEnd: '// Returns the active course',
  note: 'It is not medical advice',
  extra(ok, lessons, { strip }) {
    ok('the energy lesson, which touches sleep, food and exercise, says it is not medical advice', () => {
      const text = strip(lessons[4].html);
      assert.match(text, /general education and not medical advice/);
      assert.match(text, /a conversation for a doctor/);
    });

    ok('the challenge tracker has one line per non-negotiable, and the lesson caps the list at three', () => {
      assert.strictEqual(lessons[6].tracker.items.length, 3);
      assert.match(strip(lessons[3].html), /Three is the limit/);
      const reviews = lessons[6].workbook.prompts.filter((p) => /^Review, week \d:/.test(p));
      assert.strictEqual(reviews.length, 4, 'the challenge needs one review prompt per week');
    });
  }
});
