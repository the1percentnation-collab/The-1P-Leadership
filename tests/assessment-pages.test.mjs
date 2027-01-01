// Each free assessment is its own page to a search engine and to a link
// preview: its own title, description and canonical, with the intro in the
// HTML. Built by scripts/build-assessment-pages.mjs.
//
// Run: node tests/assessment-pages.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadPure } from './_load-pure.mjs';

const { ASSESSMENTS } = await loadPure('assessments-data.js');
const { titleFor, descriptionFor, SEARCH_LABELS } = await import('../scripts/build-assessment-pages.mjs');
const PUB = new URL('../public/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, PUB), 'utf8');
const SITE = 'https://the1pnation.com';

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('assessment pages: one real page per assessment');

ok('the committed pages match the library (run the build script after editing an assessment)', () => {
  execFileSync('node', [new URL('../scripts/build-assessment-pages.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});

ok('every assessment has a page with its own title, description and canonical', () => {
  const titles = new Set();
  for (const a of ASSESSMENTS) {
    const html = read(`assessments/${a.slug}.html`);
    const title = (html.match(/<title>([^<]+)<\/title>/) || [])[1];
    assert.ok(title && title.startsWith('Free '), `${a.slug}: title is ${title}`);
    assert.ok(!titles.has(title), `${a.slug}: title is shared with another page`);
    titles.add(title);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}/assessments/${a.slug}">`), `${a.slug}: canonical`);
    assert.ok(!/name="robots" content="noindex/.test(html), `${a.slug} is noindex`);
    assert.ok(/<meta name="description" content="[^"]{70,}">/.test(html), `${a.slug}: description`);
    assert.ok(html.includes('og:image') && html.includes('twitter:card'), `${a.slug}: share preview`);
  }
});

ok('the only h1 in each page is the assessment name, and the intro is in the HTML', () => {
  for (const a of ASSESSMENTS) {
    const html = read(`assessments/${a.slug}.html`);
    const h1 = [...html.matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1]);
    assert.strictEqual(h1.length, 1, `${a.slug}: ${h1.length} h1 tags`);
    assert.ok(!/moved/i.test(h1[0]), `${a.slug}: the h1 is the not-found message`);
    assert.ok(html.includes('id="s-about"'), `${a.slug}: no "what this measures" section`);
    for (const d of a.dimensions) assert.ok(html.includes('<dt>'), `${a.slug}: ${d.key}`);
  }
});

ok('each page still loads the quiz and keeps the screens the page script expects', () => {
  for (const a of ASSESSMENTS) {
    const html = read(`assessments/${a.slug}.html`);
    for (const id of ['s-intro', 's-quiz', 's-profile', 's-result', 's-missing']) assert.ok(html.includes(`id="${id}"`), `${a.slug}: #${id}`);
    assert.ok(html.includes('src="/js/assessment-page.js"'), `${a.slug}: page script`);
    assert.ok(JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph'].length === 3, `${a.slug}: structured data`);
  }
});

ok('the page script leaves a built page\'s title alone', () => {
  const js = read('js/assessment-page.js');
  assert.ok(/if \(!document\.querySelector\('link\[rel="canonical"\]'\)\) \{\s*document\.title =/.test(js));
});

ok('the bare shell (unknown slug) stays out of search and carries no h1', () => {
  const shell = read('assessment.html');
  assert.ok(/name="robots" content="noindex/.test(shell));
  assert.ok(!/<h1/.test(shell));
});

ok('hosting serves the library at /assessments now that a folder shares its name', () => {
  const rewrites = JSON.parse(fs.readFileSync(new URL('../firebase.json', import.meta.url), 'utf8')).hosting.rewrites;
  const at = (src) => rewrites.findIndex((r) => r.source === src);
  for (const src of ['/assessments', '/assessments/']) {
    assert.ok(at(src) >= 0 && rewrites[at(src)].destination === '/assessments.html', src);
    assert.ok(at(src) < at('/assessments/**'), `${src} must come before the catch-all`);
  }
});

ok('every assessment is in the sitemap and linked from the library page in plain HTML', () => {
  const sitemap = read('sitemap.xml');
  const lib = read('assessments.html');
  for (const a of ASSESSMENTS) {
    assert.ok(sitemap.includes(`<loc>${SITE}/assessments/${a.slug}</loc>`), `${a.slug} is not in the sitemap`);
    assert.ok(lib.includes(`href="/assessments/${a.slug}"`), `${a.slug} is not linked from /assessments`);
  }
});

ok('every assessment has search words for its title', () => {
  for (const a of ASSESSMENTS) assert.ok(SEARCH_LABELS[a.slug], `${a.slug} has no entry in SEARCH_LABELS`);
  assert.ok(titleFor(ASSESSMENTS[0]).length < 90 && descriptionFor(ASSESSMENTS[0]).length > 80);
});

console.log(`\n${passed} checks passed.`);
