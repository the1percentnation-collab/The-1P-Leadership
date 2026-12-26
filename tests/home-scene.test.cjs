// Homepage scroll scene and product cover-flow (public/assets/site-3d.js).
//
// The scene is an extra on top of a page that must work without it. These pin
// the parts that are easy to break without noticing:
//   - the page loads the scene's files, and they ship with the site;
//   - the 3D library is fetched on demand, never for a visitor who asked for
//     reduced motion, so the flat page stays light;
//   - the assessment links under the scene keep the labels the click
//     tracking in js/assessment-prompt.js reports on.
//
// Run: node tests/home-scene.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const html = read('index.html');
const js = read('assets/site-3d.js');

console.log('homepage scene');

ok('the homepage loads the scene, and every file it needs ships with the site', () => {
  assert.ok(html.includes('<link rel="stylesheet" href="/assets/site-3d.css">'), 'stylesheet link');
  assert.ok(html.includes('<script type="module" src="/assets/site-3d.js"></script>'), 'module script');
  for (const f of ['assets/site-3d.css', 'assets/site-3d.js', 'assets/site-3d-points.js', 'assets/vendor/three.module.min.js']) {
    assert.ok(fs.existsSync(path.join(PUB, f)), `${f} is missing`);
  }
});

ok('the page has the elements the script looks up', () => {
  for (const id of js.match(/getElementById\('([^']+)'\)/g).map((m) => m.slice(16, -2))) {
    assert.ok(html.includes(`id="${id}"`), `no element with id ${id}`);
  }
  assert.ok(/<div class="shelf[^"]*" data-carousel data-coverflow>/.test(html), 'the product shelf is not marked data-coverflow');
});

ok('the 3D library is loaded on demand, after the reduced-motion check', () => {
  assert.ok(!/^\s*import\s/m.test(js), 'a static import would download the library for every visitor');
  const lib = js.indexOf("import('./vendor/three.module.min.js')");
  assert.ok(lib > 0, 'the library is not loaded with import()');
  assert.ok(js.includes("import('./site-3d-points.js')"), 'the points are not loaded with import()');
  const boot = js.slice(js.indexOf('function start()'));
  assert.ok(boot.indexOf('if (reduce) return;') > 0 && boot.indexOf('if (reduce) return;') < boot.indexOf('alignScene()'),
    'start() must return for reduced motion before it builds the scene');
});

ok('the "1%" formation is a list of points', () => {
  const src = read('assets/site-3d-points.js');
  const pts = JSON.parse(src.slice(src.indexOf('export default') + 'export default'.length).replace(/;\s*$/, ''));
  assert.ok(pts.length > 300, `only ${pts.length} points`);
  assert.ok(pts.every((p) => p.length === 2 && p.every(Number.isFinite)), 'every point is [x, y]');
});

ok('the assessment links under the scene keep their tracking labels', () => {
  const spots = { 'problem-you': '/assessments/alignment-scorecard', 'problem-teams': '/assessments/team-alignment', 'problem-note': '/assessments' };
  for (const [spot, href] of Object.entries(spots)) {
    assert.ok(html.includes(`<a href="${href}" data-assess-spot="${spot}">`), `${spot} should link to ${href}`);
  }
});

console.log(`\n${passed} passed`);
