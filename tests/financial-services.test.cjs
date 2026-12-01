// The financial services page: what is live, what is not, and the wording.
//
// Insurance is live (the license is held) and is a real inquiry form.
// Investment planning is NOT live (the securities license is in progress)
// and must stay a waitlist that says nothing is offered. The public wording
// is "Licensed Financial Services Professional"; three titles are never used.
//
// Run: node tests/financial-services.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const strip = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const page = rd('public/financial-services.html');
const js = rd('public/js/financial-services.js');
const fn = rd('functions/index.js');
const text = strip(page);
const section = (id) => {
  const start = page.indexOf(`id="${id}"`);
  assert(start >= 0, `section ${id} missing`);
  const end = page.indexOf('<div class="card"', start + 1);
  return strip(page.slice(start, end < 0 ? page.length : end));
};

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('financial services — live lines and compliant wording');

ok('the page never uses the three restricted titles', () => {
  const partner = strip(rd('public/royal-balance-bookkeeping.html'));
  [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i].forEach((re) => {
    assert(!re.test(text), `page uses ${re}`);
    assert(!re.test(partner), `partner page uses ${re}`);
  });
});

ok('insurance is described with the approved title', () => {
  assert(/Licensed Financial Services Professional/.test(section('insurance')));
});

ok('insurance is live: no "coming soon", no waitlist, no "licensing in progress"', () => {
  const ins = section('insurance');
  assert(!/coming soon/i.test(ins) && !/licensing is in progress/i.test(ins) && !/join the list/i.test(ins));
  assert(/Request a conversation/.test(ins));
});

ok('the meta descriptions no longer call insurance coming soon', () => {
  const metas = [...page.matchAll(/(?:name|property)="(?:description|og:description|twitter:description)" content="([^"]*)"/g)].map((m) => m[1]);
  assert.strictEqual(metas.length, 3);
  metas.forEach((m) => {
    assert(!/insurance[^.]*coming soon/i.test(m), m);
    assert(/Investment planning coming soon/.test(m), m);
  });
});

ok('investment planning is still a waitlist that offers nothing', () => {
  const inv = section('investments');
  assert(/Coming soon/.test(inv) && /Licensing is in progress/.test(inv));
  assert(/No investment products or services are being offered, recommended, or sold/.test(inv));
});

ok('the bookkeeping section names the partner and links to its page', () => {
  assert(!page.includes('[Partner Firm Name]'));
  assert(/href="\/royal-balance-bookkeeping"[^>]*>Royal Balance Bookkeeping<\/a>/.test(page));
});

ok('the insurance form posts as a live service, the investment form as a waitlist', () => {
  assert(/formId: 'ins-form'[\s\S]*?service: 'insurance',/.test(js));
  assert(/formId: 'wl-form'[\s\S]*?service: 'investments-waitlist',/.test(js));
  assert(!js.includes("'insurance-waitlist'"));
});

ok('the server treats insurance as live, alerts the owner, and keeps investments a waitlist', () => {
  const block = fn.slice(fn.indexOf('const FIN_SERVICES = {'), fn.indexOf('exports.registerServiceInterest'));
  assert(/'insurance': \{ label: 'Insurance', tags: \['Financial Services', 'Insurance'\], routeKey: 'insurance', notify: true \}/.test(block));
  assert(/'investments-waitlist': \{[^}]*routeKey: null \}/.test(block));
  assert(/'insurance-waitlist': 'insurance'/.test(block), 'a cached page must still be accepted');
  assert(!/'investments-waitlist': \{[^}]*notify/.test(block));
});

ok('the code comment no longer says the insurance license is not held', () => {
  const head = fn.slice(fn.indexOf('// Financial services — co-branded lead capture'), fn.indexOf('const FIN_SERVICES = {'));
  assert(/Insurance\s+— LIVE\. The insurance license is held/.test(head));
  assert(/securities license is still in progress/.test(head));
  assert(!/insurance and securities licenses are in progress/i.test(head));
});

console.log(`\n${passed} checks passed.`);
