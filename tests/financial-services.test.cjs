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
// Each service is its own <section id="...">, with its form inside it.
const sectionHtml = (id) => {
  const start = page.indexOf(`<section class="section`, page.lastIndexOf('<section', page.indexOf(` id="${id}"`)));
  assert(page.includes(` id="${id}"`) && start >= 0, `section ${id} missing`);
  const end = page.indexOf('</section>', start);
  assert(end > start, `section ${id} is not closed`);
  return page.slice(start, end);
};
const section = (id) => strip(sectionHtml(id));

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

ok('the insurance section names the kinds of coverage a life license covers', () => {
  const ins = sectionHtml('insurance');
  const at = ins.indexOf('id="ins-services"');
  assert(at >= 0, 'the list is not in the insurance section');
  const names = [...ins.slice(at, ins.indexOf('</ul>', at)).matchAll(/<strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
  ['Term life', 'Whole life', 'Indexed universal life (IUL)', 'Final expense', 'Living benefits', 'Business coverage', 'Financial needs analysis']
    .forEach((n) => assert(names.includes(n), `missing ${n}`));
  // It is the first thing in the detail column, which sits beside the form on
  // a wide screen and straight after it on a phone.
  assert(at < ins.indexOf('>How it works<'), 'the list is not the first detail');
});

ok('that list offers nothing outside the license and makes no promise', () => {
  const start = page.indexOf('id="ins-services"');
  const list = strip(page.slice(start, page.indexOf('</ul>', start)));
  // Variable products and investment or retirement-plan help need the
  // securities license; health and disability need their own license.
  // Annuities stay off until the Oklahoma annuity training is confirmed done.
  [/variable/i, /annuit/i, /401\s*\(?k\)?/i, /\bIRA\b/, /invest/i, /securit/i, /health insurance/i, /disability/i, /medicare/i,
    /guarantee/i, /tax.?free|tax.?advantaged/i, /risk.?free/i, /lowest|cheapest|best rate/i, /\$\s?\d/, /returns?\b/i]
    .forEach((re) => assert(!re.test(list), `services list uses ${re}`));
  assert(/riders are not part of every policy and may add cost/.test(section('insurance')));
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
  assert(!/Request a conversation/.test(inv), 'the waitlist must not read as an inquiry');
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
  assert(/'insurance': \{ label: 'Insurance', tags: \['Financial Services', 'Insurance', ALIGNED_WEALTH_CLIENT_TAG\], routeKey: 'insurance', notify: true, alertAs: 'Aligned Wealth CLIENT \(insurance\)', hot: 'Insurance inquiry' \}/.test(block));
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

ok('clients and recruits each have their own way in from the top of the page', () => {
  const at = page.indexOf('class="aw-paths');
  assert(at >= 0 && at < page.indexOf('id="insurance"'), 'the chooser is not above the first section');
  const nav = page.slice(at, page.indexOf('</nav>', at));
  ['#insurance', '#join-team', '#bookkeeping', '#investments'].forEach((h) => assert(nav.includes(`href="${h}"`), `no way in to ${h}`));
});

ok('each service has its own form inside its own section, and no other', () => {
  const formsIn = (id) => [...sectionHtml(id).matchAll(/<form id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(formsIn('insurance'), ['ins-form']);
  assert.deepStrictEqual(formsIn('bookkeeping'), ['bk-form']);
  assert.deepStrictEqual(formsIn('investments'), ['wl-form']);
  assert.deepStrictEqual(formsIn('join-team'), []);
});

ok('the request button in the header and hero lands on the insurance form', () => {
  assert(/<div class="fs-formcol[^"]*" id="request">\s*<div class="fs-card">[\s\S]*?<form id="ins-form"/.test(sectionHtml('insurance')));
  assert((page.match(/href="#request"/g) || []).length >= 3);
});

// ── Consent on this page ──
// The 10DLC campaign is reviewed against these forms. Consent to texts is
// never a condition of asking, and /webinar holds the canonical wording.
const webinar = rd('public/webinar.html');
const consentLabel = (html, id) => {
  const m = html.match(new RegExp(`<label class="consent-item" for="${id}">[\\s\\S]*?<span class="consent-text">([\\s\\S]*?)</span>\\s*</label>`));
  return m ? m[1] : null;
};
const formHtml = (id) => {
  const start = page.indexOf(`<form id="${id}"`);
  assert(start >= 0, `form ${id} missing`);
  return page.slice(start, page.indexOf('</form>', start));
};
const SMS_WORDS = /\btext\b|\btexts\b|\bSMS\b|\bSTOP\b|\bHELP\b|frequency may vary|data rates/i;

ok('no checkbox on the page is required or pre-ticked', () => {
  const boxes = page.match(/<input[^>]*type="checkbox"[^>]*>/g) || [];
  assert(boxes.length >= 4, 'expected the consent and contact boxes');
  boxes.forEach((b) => {
    assert(!/\brequired\b/.test(b), 'required: ' + b);
    assert(!/\bchecked\b/.test(b), 'pre-ticked: ' + b);
  });
});

ok('the insurance and waitlist forms can be sent with every box unticked', () => {
  ['ins-form', 'wl-form'].forEach((id) => {
    const boxes = formHtml(id).match(/<input[^>]*type="checkbox"[^>]*>/g) || [];
    boxes.forEach((b) => assert(!/\brequired\b/.test(b), `${id}: ${b}`));
  });
  // The script holds a send only for the bookkeeping phone rule below.
  assert((js.match(/check: \(\) =>/g) || []).length === 1);
});

ok('the contact boxes say nothing about text messages', () => {
  const ins = formHtml('ins-form').match(/<label class="fs-check[^"]*">([\s\S]*?)<\/label>/)[1];
  const wl = formHtml('wl-form').match(/<label class="fs-check[^"]*">([\s\S]*?)<\/label>/)[1];
  assert.strictEqual(strip(ins).trim(), 'It is okay to contact me by phone or email about this request.');
  assert.strictEqual(strip(wl).trim(), 'It is okay to contact me by email about this list.');
  [ins, wl].forEach((l) => assert(!SMS_WORDS.test(strip(l)), l));
});

ok('the insurance and waitlist forms show no text consent box and send none', () => {
  ['ins-form', 'wl-form'].forEach((id) => {
    assert(!/consent-item|smsConsent|marketingConsent/.test(formHtml(id)), id);
  });
  const ins = js.slice(js.indexOf("formId: 'ins-form'"), js.indexOf("formId: 'wl-form'"));
  const wl = js.slice(js.indexOf("formId: 'wl-form'"));
  assert(!/consents:|consentText:/.test(ins) && !/consents:|consentText:/.test(wl));
  // The waitlist asks for no phone number at all.
  assert(!/type="tel"/.test(formHtml('wl-form')));
});

ok('the two text consent boxes are separate, and worded as /webinar words them, byte for byte', () => {
  const bk = formHtml('bk-form');
  assert((bk.match(/<label class="consent-item"/g) || []).length === 2, 'two boxes, never one combined');
  assert.strictEqual(consentLabel(page, 'bk-sms'), consentLabel(webinar, 'c1'));
  assert.strictEqual(consentLabel(page, 'bk-mkt'), consentLabel(webinar, 'c2'));
  assert(consentLabel(webinar, 'c1') && consentLabel(webinar, 'c2'), '/webinar labels not found');
  assert(/receive text messages from/.test(consentLabel(page, 'bk-sms')));
  assert(/marketing and promotional text messages/.test(consentLabel(page, 'bk-mkt')));
});

ok('the Privacy Policy and Terms of Service links sit directly under the two boxes', () => {
  assert(/<span class="consent-text">[^\n]*<\/span>\s*<\/label>\s*<p class="consent-text consent-links">See our <a href="\/privacy">Privacy Policy<\/a> and <a href="\/terms">Terms of Service<\/a>\.<\/p>\s*<\/div>/.test(formHtml('bk-form')));
});

ok('a phone number is optional, and asked for only when a text box is ticked', () => {
  ['ins-phone', 'bk-phone'].forEach((id) => {
    const input = page.match(new RegExp(`<input id="${id}"[^>]*>`))[0];
    assert(!/\brequired\b/.test(input), input);
  });
  assert(/\(\$\('bk-sms'\)\.checked \|\| \$\('bk-mkt'\)\.checked\) && !\$\('bk-phone'\)\.value\.trim\(\)/.test(js));
  assert(/Add your phone number to get text messages, or untick the text message boxes\./.test(js));
});

ok('consent is saved per box with the wording shown, through the shared server helper', () => {
  assert(/consents: \{ sms: \$\('bk-sms'\)\.checked, marketing: \$\('bk-mkt'\)\.checked \}/.test(js));
  assert(/consentText: \{ sms: consentTextFor\('bk-sms'\), marketing: consentTextFor\('bk-mkt'\) \}/.test(js));
  const rsi = fn.slice(fn.indexOf('exports.registerServiceInterest = onCall('));
  assert(/recordFormConsent\(db, ref/.test(rsi.slice(0, 4000)));
});

ok('the tap-to-answer pills are sent as part of the note, not dropped', () => {
  assert(/name="ins-protect"/.test(page) && /name="bk-need"/.test(page));
  assert(/notes: notesFrom\(\{ picks: 'ins-protect'/.test(js) && /notes: notesFrom\(\{ picks: 'bk-need'/.test(js));
  // The server keeps 500 characters; the pills need room beside the text box.
  [...page.matchAll(/<textarea id="(?:ins|bk)-notes" maxlength="(\d+)"/g)].forEach((m) => assert(Number(m[1]) <= 400, m[0]));
});

ok('the page is on the public site shell, not the member console', () => {
  assert(page.includes('<link rel="stylesheet" href="/assets/site.css">'));
  assert(!/console-shell|console-topbar|href="styles\.css"/.test(page));
  assert(!/topbar\.js|auth\.js/.test(js));
});

ok('what the first conversation is matches what the follow-up emails say', () => {
  const ins = section('insurance');
  assert(/[Aa]bout thirty minutes/.test(ins) && /by phone or on Zoom/.test(ins));
  assert(/You will not be asked to decide anything on that call/.test(ins));
});

ok('the Join the Team card sends recruits to /join with the financial role chosen', () => {
  const join = section('join-team');
  assert(/Join the Aligned Wealth team/.test(join));
  assert(/href="\/join\?role=life-insurance#team-financial"/.test(page));
  assert(!/\$|commission|salary|income|guarantee|unlimited|six.figure/i.test(join), 'pay or guarantee language found');
});

ok('Aligned Wealth client leads are tagged and alerted as clients', () => {
  assert(/const ALIGNED_WEALTH_CLIENT_TAG = 'Aligned Wealth: Client';/.test(fn));
  assert(/source: service\.alertAs \|\|/.test(fn));
});

ok('financial-team inquiries from /join are tagged and alerted as recruits', () => {
  assert(/if \(awRecruit\) tags\.push\(ALIGNED_WEALTH_RECRUIT_TAG\);/.test(fn));
  assert(/Aligned Wealth RECRUIT \(\$\{ALIGNED_WEALTH_ROLES\[fields\.role_key\]\}\)/.test(fn));
});

console.log(`\n${passed} checks passed.`);
