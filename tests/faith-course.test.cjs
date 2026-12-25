// Faith & Leadership, the fourth core self-paced course: four modules, so
// six lessons and an eight-statement baseline. The shared checks are in
// core-course-check.cjs; the ones below are its own.
// Run: node tests/faith-course.test.cjs
const assert = require('node:assert');
const { checkCoreCourse } = require('./core-course-check.cjs');

// Every passage a lesson cites, by module. The lessons paraphrase and name
// the book and chapter. The list is here so that a citation cannot be added
// or dropped without someone deciding to: check a new one against the passage
// before adding it.
const CITED = {
  0: [],
  1: ['Matthew 3', 'Matthew 4', 'Luke 10'],
  2: ['1 Samuel 13', '1 Samuel 15', 'Daniel 1', 'Daniel 3', 'Matthew 25'],
  3: ['Mark 10', 'John 13', 'Exodus 18', 'Matthew 6'],
  4: ['1 Kings 18', '1 Kings 19', 'Mark 2', 'Luke 5', 'Galatians 6'],
  5: ['Luke 16', 'John 15']
};
const BOOKS = '(?:[123] )?(?:Genesis|Exodus|Samuel|Kings|Psalms?|Proverbs|Isaiah|Daniel|Matthew|Mark|Luke|John|Acts|Romans|Corinthians|Galatians|Ephesians|Philippians|Colossians|Hebrews|James|Peter)';
const REFERENCE = new RegExp(`${BOOKS} \\d+(?::\\d+)?`, 'g');

checkCoreCourse({
  name: 'faith & leadership — the fourth core course',
  seed: 'scripts/seed-faith.js',
  contentDir: 'scripts/faith-content',
  workflow: '.github/workflows/seed-faith.yml',
  rewirements: ['The identity inventory', 'Name your non-negotiables', 'One act of unseen service this week',
    'Your endurance practice'],
  entryEnd: "slug: 'performance-discipline'",
  note: 'It is not pastoral care, counseling or medical advice',
  // The one invitation in the course: the free Alignment Audit for teams.
  pages: { '/corporate#audit': 'corporate.html' },
  extra(ok, lessons, { strip, everything }) {
    ok('the course says it is written from a Christian perspective and that Scripture is paraphrased and cited', () => {
      const text = strip(lessons[0].html);
      assert.match(text, /written from a Christian perspective/);
      assert.match(text, /Scripture is paraphrased here and cited by book and chapter/);
      assert.match(text, /You do not need to work in a church/);
    });

    ok('every Scripture reference is on the course list, and cited by chapter only', () => {
      for (const l of lessons) {
        const found = [...new Set(everything(l).match(REFERENCE) || [])];
        for (const ref of found) {
          assert.ok(!ref.includes(':'), `module ${l.id} cites a verse (${ref}); the lessons cite chapters`);
          assert.ok(CITED[l.id].includes(ref), `module ${l.id} cites ${ref}, which is not on its list`);
        }
        for (const ref of CITED[l.id]) assert.ok(found.includes(ref), `module ${l.id} no longer cites ${ref}`);
      }
    });

    ok('the baseline is never called a measure of faith, and both lessons that score it say so', () => {
      assert.match(strip(lessons[0].html), /This is not a measure of your faith/);
      assert.match(strip(lessons[5].html), /they do not measure your faith or your standing with God/);
    });

    ok('the endurance lesson tells a reader in despair to get help today and names the 988 line', () => {
      const text = strip(lessons[4].html);
      assert.match(text, /Talk to your doctor, a licensed counselor or a pastor you trust, and do it today/);
      assert.match(text, /call or text 988/);
      assert.match(text, /Seeking help is not a lack of faith/);
    });

    ok('the last lesson points to the free Alignment Audit for teams exactly once', () => {
      assert.strictEqual((lessons[5].html.match(/href="\/corporate#audit"/g) || []).length, 1);
      for (const l of lessons.slice(0, 5)) assert.ok(!l.html.includes('/corporate'), `module ${l.id} links the corporate page`);
    });
  }
});
