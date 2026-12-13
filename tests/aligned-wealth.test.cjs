// The Aligned Wealth client page (/aligned-wealth): the one link on the
// business card. These checks hold the lines that page must not cross.
//
//   node tests/aligned-wealth.test.cjs
//
// Self-contained on purpose: it reads the page, its script and the live
// insurance form it mirrors, and needs nothing installed.

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const page = read('public/aligned-wealth.html');
const script = read('public/js/aligned-wealth.js');
const live = read('public/financial-services.html');
const sitemap = read('public/sitemap.xml');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`FAIL  ${name}\n      ${e.message}`); process.exitCode = 1; }
}

// Visible text only: comments, styles and scripts are not what a client reads.
const visible = page
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<script[\s\S]*?<\/script>/g, ' ');
const flat = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('uses the public title and none of the restricted ones', () => {
  assert.ok(visible.includes('Licensed Financial Services Professional'));
  for (const banned of [/financial advis[oe]r/i, /wealth manager/i, /financial planner/i]) {
    assert.ok(!banned.test(page), `restricted title on the page: ${banned}`);
    assert.ok(!banned.test(script), `restricted title in the script: ${banned}`);
  }
});

test('is an Aligned Wealth page, not a One Percent page', () => {
  assert.ok(page.includes('/assets/aligned-wealth/logo.webp'), 'Aligned Wealth logo missing');
  assert.ok(!/logo-1p|1p-logo|the-one-percent-logo|assets\/logo/i.test(page), 'One Percent logo on the page');
  assert.ok(!/main site/i.test(visible), '"Main site" link on the page');
  assert.ok(!/href="\/styles\.css"/.test(page), 'loads the site stylesheet');
  assert.ok(!/one percent/i.test(flat(visible)), 'One Percent named in the visible copy');
});

test('keeps the brokerage out entirely', () => {
  assert.ok(!/homestead/i.test(page));
  assert.ok(!/homestead/i.test(script));
});

test('offers insurance only: no investment products, no pay talk, no promises', () => {
  const text = flat(visible);
  for (const banned of [/\binvest(ing|ments?)\b(?! advice)/i, /securities/i, /annuit/i, /\bincome opportunity\b/i,
                        /\bguarantee/i, /no obligation/i, /\bfree\b/i, /\bNPN\b/i, /license (no|number|#)/i]) {
    assert.ok(!banned.test(text), `not allowed in the visible copy: ${banned}`);
  }
});

test('the contact checkbox and the line under the button match the live insurance form word for word', () => {
  const check = 'It is okay to contact me by phone or email about this request.';
  const legal = 'By submitting, you agree to our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a>.';
  assert.ok(live.includes(check), 'live form wording changed: update this page to match');
  assert.ok(live.includes(legal), 'live form legal line changed: update this page to match');
  assert.ok(page.includes(check));
  assert.ok(page.includes(legal));
  assert.ok(/<input id="aw-consent" type="checkbox">/.test(page), 'the contact box must start unticked');
});

test('phone stays optional, exactly as on the live form', () => {
  assert.ok(/<input id="aw-phone" type="tel" maxlength="40" autocomplete="tel">/.test(page));
  assert.ok(/<input id="ins-phone" type="tel" maxlength="40" autocomplete="tel">/.test(live));
  assert.ok(!/id="aw-phone"[^>]*required/.test(page));
  const label = 'Phone <span>(optional, if you would like a call)</span></label>';
  assert.ok(live.includes(label), 'live phone label changed: update this page to match');
  assert.ok(page.includes(label));
});

test('posts to the insurance handler, with arrival data, and never asserts SMS consent', () => {
  assert.ok(/service:\s*'insurance'/.test(script));
  assert.ok(/'registerServiceInterest'\)\(withArrival\(/.test(script));
  assert.ok(/import \{[^}]*withArrival[^}]*\} from '\.\/lead-submit\.js'/.test(script));
  assert.ok(/consent:\s*\$\('aw-consent'\)\.checked/.test(script));
  assert.ok(!/consents/.test(script), 'per-channel consent must not be sent from this page');
  assert.ok(!/sms|text message/i.test(flat(visible)), 'no SMS wording on this page');
});

test('carries attribution and the cookie banner like every public lead page', () => {
  assert.ok(page.includes('<script type="module" src="/js/attribution.js"></script>'));
  assert.ok(page.includes('<script src="/js/consent-banner.js" defer></script>'));
  assert.ok(page.includes('<script type="module" src="/js/aligned-wealth.js"></script>'));
});

test('has its clean canonical address and is listed in the sitemap', () => {
  assert.ok(page.includes('<link rel="canonical" href="https://the1pnation.com/aligned-wealth">'));
  assert.ok(!/noindex/i.test(page));
  assert.ok(sitemap.includes('<loc>https://the1pnation.com/aligned-wealth</loc>'));
});

test('the files the page points at exist', () => {
  for (const f of ['public/assets/aligned-wealth/logo.webp', 'public/assets/aligned-wealth/icon-48.png',
                   'public/assets/aligned-wealth/icon-180.png', 'public/assets/aligned-wealth/share.jpg',
                   'public/assets/founder-headshot-square.jpg']) {
    assert.ok(fs.existsSync(path.join(root, f)), `missing ${f}`);
  }
});

console.log(`\n${passed} passed`);
