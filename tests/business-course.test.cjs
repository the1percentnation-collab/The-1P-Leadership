// Business Alignment, the third core self-paced course: six modules, so eight
// lessons and a twelve-statement audit. The shared checks are in
// core-course-check.cjs; the ones below are its own.
// Run: node tests/business-course.test.cjs
const assert = require('node:assert');
const { checkCoreCourse } = require('./core-course-check.cjs');

checkCoreCourse({
  name: 'business alignment — the third core course',
  seed: 'scripts/seed-business.js',
  contentDir: 'scripts/business-content',
  workflow: '.github/workflows/seed-business.yml',
  rewirements: ['Name the one misalignment costing you most', 'Rewrite one piece of your messaging',
    'The offer alignment scorecard', 'Set one boundary this week', 'Your three aligned metrics',
    'Book your weekly alignment review'],
  entryEnd: "slug: 'faith-leadership'",
  note: 'It is not legal, tax, accounting or financial advice',
  labels: { baseline: 'Audit', retake: 'Re-run' },
  // The one invitation in the course: the free Alignment Audit for teams.
  pages: { '/corporate#audit': 'corporate.html' },
  extra(ok, lessons, { strip, everything }) {
    ok('the money lesson says it is not tax, accounting or financial advice', () => {
      assert.match(strip(lessons[5].html), /general business education and not tax, accounting or financial advice/);
    });

    ok('the course baseline is always "the Business Alignment Audit", never the name of the free session for teams', () => {
      // "Alignment Audit" on its own is the free 45-minute session
      // (/corporate#audit). It may be named once, in the last lesson, as that.
      for (const l of lessons) {
        const bare = everything(l).match(/(?<!Business )Alignment Audit/g) || [];
        assert.strictEqual(bare.length, l.id === 7 ? 1 : 0, `module ${l.id} names the free Alignment Audit ${bare.length} time(s)`);
      }
      const last = lessons[7].html;
      assert.strictEqual((last.match(/href="\/corporate#audit"/g) || []).length, 1);
      assert.match(strip(last), /free 45-minute Alignment Audit for teams/);
    });

    ok('the last lesson maps every audit pair after the first to a realignment', () => {
      const text = strip(lessons[7].html);
      for (const pair of ['Positioning', 'Offers', 'Boundaries', 'Metrics', 'Rhythm']) {
        assert.ok(text.includes(pair), `the realignment table is missing ${pair}`);
      }
    });
  }
});
