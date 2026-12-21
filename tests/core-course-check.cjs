// The checks every core self-paced course is held to (Mindset Foundations,
// Performance & Discipline, and the two still to be written). Each course's
// own test file names its seed script, its rewirements and where its catalog
// entry ends, then calls this.
//
// The sales copy for these courses promises a baseline taken at the start and
// retaken at the end, a rewirement after every module, and a 4-week tracked
// challenge. These checks hold the lessons to that.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const everything = (l) => [l.title, l.subtitle, strip(l.html), l.workbook.reflection, l.workbook.action,
  ...l.workbook.prompts, ...l.summary].join(' ');

/**
 * name         shown at the top of the run
 * seed         the course's seed script, relative to the repo root
 * contentDir   its lesson folder, relative to the repo root
 * workflow     its seed workflow, relative to the repo root
 * rewirements  the five rewirement names, in module order
 * entryEnd     the text in courses-registry.js that follows this course's entry
 * note         a sentence the Start Here lesson must carry (what the course is not)
 * extra        optional further checks: (ok, lessons, helpers) => void
 */
function checkCoreCourse({ name, seed, contentDir, workflow, rewirements, entryEnd, note, extra }) {
  const { SLUG, TITLE, PRICE, loadLessons } = require(path.join(root, seed));
  const lessons = loadLessons();
  const dir = path.join(root, contentDir);

  let passed = 0;
  function ok(label, run) {
    try { run(); passed++; console.log('  ✓ ' + label); }
    catch (e) { console.error('  ✗ ' + label + '\n    ' + (e && e.message)); process.exitCode = 1; }
  }

  console.log(name);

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
    assert.strictEqual(new Set(baseline).size, 10, 'a baseline statement is repeated');
    baseline.forEach((s, i) => {
      assert.ok(lessons[0].workbook.prompts.includes(`Baseline ${i + 1} of 10. Rate 1 to 5: ${s}`), `Start Here is missing statement ${i + 1}`);
      assert.ok(lessons[6].workbook.prompts.includes(`Retake ${i + 1} of 10, after the 28 days. Rate 1 to 5: ${s}`), `the retake is missing statement ${i + 1}`);
    });
  });

  ok('each of the five modules ends with its rewirement and a next step', () => {
    assert.strictEqual(rewirements.length, 5);
    rewirements.forEach((r, i) => {
      const l = lessons[i + 1];
      assert.ok(l.html.includes(`<h2>Rewirement: ${r}</h2>`), `module ${l.id} has no "${r}" rewirement`);
    });
    for (const l of lessons) assert.ok(l.html.includes('<h2>Your next one percent</h2>'), `module ${l.id} has no next step`);
  });

  ok('the 1% Challenge carries a 28-day tracker the player can run', () => {
    // Limits are TRACKER_MAX_ITEMS and TRACKER_MAX_DAYS in lesson-extras-core.js.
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
    assert.ok(strip(lessons[0].html).includes(note), 'Start Here does not say what the course is not');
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

  ok('the catalog entry matches the lessons: title, price, source, and one line per module and rewirement', () => {
    const reg = fs.readFileSync(path.join(root, 'public/js/courses-registry.js'), 'utf8');
    const start = reg.indexOf(`slug: '${SLUG}'`);
    assert.ok(start > 0, `${SLUG} is not in the registry`);
    const end = reg.indexOf(entryEnd, start);
    assert.ok(end > start, 'could not find the end of the catalog entry');
    const entry = reg.slice(start, end);
    assert.ok(entry.includes(`title: '${TITLE}'`), 'the seed and the catalog disagree on the title');
    assert.match(entry, new RegExp(`price: ${PRICE},`));
    assert.match(entry, /contentSource: 'firestore'/);
    for (const l of lessons.slice(1, 6)) assert.ok(entry.includes(`Module ${l.id}: ${l.title}.`), `curriculum is missing module ${l.id}`);
    for (const r of rewirements) assert.ok(entry.includes(`Rewirement: ${r}`), `curriculum is missing ${r}`);
    assert.ok(!/[–—→]/.test(entry), 'the catalog entry has a dash or arrow in it');
  });

  ok('the seed creates the course coming-soon, never reprices or relaunches it, and keeps a published lesson published', () => {
    const own = fs.readFileSync(path.join(root, seed), 'utf8');
    assert.match(own, /core\.seedCourse\(\{ slug: SLUG, title: TITLE, price: PRICE, contentDir: CONTENT_DIR \}\)/);
    const core = fs.readFileSync(path.join(root, 'scripts/lib/seed-core-course.js'), 'utf8');
    assert.match(core, /if \(blank\(live\.status\)\) course\.status = 'coming-soon';/);
    assert.match(core, /if \(typeof live\.price !== 'number'\) course\.price = price;/);
    assert.match(core, /\.\.\.\(keepPublished \? \{\} : \{ published: !!published \}\)/);
    assert.match(core, /const \{ id, published, baseline, \.\.\.rest \} = l;/);
    const wf = fs.readFileSync(path.join(root, workflow), 'utf8');
    assert.ok(wf.includes(`'${contentDir}/**'`), 'the workflow does not watch the lesson folder');
    assert.ok(wf.includes(`'${seed}'`), 'the workflow does not watch the seed script');
    assert.ok(wf.includes("'scripts/lib/seed-core-course.js'"), 'the workflow does not watch the shared seed');
    assert.ok(wf.includes(`node ${path.basename(seed)}`), 'the workflow does not run the seed');
  });

  if (extra) extra(ok, lessons, { strip, everything, root });

  console.log(`\n${passed} checks passed.`);
}

module.exports = { checkCoreCourse };
