// Where a lead came from, and how fast the owner hears about the hot ones,
// against the shipped source.
//
// Five things have to stay true:
//   - the server names the channel from what a form sent, and trusts none of it;
//   - the browser keeps the FIRST arrival of a visit, and keeps it past the
//     visit only for someone who accepted cookies;
//   - every public lead form sends it, so no form is a blind spot;
//   - the first touch on a contact is written once, and a visit that says
//     nothing never fills the gap on an older contact;
//   - a hot lead alert texts nobody until the owner has switched it on with a
//     real number.
// tests/attribution-e2e.test.mjs runs the whole path on the emulators.
//
// Run: node tests/attribution.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadPure } from './_load-pure.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const server = require(path.join(ROOT, 'functions', 'attribution.js'));
const { cleanAttribution, channelOf, describeAttribution, storedAttribution, campaignTag, CHANNELS } = server;
const src = read('functions/index.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

/** A plain function lifted out of functions/index.js, with what it needs. */
function grab(name, deps = {}) {
  const start = src.indexOf(`\nfunction ${name}(`);
  assert(start >= 0, `${name} is not in functions/index.js`);
  const end = src.indexOf('\n}\n', start);
  const body = src.slice(start, end + 2);
  return new Function(...Object.keys(deps), `${body}\nreturn ${name};`)(...Object.values(deps));
}

// ── The server names the channel ─────────────────────────────────────────
console.log('attribution: the channel');

const channel = (raw) => channelOf(cleanAttribution(raw));

ok('an ad click on Facebook or Instagram is Paid social', () => {
  assert.strictEqual(channel({ source: 'facebook', medium: 'paid', campaign: 'spring-audit' }), 'Paid social');
  assert.strictEqual(channel({ source: 'ig', medium: 'cpc' }), 'Paid social');
  assert.strictEqual(channel({ click: 'facebook', landing: '/corporate' }), 'Paid social', 'an ad click id alone says it was an ad');
});

ok('a search ad is Paid search, and another paid placement is Paid ad', () => {
  assert.strictEqual(channel({ source: 'google', medium: 'cpc' }), 'Paid search');
  assert.strictEqual(channel({ click: 'google' }), 'Paid search');
  assert.strictEqual(channel({ source: 'podcast-sponsor', medium: 'sponsored' }), 'Paid ad');
});

ok('an unpaid post or search result is organic', () => {
  assert.strictEqual(channel({ source: 'linkedin', medium: 'social' }), 'Organic social');
  assert.strictEqual(channel({ referrer: 'https://www.linkedin.com/feed/' }), 'Organic social');
  assert.strictEqual(channel({ referrer: 'https://www.google.com/search?q=leadership+coach' }), 'Organic search');
  assert.strictEqual(channel({ referrer: 'https://l.instagram.com/?u=x' }), 'Organic social');
});

ok('email, job boards, other sites and tagged links each get their own row', () => {
  assert.strictEqual(channel({ source: 'newsletter', medium: 'email', campaign: 'weekly' }), 'Email');
  assert.strictEqual(channel({ source: 'indeed' }), 'Job board');
  assert.strictEqual(channel({ referrer: 'https://okcchamber.com/members' }), 'Referral');
  assert.strictEqual(channel({ source: 'podcast', campaign: 'episode-12' }), 'Campaign link');
});

ok('the site\'s own assessment prompt is not mistaken for a channel that found them', () => {
  assert.strictEqual(channel({ source: 'site', medium: 'popup', campaign: 'assessment-prompt' }), 'On-site prompt');
});

ok('nothing sent, or only the page they landed on, is Direct', () => {
  assert.strictEqual(cleanAttribution(null), null);
  assert.strictEqual(cleanAttribution({}), null);
  assert.strictEqual(cleanAttribution('facebook'), null);
  assert.strictEqual(channel(null), 'Direct');
  assert.strictEqual(channel({ landing: '/corporate' }), 'Direct');
});

ok('every channel it can name is one the report knows', () => {
  const samples = [
    { source: 'facebook', medium: 'paid' }, { source: 'google', medium: 'cpc' }, { medium: 'display', source: 'x-site' },
    { source: 'linkedin' }, { referrer: 'bing.com' }, { medium: 'email' }, { source: 'indeed' },
    { referrer: 'example.org' }, { source: 'site' }, { campaign: 'c' }, null
  ];
  samples.forEach((s) => assert(CHANNELS.includes(channel(s)), JSON.stringify(s) + ' -> ' + channel(s)));
  assert.strictEqual(new Set(samples.map(channel)).size, CHANNELS.length, 'a channel in the list is never produced');
});

// ── The server trusts none of it ─────────────────────────────────────────
console.log('attribution: what a public form can send');

ok('markup, control characters and length are stripped', () => {
  const a = cleanAttribution({
    source: '  <script>alert(1)</script>Facebook\n', medium: 'PAID', campaign: 'x'.repeat(500),
    content: 'video-a', term: 'coach', bogus: 'ignored', landing: '/corporate?utm_source=x#top'
  });
  assert(!/[<>\n]/.test(a.source), a.source);
  assert.strictEqual(a.medium, 'paid');
  assert(a.campaign.length <= 80);
  assert.strictEqual(a.landing, '/corporate', 'the landing page keeps no query string');
  assert.strictEqual(cleanAttribution({ landing: '/Corporate.html' }).landing, '/corporate', 'one page under two names');
  assert.strictEqual(cleanAttribution({ landing: '/index.html' }).landing, '/');
  assert(!('bogus' in a), 'an unknown field was kept');
});

ok('a referrer is reduced to a bare host, and our own pages are not a referrer', () => {
  assert.strictEqual(cleanAttribution({ referrer: 'https://user:pw@www.example.com:8443/a/b?token=secret' }).referrer, 'example.com');
  assert.strictEqual(cleanAttribution({ referrer: 'https://the1pnation.com/corporate', landing: '/speaking' }).referrer, '');
  assert.strictEqual(cleanAttribution({ referrer: 'https://the-1p-leadership--pr1-x.web.app/' , landing: '/' }).referrer, '');
  assert.strictEqual(cleanAttribution({ referrer: 'javascript:alert(1)', landing: '/' }).referrer, '');
});

ok('a landing page must be a path on this site', () => {
  assert.strictEqual(cleanAttribution({ source: 'a', landing: 'https://evil.example/x' }).landing, '');
  assert.strictEqual(cleanAttribution({ source: 'a', landing: '//evil.example/x' }).landing, '');
});

ok('an ad click is recorded as which network, never the click id', () => {
  assert.strictEqual(cleanAttribution({ click: 'IwAR0abcdef' }), null, 'an id was accepted as a network');
  assert.strictEqual(cleanAttribution({ click: 'facebook' }).click, 'facebook');
  assert(!/fbclid|gclid/.test(read('public/js/attribution.js').replace(/p\.get\('(fbclid|gclid)'\)/g, '')),
    'the browser module does more with a click id than check it is there');
});

ok('what is stored is the channel plus only the parts that were said', () => {
  assert.deepStrictEqual(storedAttribution(cleanAttribution({ source: 'facebook', medium: 'paid', campaign: 'spring-audit', landing: '/corporate' })),
    { channel: 'Paid social', source: 'facebook', medium: 'paid', campaign: 'spring-audit', landing: '/corporate' });
  assert.deepStrictEqual(storedAttribution(null), { channel: 'Direct' });
});

ok('the owner\'s line reads in plain words', () => {
  assert.strictEqual(describeAttribution(cleanAttribution({ source: 'facebook', medium: 'paid', campaign: 'spring-audit', landing: '/corporate' })),
    'Paid social · facebook / spring-audit · landed on /corporate');
  assert.strictEqual(describeAttribution(null), 'Direct (no campaign or referring site)');
  assert.strictEqual(campaignTag(cleanAttribution({ campaign: 'Spring-Audit' })), 'Campaign: spring-audit');
  assert.strictEqual(campaignTag(null), '');
});

// ── The browser keeps the first arrival ──────────────────────────────────
console.log('attribution: what the browser remembers');

function store() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}
const visit = (url, referrer = '') => {
  const u = new URL(url);
  globalThis.location = { search: u.search, pathname: u.pathname, hostname: u.hostname };
  globalThis.document = { referrer };
};
globalThis.sessionStorage = store();
globalThis.localStorage = store();
globalThis.window = globalThis;
visit('https://the1pnation.com/corporate?utm_source=facebook&utm_medium=paid&utm_campaign=spring-audit&fbclid=IwAR0abc', 'https://l.facebook.com/');
const browser = await loadPure('attribution.js'); // records the arrival as it loads

ok('the arrival is read from the link and the referring site', () => {
  const a = browser.leadAttribution();
  assert.strictEqual(a.source, 'facebook');
  assert.strictEqual(a.medium, 'paid');
  assert.strictEqual(a.campaign, 'spring-audit');
  assert.strictEqual(a.click, 'facebook');
  assert.strictEqual(a.referrer, 'l.facebook.com');
  assert.strictEqual(a.landing, '/corporate');
  assert(!JSON.stringify(a).includes('IwAR0abc'), 'the click id was kept');
});

ok('moving to another of our pages does not replace it', () => {
  visit('https://the1pnation.com/speaking', 'https://the1pnation.com/corporate');
  browser.capture();
  assert.strictEqual(browser.leadAttribution().campaign, 'spring-audit');
  visit('https://the1pnation.com/assessment?utm_source=site&utm_medium=popup&utm_campaign=assessment-prompt', 'https://the1pnation.com/speaking');
  browser.capture();
  assert.strictEqual(browser.leadAttribution().source, 'facebook', 'our own prompt overwrote how they arrived');
});

ok('without consent nothing is kept past the visit', () => {
  assert.strictEqual(globalThis.localStorage.getItem('1p-attr-first'), null);
  globalThis.sessionStorage = store(); // the tab closes
  visit('https://the1pnation.com/corporate', '');
  browser.capture();
  assert.strictEqual(channelOf(cleanAttribution(browser.leadAttribution())), 'Direct');
});

ok('with consent, the ad that first brought them still gets the lead a week later', () => {
  globalThis.sessionStorage = store();
  globalThis.localStorage.setItem('cookieConsent', 'accepted');
  visit('https://the1pnation.com/corporate?utm_source=google&utm_medium=cpc&utm_campaign=audit-search', '');
  browser.capture();
  assert(globalThis.localStorage.getItem('1p-attr-first'), 'the first touch was not kept');
  globalThis.sessionStorage = store(); // they leave, and come back by typing the address
  visit('https://the1pnation.com/book-a-call', '');
  browser.capture();
  const a = browser.leadAttribution();
  assert.strictEqual(a.campaign, 'audit-search');
  assert(!('at' in a), 'the stored date was sent with the lead');
  assert.strictEqual(channelOf(cleanAttribution(a)), 'Paid search');
});

ok('accepting cookies after the page has loaded still keeps the first touch', () => {
  const keep = globalThis.localStorage;
  globalThis.localStorage = store();
  globalThis.sessionStorage = store();
  visit('https://the1pnation.com/corporate?utm_source=instagram&utm_medium=paid&utm_campaign=accept-later', '');
  browser.capture();
  assert.strictEqual(globalThis.localStorage.getItem('1p-attr-first'), null, 'kept before they agreed');
  globalThis.localStorage.setItem('cookieConsent', 'accepted'); // they press Accept on the banner
  browser.leadAttribution();
  assert.strictEqual(JSON.parse(globalThis.localStorage.getItem('1p-attr-first')).campaign, 'accept-later');
  assert(/addEventListener\('pagehide', capture\)/.test(read('public/js/attribution.js')), 'someone who accepts and leaves without a form is forgotten');
  globalThis.localStorage = keep;
  globalThis.sessionStorage = store();
});

ok('a later ad does not take the credit from the first one, until 90 days have passed', () => {
  globalThis.sessionStorage = store();
  visit('https://the1pnation.com/corporate?utm_source=facebook&utm_medium=paid&utm_campaign=retarget', '');
  browser.capture();
  assert.strictEqual(browser.leadAttribution().campaign, 'audit-search');
  const old = JSON.parse(globalThis.localStorage.getItem('1p-attr-first'));
  globalThis.localStorage.setItem('1p-attr-first', JSON.stringify({ ...old, at: Date.now() - 91 * 86400000 }));
  assert.strictEqual(browser.leadAttribution().campaign, 'retarget', 'a first touch older than 90 days still won');
});

ok('storage being blocked never breaks a form', () => {
  const keepS = globalThis.sessionStorage, keepL = globalThis.localStorage;
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  globalThis.sessionStorage = broken; globalThis.localStorage = broken;
  visit('https://the1pnation.com/speaking?utm_source=linkedin', '');
  browser.capture();
  assert.strictEqual(browser.leadAttribution().source, 'linkedin', 'with no storage it should still report this page');
  globalThis.sessionStorage = keepS; globalThis.localStorage = keepL;
});

ok('a saved lead is reported to analytics by form name, and to the pixel only if it is loaded', () => {
  const seen = [];
  globalThis.gtag = (...a) => seen.push(['gtag', ...a]);
  delete globalThis.fbq;
  browser.trackLead('alignment-audit');
  assert.deepStrictEqual(seen, [['gtag', 'event', 'generate_lead', { form: 'alignment-audit' }]]);
  globalThis.fbq = (...a) => seen.push(['fbq', ...a]);
  browser.trackLead('speaking');
  assert.deepStrictEqual(seen[2], ['fbq', 'track', 'Lead', { content_name: 'speaking' }]);
  globalThis.gtag = () => { throw new Error('blocked'); };
  browser.trackLead('contact'); // must not throw
  delete globalThis.gtag; delete globalThis.fbq;
});

ok('a visitor who declined cookies is not reported to analytics as a lead', () => {
  const seen = [];
  const was = globalThis.localStorage.getItem('cookieConsent');
  globalThis.gtag = (...a) => seen.push(a);
  globalThis.localStorage.setItem('cookieConsent', 'declined');
  browser.trackLead('alignment-audit');
  assert.deepStrictEqual(seen, [], 'generate_lead was sent after a decline');
  globalThis.localStorage.setItem('cookieConsent', 'accepted');
  browser.trackLead('alignment-audit');
  assert.strictEqual(seen.length, 1);
  if (was) globalThis.localStorage.setItem('cookieConsent', was); else globalThis.localStorage.removeItem('cookieConsent');
  delete globalThis.gtag;
});

ok('coming back from checkout, sign-in or the scheduler is not a new arrival', () => {
  for (const host of ['checkout.stripe.com', 'www.paypal.com', 'accounts.google.com', 'scheduler.zoom.us']) {
    assert(browser.isPassThrough(host.replace(/^www\./, '')), host);
    const a = browser.readArrival({ search: '', pathname: '/thank-you' }, `https://${host}/c/pay/abc`);
    assert.strictEqual(a.referrer, '', `${host} was kept as the referring site`);
    assert.strictEqual(channelOf(cleanAttribution(a)), 'Direct');
  }
  // A real referring site is still kept, and a look-alike host is not excused.
  assert.strictEqual(browser.readArrival({ search: '', pathname: '/' }, 'https://www.linkedin.com/feed').referrer, 'linkedin.com');
  assert(!browser.isPassThrough('notstripe.com') && !browser.isPassThrough('stripe.com.evil.io'));
});

// ── No form is a blind spot ──────────────────────────────────────────────
console.log('attribution: every lead form sends it');

const jsDir = path.join(ROOT, 'public', 'js');
const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js') && fs.statSync(path.join(jsDir, f)).isFile());
const leadCallers = jsFiles.filter((f) => f !== 'lead-submit.js')
  .filter((f) => /['"]submitLeadForm['"]/.test(fs.readFileSync(path.join(jsDir, f), 'utf8')));

ok('no page calls submitLeadForm directly; they all go through sendLead', () => {
  assert.deepStrictEqual(leadCallers, [], 'these send a lead with no source: ' + leadCallers.join(', '));
  const users = jsFiles.filter((f) => /sendLead\(functions\)\(/.test(fs.readFileSync(path.join(jsDir, f), 'utf8')));
  assert(users.length >= 12, 'only ' + users.length + ' forms use sendLead');
});

ok('sendLead adds the source and reports the lead only after it saved', () => {
  const s = read('public/js/lead-submit.js');
  assert(/submitLeadForm'\)\(\{ \.\.\.payload, attribution: leadAttribution\(\) \}\)/.test(s));
  assert(s.indexOf('await httpsCallable') < s.indexOf('trackLead(payload.formType)'), 'analytics is told before the lead is saved');
});

ok('assessments send it too', () => {
  assert(/utm: utm\(\),\n\s+attribution: leadAttribution\(\)/.test(read('public/js/assessment-page.js')));
  assert(/attribution: cleanAttribution\(data\.attribution\) \|\| cleanAttribution\(utm\)/.test(src), 'the server drops it');
});

ok('every page with a lead form, and the pages ads land on, record the arrival', () => {
  const pages = ['index', 'corporate', 'speaking', 'join', 'contact-us', 'book-a-call', 'webinar', 'financial-services',
    'assessment', 'assessments', 'focus-tax-calculator', 'goal-planning', 'read', 'book', 'book-bonus', 'beta', 'about', 'programs', 'be-the-one'];
  const missing = pages.filter((p) => !read(`public/${p}.html`).includes('<script type="module" src="/js/attribution.js"></script>'));
  assert.deepStrictEqual(missing, []);
});

ok('the pixel still loads only after a visitor accepts, on the pages that ask', () => {
  const banner = read('public/js/consent-banner.js');
  assert(/if \(choice === 'accepted'\) loadMetaPixel\(\);/.test(banner));
  assert(/if \(!META_PIXEL_ID \|\| window\.fbq\) return;/.test(banner), 'a blank pixel id must load nothing');
  const lead = ['corporate', 'speaking', 'join', 'contact-us', 'book-a-call', 'webinar', 'financial-services', 'be-the-one'];
  const none = lead.filter((p) => !read(`public/${p}.html`).includes('/js/consent-banner.js'));
  assert.deepStrictEqual(none, [], 'a lead page never asks, so the pixel can never see its leads');
});

// ── The first touch is written once ──────────────────────────────────────
console.log('attribution: the first touch on a contact');

ok('the lead form cleans what it was sent, records it, and tells the owner', () => {
  const i = src.indexOf('exports.submitLeadForm');
  const fn = src.slice(i, src.indexOf('\nexports.', i + 10));
  assert(/const attribution = cleanAttribution\(data\.attribution\);/.test(fn));
  assert(/await recordFirstTouch\(ref, attribution\);/.test(fn));
  assert(/'Came from': describeAttribution\(attribution\)/.test(fn));
  assert(!/data\.attribution[^)]/.test(fn.replace('cleanAttribution(data.attribution)', '')), 'the raw value is used somewhere uncleaned');
});

ok('a contact that has one keeps it, and "Direct" never fills an older contact\'s gap', () => {
  const i = src.indexOf('async function recordFirstTouch(');
  const fn = src.slice(i, src.indexOf('\n}\n', i));
  assert(/if \(have\.attribution\) return false;/.test(fn));
  assert(/const saysNothing = channelOf\(attribution\) === 'Direct';/.test(fn));
  assert(/if \(saysNothing && !\(made && nowMs - made < FIRST_TOUCH_FRESH_MS\)\) return false;/.test(fn));
  assert(/merge: true/.test(fn));
  // One transaction: two forms a moment apart cannot both write it.
  assert(/runTransaction\(async \(tx\) => \{\s*\n\s*const cur = await tx\.get\(ref\);/.test(fn), 'the read is outside the transaction');
  assert(/tx\.set\(ref, \{/.test(fn) && !/await ref\.set\(/.test(fn), 'the write is outside the transaction');
});

// ── Hot leads ────────────────────────────────────────────────────────────
console.log('hot leads: who counts, and when a text goes');

const HOT_LEAD_FORMS = new Function(src.slice(src.indexOf('const HOT_LEAD_FORMS = {'), src.indexOf('};', src.indexOf('const HOT_LEAD_FORMS = {')) + 2) + ' return HOT_LEAD_FORMS;')();
const hotLeadKind = grab('hotLeadKind', { HOT_LEAD_FORMS });
const hotLeadTextSettings = grab('hotLeadTextSettings');
const hotLeadLink = grab('hotLeadLink');
const hotLeadTextBody = grab('hotLeadTextBody', { APP_BASE_URL: 'https://the1pnation.com', hotLeadLink });

ok('a request for a conversation is hot; a download or a signup is not', () => {
  assert.strictEqual(hotLeadKind('alignment-audit', {}), 'Alignment Audit request');
  assert.strictEqual(hotLeadKind('speaking', {}), 'Speaking request');
  assert.strictEqual(hotLeadKind('contact', {}), 'Contact form message');
  assert.strictEqual(hotLeadKind('focus-tax', { mode: 'team' }), 'Team Focus Tax report');
  ['newsletter', 'book-bonus', 'webinar', 'goal-planner', 'careers', 'beta', 'toString', 'constructor'].forEach((f) =>
    assert.strictEqual(hotLeadKind(f, {}), null, f + ' should not interrupt the owner'));
  assert.strictEqual(hotLeadKind('focus-tax', { mode: 'solo' }), null);
});

ok('the text is off until it is switched on AND the number is real', () => {
  assert.deepStrictEqual(hotLeadTextSettings({}), { on: false, to: '', wanted: false });
  assert.deepStrictEqual(hotLeadTextSettings(null), { on: false, to: '', wanted: false });
  assert.strictEqual(hotLeadTextSettings({ alerts: { hotLeadPhone: '+14055550100' } }).on, false, 'a saved number alone switched it on');
  assert.strictEqual(hotLeadTextSettings({ alerts: { hotLeadText: 'true', hotLeadPhone: '+14055550100' } }).on, false, 'only a real true counts');
  assert.deepStrictEqual(hotLeadTextSettings({ alerts: { hotLeadText: true, hotLeadPhone: '405-555-0100' } }), { on: false, to: '', wanted: true });
  assert.deepStrictEqual(hotLeadTextSettings({ alerts: { hotLeadText: true, hotLeadPhone: '+1 (405) 555-0100' } }), { on: true, to: '+14055550100', wanted: true });
});

ok('the text names the lead, links to their page, and fits one message', () => {
  const body = hotLeadTextBody({ kind: 'Alignment Audit request', name: 'Lead One', detail: 'Northwind Sales', contactId: 'abc 123' });
  assert.strictEqual(body, '1P hot lead: Alignment Audit request. Lead One (Northwind Sales). https://the1pnation.com/contact.html?id=abc%20123');
  assert(hotLeadTextBody({ kind: 'Speaking request', name: 'n'.repeat(400), detail: 'd'.repeat(400), contactId: 'x' }).length <= 240);
  // A lead routed to another company's CRM names it, so the link opens there.
  assert.strictEqual(hotLeadLink('abc 123'), '/contact.html?id=abc%20123');
  assert.strictEqual(hotLeadLink('abc', 'co 2'), '/contact.html?id=abc&companyId=co%202');
  assert(hotLeadTextBody({ kind: 'Insurance inquiry', name: 'Lead Two', contactId: 'abc', linkCompanyId: 'co2' }).endsWith('/contact.html?id=abc&companyId=co2'));
});

ok('the alert holds a text for quiet hours, and the test text goes only to the saved number', () => {
  const i = src.indexOf('async function alertOwnerOfHotLead(');
  const fn = src.slice(i, src.indexOf('\n}\n', i));
  assert(/if \(!text\.on\) \{ out\.text = text\.wanted \? 'no valid number' : 'off'; return out; \}/.test(fn));
  assert(fn.indexOf("smsQuietUntil(nowMs, sequenceQuietHours(company)) !== null") < fn.indexOf('await sendTelnyxSms('), 'quiet hours are checked after the send');
  const j = src.indexOf('exports.testHotLeadText');
  const t = src.slice(j, src.indexOf('\n});', j));
  assert(/await assertCompanyAdmin\(db, companyId, request\);/.test(t), 'anyone could send the test');
  assert(/rateLimitCaller/.test(t));
  assert(!/request\.data[^;]*\b(to|phone)\b/.test(t), 'the test text can be aimed at a number passed in');
});

ok('the settings card will not switch the text on without a number', async () => {
  const s = read('public/js/crm-settings.js');
  assert(/if \(on && !phone\) \{\n\s+st\.textContent = 'Add a mobile number before switching the text on\.';/.test(s));
  const crm = read('public/js/crm.js');
  const i = crm.indexOf('export function normalizeAlertPhone(');
  const normalize = new Function(crm.slice(i, crm.indexOf('\n}\n', i) + 2).replace('export ', '') + ' return normalizeAlertPhone;')();
  assert.strictEqual(normalize('(405) 555-0100'), '+14055550100');
  assert.strictEqual(normalize('1 405 555 0100'), '+14055550100');
  assert.strictEqual(normalize('+44 20 7946 0958'), '+442079460958');
  assert.strictEqual(normalize('555-0100'), '');
  assert.strictEqual(normalize(''), '');
});

ok('the bell names a hot lead instead of saying someone "did something"', () => {
  const t = read('public/js/topbar.js');
  assert(/hot_lead/.test(t) && /license_renewal/.test(t));
});

console.log(`\n${passed} passed` + (process.exitCode ? ', with failures' : ''));
