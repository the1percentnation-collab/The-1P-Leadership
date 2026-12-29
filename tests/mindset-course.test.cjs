// Mindset Foundations, the first core self-paced course. The checks are in
// core-course-check.cjs and are shared by every core course.
// Run: node tests/mindset-course.test.cjs
const { checkCoreCourse } = require('./core-course-check.cjs');

checkCoreCourse({
  name: 'mindset foundations — the first core course',
  seed: 'scripts/seed-mindset.js',
  contentDir: 'scripts/mindset-content',
  workflow: '.github/workflows/seed-mindset.yml',
  rewirements: ['The decision replay', 'Write your own definition', 'The 24-hour reset rule',
    'The evidence journal', 'Your minimum daily rep'],
  entryEnd: "slug: 'business-alignment'",
  note: 'It is not therapy and it is not medical advice'
});
