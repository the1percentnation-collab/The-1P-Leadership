// Search basics that are easy to break by hand: the sitemap only lists pages
// that exist and may be indexed, canonicals use the clean URLs the host
// serves, and staff pages stay out of search.
//
// Run: node tests/seo.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const BASE = 'https://the1pnation.com';

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const fileFor = (loc) => {
  const p = loc.slice(BASE.length).replace(/^\//, '') || 'index';
  return p + '.html';
};
const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const htmlFiles = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.html'));

console.log('seo — sitemap, robots, canonicals');

ok('robots.txt points at the sitemap and blocks nothing a noindex tag needs', () => {
  const r = read('robots.txt');
  assert(r.includes(`Sitemap: ${BASE}/sitemap.xml`));
  assert(!/Disallow:\s*\/\s*$/m.test(r), 'the whole site must not be disallowed');
});

ok('every sitemap URL is a real page on the clean URL', () => {
  assert(locs.length >= 20, 'sitemap looks empty');
  locs.forEach((loc) => {
    assert(loc.startsWith(BASE + '/'), loc);
    assert(!loc.endsWith('.html'), `${loc} should be the clean URL`);
    assert(fs.existsSync(path.join(PUBLIC, fileFor(loc))), `${loc} has no page`);
  });
});

ok('no sitemap URL is marked noindex', () => {
  locs.forEach((loc) => {
    assert(!/name="robots" content="noindex/.test(read(fileFor(loc))), `${loc} is noindex`);
  });
});

ok('every sitemap page declares itself as its own canonical', () => {
  locs.forEach((loc) => {
    const m = read(fileFor(loc)).match(/<link rel="canonical" href="([^"]+)"/);
    assert(m, `${loc} has no canonical`);
    assert.strictEqual(m[1].replace(/\/$/, ''), loc.replace(/\/$/, ''), `${loc} canonical is ${m[1]}`);
  });
});

ok('no canonical points at a .html URL (those redirect)', () => {
  htmlFiles.forEach((f) => {
    const m = read(f).match(/<link rel="canonical" href="([^"]+)"/);
    if (m) assert(!m[1].endsWith('.html'), `${f}: ${m[1]}`);
  });
});

ok('staff consoles are kept out of search', () => {
  ['admin', 'owner', 'crm', 'campaigns', 'dialer', 'manage-courses', 'manage-store', 'chatbot-kb', 'bug-reports', 'dashboard']
    .forEach((p) => assert(/name="robots" content="noindex/.test(read(p + '.html')), `${p} is indexable`));
});

ok('sign-in, the course player and the reader are kept out of search', () => {
  ['login', 'course', 'read'].forEach((p) => assert(/name="robots" content="noindex/.test(read(p + '.html')), `${p} is indexable`));
});

ok('the service pages people search for exist, are in the sitemap, and say where we are', () => {
  ['life-coach-oklahoma-city', 'executive-coaching-oklahoma-city', 'how-to-become-a-life-coach-in-oklahoma'].forEach((p) => {
    const html = read(p + '.html');
    assert(locs.includes(`${BASE}/${p}`), `${p} is not in the sitemap`);
    assert(/Oklahoma/.test((html.match(/<title>([^<]+)/) || [])[1] || ''), `${p}: the title does not name Oklahoma`);
    assert.strictEqual((html.match(/<h1/g) || []).length, 1, `${p}: one h1`);
    assert(/"@type":"FAQPage"/.test(html), `${p}: no FAQ structured data`);
    assert(!/\u2014/.test(html.split('<main')[1].split('</main>')[0]), `${p}: em dash in the copy`);
  });
});

ok('every structured data block on a sitemap page is valid JSON', () => {
  locs.forEach((loc) => {
    [...read(fileFor(loc)).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].forEach((m) => {
      try { JSON.parse(m[1]); } catch (e) { assert.fail(`${loc}: ${e.message}`); }
    });
  });
});

console.log(`\n${passed} checks passed.`);
