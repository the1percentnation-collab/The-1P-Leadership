// The essay series (/reads): the markdown, the generated public pages, and
// the rules the essays are written to. Run: node tests/reads.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const md = require(path.join(root, 'scripts/lib/markdown.js'));
const { loadAll, SERIES_LIST } = require(path.join(root, 'scripts/lib/essays.js'));

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('reads — the essay series');

ok('markdown renders headings, lists, pull quotes, emphasis and the source note', () => {
  const html = md.toHtml('## A head\n\nSome *one* **two**.\n\n> A quote.\n\n1. One\n2. Two\n\n---\n\n**Source note:** X.');
  assert.match(html, /<h2>A head<\/h2>/);
  assert.match(html, /<em>one<\/em> <strong>two<\/strong>/);
  assert.match(html, /<blockquote><p>A quote\.<\/p><\/blockquote>/);
  assert.match(html, /<ol><li>One<\/li><li>Two<\/li><\/ol>/);
  assert.match(html, /<p class="ft-source"><strong>Source note:<\/strong> X\.<\/p>/);
});

ok('markdown escapes HTML and curls quotes', () => {
  assert.strictEqual(md.inline('<b> & "this" it\'s'), '&lt;b&gt; &amp; “this” it’s');
});

ok('a preview ends on whole blocks, never on a heading or the source note', () => {
  const body = 'Para one has five words.\n\n## Heading\n\nPara two.\n\n---\n\n**Source note:** S.';
  const blocks = md.previewBlocks(body, { minWords: 3 });
  assert.deepStrictEqual(blocks.map((b) => b.kind), ['paragraph']);
});

// Both series: The Focus Tax (long form) and Money Notes (short reads).
const all = loadAll();
const essays = all.flatMap((x) => x.essays);

ok('every essay loads, slugs are unique across series, issues unique within one', () => {
  assert.ok(essays.length >= 1);
  assert.strictEqual(new Set(essays.map((e) => e.slug)).size, essays.length);
  for (const { series, essays: list } of all) {
    assert.ok(list.length >= 1, `${series.slug} has no essays`);
    assert.strictEqual(new Set(list.map((e) => e.issue)).size, list.length, `${series.slug} repeats an issue number`);
  }
});

ok('every essay is the length its series promises, and its public preview is a small part of it', () => {
  assert.strictEqual(SERIES_LIST[0].minWords, 1200, 'The Focus Tax is long form');
  for (const { series, essays: list } of all) {
    for (const e of list) {
      assert.ok(e.words >= series.minWords, `${e.slug} is ${e.words} words; ${series.title} needs ${series.minWords}`);
      if (series.maxWords) assert.ok(e.words <= series.maxWords, `${e.slug} is ${e.words} words; ${series.title} is short reads`);
      const previewWords = e.previewHtml.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
      assert.ok(previewWords < e.words * series.previewShare, `${e.slug} previews ${previewWords} of ${e.words} words`);
      assert.ok(!/ft-source/.test(e.previewHtml), `${e.slug} preview includes the source note`);
    }
  }
});

ok('no essay uses an em or en dash (brand voice)', () => {
  for (const { contentDir: dir } of SERIES_LIST) {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      assert.ok(!/[–—]/.test(text), `${f} contains an em or en dash`);
    }
  }
});

ok('no unconverted markdown reaches the page', () => {
  for (const e of essays) assert.ok(!/\*\*|^#{1,3} |\]\(/m.test(e.html), `${e.slug} has raw markdown`);
});

ok('a pointer to the longer form sits before the source note', () => {
  for (const e of essays.filter((x) => x.brief || x.lesson)) {
    assert.ok(e.html.includes('ft-next'), `${e.slug} has no pointer`);
    assert.ok(e.html.indexOf('ft-next') < e.html.indexOf('ft-source'), `${e.slug} pointer is after the source note`);
  }
});

ok('the committed /reads pages match the essays (run scripts/build-reads.js)', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/build-reads.js'), '--check'], { stdio: 'pipe' });
});

ok('the public pages carry the opening only, never the full text', () => {
  for (const e of essays) {
    const page = fs.readFileSync(path.join(root, 'public/reads', `${e.slug}.html`), 'utf8');
    assert.ok(!page.includes('ft-source'), `${e.slug} page includes the source note`);
    const lastFull = e.html.match(/<p>[^<]{40,}<\/p>(?![\s\S]*<p>[^<]{40,}<\/p>)/);
    if (lastFull) assert.ok(!page.includes(lastFull[0]), `${e.slug} page includes the end of the essay`);
  }
});

// ── Money Notes: financial education, held to the financial services wording ──
const money = all.find((x) => x.series.slug === 'money-notes');
const moneyCourse = require(path.join(root, 'scripts/seed-money.js'));

ok('every series can be unlocked: claimRead knows each one by name', () => {
  const fn = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
  const map = fn.match(/const READ_SERIES = \{([^}]*)\}/)[1];
  for (const s of SERIES_LIST) assert.ok(map.includes(`'${s.slug}': '${s.title}'`), `${s.slug} is missing from READ_SERIES`);
});

ok('every money note closes with the education disclaimer, and its public page carries it too', () => {
  for (const e of money.essays) {
    assert.ok(e.html.trim().endsWith(`<p class="ft-source">${md.escapeHtml(money.series.disclaimer)}</p>`), `${e.slug} does not end with the disclaimer`);
    const page = fs.readFileSync(path.join(root, 'public/reads', `${e.slug}.html`), 'utf8');
    assert.ok(page.includes('It is not tax, legal, investment or insurance advice'), `${e.slug} page has no disclaimer`);
  }
});

ok('money notes never use a restricted title, promise a return, or name another company', () => {
  const banned = [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i, /guaranteed\s+returns?/i, /risk[- ]free/i, /wealthwave/i, /how\s*money\s*works/i, /world financial/i, /transamerica/i];
  for (const f of fs.readdirSync(money.series.contentDir).filter((f) => f.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(money.series.contentDir, f), 'utf8');
    for (const re of banned) assert.ok(!re.test(text), `${f} matches ${re}`);
  }
});

ok('every money note points at a lesson that exists in Aligned Money', () => {
  const ids = new Set(moneyCourse.loadLessons().map((l) => l.id));
  for (const e of money.essays) {
    assert.ok(ids.has(e.lesson), `${e.slug} points at lesson ${e.lesson}`);
    assert.ok(e.html.includes(`/courses.html?course=${moneyCourse.SLUG}`), `${e.slug} does not link the course`);
  }
});

ok('the Money Notes archive is its own page and lists every note', () => {
  const page = fs.readFileSync(path.join(root, 'public/reads/money-notes.html'), 'utf8');
  assert.ok(page.includes('<link rel="canonical" href="https://the1pnation.com/reads/money-notes">'));
  for (const e of money.essays) assert.ok(page.includes(`href="/reads/${e.slug}"`), `${e.slug} is not listed`);
  const focus = fs.readFileSync(path.join(root, 'public/reads.html'), 'utf8');
  for (const e of money.essays) assert.ok(!focus.includes(`/reads/${e.slug}`), `${e.slug} leaked into The Focus Tax archive`);
});

console.log(`\n${passed} checks passed.`);
