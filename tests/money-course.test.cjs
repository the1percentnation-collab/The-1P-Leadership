// Aligned Money, the free financial education course: the lesson files, the
// wording rules they are held to, and the catalog entry.
//
// The course supports Aligned Wealth, so it follows the same rules as the
// financial services page: education only, the approved title only, and no
// invitation to invest, because investment planning is not offered yet.
// Run: node tests/money-course.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { SLUG, loadLessons } = require(path.join(root, 'scripts/seed-money.js'));
const { DISCLAIMER } = require(path.join(root, 'scripts/money-content/shared.js'));
const lessons = loadLessons();
const dir = path.join(root, 'scripts/money-content');
const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const everything = (l) => [l.title, l.subtitle, strip(l.html), l.workbook.reflection, l.workbook.action,
  ...l.workbook.prompts, ...l.summary].join(' ');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('aligned money — the free financial education course');

ok('six lessons, numbered in order, each with a lesson, a workbook and takeaways', () => {
  assert.deepStrictEqual(lessons.map((l) => l.id), [1, 2, 3, 4, 5, 6]);
  for (const l of lessons) {
    assert.ok(l.title && l.subtitle && l.pillar && l.duration, `lesson ${l.id} is missing a heading field`);
    assert.strictEqual(l.published, true, `lesson ${l.id} is a draft`);
    const words = strip(l.html).split(' ').filter(Boolean).length;
    assert.ok(words >= 700 && words <= 1600, `lesson ${l.id} is ${words} words`);
    assert.ok(l.workbook.reflection && l.workbook.action, `lesson ${l.id} has no reflection or action`);
    assert.ok(l.workbook.prompts.length >= 5, `lesson ${l.id} has too few workbook prompts`);
    assert.ok(l.summary.length >= 5, `lesson ${l.id} has too few takeaways`);
  }
});

ok('every lesson ends with the education disclaimer', () => {
  assert.match(DISCLAIMER, /not tax, legal, investment or insurance advice/);
  assert.match(DISCLAIMER, /Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation/);
  assert.match(DISCLAIMER, /No investment products or services are offered through this course/);
  for (const l of lessons) assert.ok(l.html.trim().endsWith(DISCLAIMER.trim()), `lesson ${l.id} does not end with the disclaimer`);
});

ok('no lesson uses a restricted title, promises a return, or names another company', () => {
  const banned = [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i, /guaranteed\s+returns?/i,
    /risk[- ]free/i, /wealthwave/i, /how\s*money\s*works/i, /world financial/i, /transamerica/i];
  for (const l of lessons) {
    const text = everything(l);
    for (const re of banned) assert.ok(!re.test(text), `lesson ${l.id} matches ${re}`);
  }
});

ok('no lesson invites anyone to invest with us: the only invitation is a conversation about protection', () => {
  for (const l of lessons) {
    const links = [...l.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    for (const href of links) {
      assert.ok(['/assessments/financial-readiness', '/financial-services#insurance'].includes(href), `lesson ${l.id} links ${href}`);
    }
    assert.ok(!/invest with (us|me)|open an account with/i.test(everything(l)), `lesson ${l.id} solicits investments`);
  }
  assert.ok(fs.readFileSync(path.join(root, 'public/financial-services.html'), 'utf8').includes('id="insurance"'));
  assert.ok(fs.existsSync(path.join(root, 'public/js/assessments/financial-readiness.js')));
});

ok('no lesson uses an em or en dash (brand voice)', () => {
  for (const f of fs.readdirSync(dir)) {
    assert.ok(!/[–—]/.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} contains an em or en dash`);
  }
});

ok('the catalog lists the course as free, with one curriculum line per lesson', () => {
  const reg = fs.readFileSync(path.join(root, 'public/js/courses-registry.js'), 'utf8');
  const start = reg.indexOf(`slug: '${SLUG}'`);
  assert.ok(start > 0, 'aligned-money is not in the registry');
  const entry = reg.slice(start, reg.indexOf("slug: 'mindset-foundations'"));
  assert.match(entry, /price: 0,/);
  assert.match(entry, /contentSource: 'firestore'/);
  assert.match(entry, /certificate: false/);
  for (const l of lessons) assert.ok(entry.includes(`Lesson ${l.id}: ${l.title}.`), `curriculum is missing lesson ${l.id}`);
  [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i].forEach((re) => assert.ok(!re.test(entry)));
});

ok('the seed creates the course free and coming-soon, and never reprices or relaunches it', () => {
  const seed = fs.readFileSync(path.join(root, 'scripts/seed-money.js'), 'utf8');
  assert.match(seed, /if \(blank\(live\.status\)\) course\.status = 'coming-soon';/);
  assert.match(seed, /if \(typeof live\.price !== 'number'\) course\.price = 0;/);
  const wf = fs.readFileSync(path.join(root, '.github/workflows/seed-money.yml'), 'utf8');
  assert.match(wf, /scripts\/money-content\/\*\*/);
  assert.match(wf, /node seed-money\.js/);
});

console.log(`\n${passed} checks passed.`);
