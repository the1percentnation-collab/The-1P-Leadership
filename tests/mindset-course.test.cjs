// Mindset Foundations, the first core self-paced course: the lesson files,
// the promises the sales page makes about them, and the seed.
//
// The sales copy promises a baseline taken at the start and retaken at the
// end, a rewirement after every module, and a 4-week tracked challenge. These
// checks hold the lessons to that.
// Run: node tests/mindset-course.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { SLUG, PRICE, loadLessons } = require(path.join(root, 'scripts/seed-mindset.js'));
const lessons = loadLessons();
const dir = path.join(root, 'scripts/mindset-content');
const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const everything = (l) => [l.title, l.subtitle, strip(l.html), l.workbook.reflection, l.workbook.action,
  ...l.workbook.prompts, ...l.summary].join(' ');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('mindset foundations — the first core course');

ok('seven lessons, numbered 0 to 6, each with a lesson, a workbook and takeaways', () => {
  assert.deepStrictEqual(lessons.map((l) => l.id), [0, 1, 2, 3, 4, 5, 6]);
  for (const l of lessons) {
    assert.ok(l.title && l.subtitle && l.pillar && l.duration, `module ${l.id} is missing a heading field`);
    const words = strip(l.html).split(' ').filter(Boolean).length;
    assert.ok(words >= 700 && words <= 1600, `module ${l.id} is ${words} words`);
    assert.ok(l.workbook.reflection && l.workbook.action, `module ${l.id} has no reflection or action`);
    assert.ok(l.workbook.prompts.length >= 5, `module ${l.id} has too few workbook prompts`);
    assert.ok(l.summary.length >= 5, `module ${l.id} has too few takeaways`);
  }
});

ok('every lesson is long enough for the publish workflow to accept it', () => {
  // scripts/publish-modules.js refuses lessons under 5,000 characters.
  for (const l of lessons) assert.ok(l.html.trim().length >= 5000, `module ${l.id} is ${l.html.trim().length} characters`);
});

ok('every lesson is seeded as a draft, so seeding shows nothing on the site', () => {
  for (const l of lessons) assert.strictEqual(l.published, false, `module ${l.id} is not a draft`);
});

ok('the baseline is ten statements, taken in Start Here and retaken word for word at the end', () => {
  const baseline = lessons[0].baseline;
  assert.strictEqual(baseline.length, 10);
  baseline.forEach((s, i) => {
    assert.ok(lessons[0].workbook.prompts.includes(`Baseline ${i + 1} of 10. Rate 1 to 5: ${s}`), `Start Here is missing statement ${i + 1}`);
    assert.ok(lessons[6].workbook.prompts.includes(`Retake ${i + 1} of 10, after the 28 days. Rate 1 to 5: ${s}`), `the retake is missing statement ${i + 1}`);
  });
});

ok('each of the five modules ends with its rewirement and a next step', () => {
  const rewirements = ['The decision replay', 'Write your own definition', 'The 24-hour reset rule',
    'The evidence journal', 'Your minimum daily rep'];
  rewirements.forEach((name, i) => {
    const l = lessons[i + 1];
    assert.ok(l.html.includes(`<h2>Rewirement: ${name}</h2>`), `module ${l.id} has no "${name}" rewirement`);
  });
  for (const l of lessons) assert.ok(l.html.includes('<h2>Your next one percent</h2>'), `module ${l.id} has no next step`);
});

ok('the 1% Challenge carries a 28-day tracker the player can run', () => {
  const t = lessons[6].tracker;
  assert.strictEqual(t.days, 28);
  assert.ok(t.days <= 31 && t.items.length >= 1 && t.items.length <= 12);
  for (const item of t.items) assert.ok(item.length <= 120);
  assert.ok(t.title.length <= 120 && t.intro.length <= 400);
  for (const l of lessons.slice(0, 6)) assert.strictEqual(l.tracker, undefined);
});

ok('no lesson promises a result, claims to treat anything, or spells out A.L.I.G.N.', () => {
  const banned = [/guarantee/i, /\bcure/i, /\bdiagnos/i, /overnight/i, /hustle/i, /A\.L\.I\.G\.N/i, /homestead/i];
  for (const l of lessons) {
    const text = everything(l);
    for (const re of banned) assert.ok(!re.test(text), `module ${l.id} matches ${re}`);
  }
  assert.match(strip(lessons[0].html), /It is not therapy and it is not medical advice/);
});

ok('every link in a lesson goes somewhere that exists', () => {
  for (const l of lessons) {
    const links = [...l.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    for (const href of links) {
      const m = /^\/assessments\/([a-z-]+)$/.exec(href);
      assert.ok(m, `module ${l.id} links ${href}`);
      assert.ok(fs.existsSync(path.join(root, 'public/js/assessments', m[1] + '.js')), `${href} does not exist`);
    }
  }
});

ok('no lesson uses an em or en dash (brand voice)', () => {
  for (const f of fs.readdirSync(dir)) {
    assert.ok(!/[–—]/.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} contains an em or en dash`);
  }
});

ok('the catalog entry matches the lessons: price, source, and one line per module and rewirement', () => {
  const reg = fs.readFileSync(path.join(root, 'public/js/courses-registry.js'), 'utf8');
  const start = reg.indexOf(`slug: '${SLUG}'`);
  assert.ok(start > 0, 'mindset-foundations is not in the registry');
  const entry = reg.slice(start, reg.indexOf("slug: 'business-alignment'"));
  assert.match(entry, new RegExp(`price: ${PRICE},`));
  assert.match(entry, /contentSource: 'firestore'/);
  for (const l of lessons.slice(1, 6)) assert.ok(entry.includes(`Module ${l.id}: ${l.title}.`), `curriculum is missing module ${l.id}`);
  for (const name of ['The decision replay', 'Write your own definition', 'The 24-hour reset rule', 'The evidence journal', 'Your minimum daily rep']) {
    assert.ok(entry.includes(`Rewirement: ${name}`), `curriculum is missing ${name}`);
  }
  assert.ok(!/[–—→]/.test(entry.slice(entry.indexOf('curriculum:'))), 'the curriculum has a dash or arrow in it');
});

ok('the seed creates the course coming-soon, never reprices or relaunches it, and keeps a published lesson published', () => {
  const seed = fs.readFileSync(path.join(root, 'scripts/seed-mindset.js'), 'utf8');
  assert.match(seed, /if \(blank\(live\.status\)\) course\.status = 'coming-soon';/);
  assert.match(seed, /if \(typeof live\.price !== 'number'\) course\.price = PRICE;/);
  assert.match(seed, /\.\.\.\(keepPublished \? \{\} : \{ published: !!published \}\)/);
  assert.match(seed, /const \{ id, published, baseline, \.\.\.rest \} = l;/);
  const wf = fs.readFileSync(path.join(root, '.github/workflows/seed-mindset.yml'), 'utf8');
  assert.match(wf, /scripts\/mindset-content\/\*\*/);
  assert.match(wf, /node seed-mindset\.js/);
});

console.log(`\n${passed} checks passed.`);
