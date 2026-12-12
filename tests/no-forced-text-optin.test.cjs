// No form on the site may force, bundle or imply consent to text messages.
//
// consent-labels.test.cjs holds the three declared opt-in pages to the exact
// wording in the 10DLC filing. This test is the other half: it walks every
// page and script under public/ and fails if text-message consent shows up
// anywhere it was not declared, or in a shape a carrier rejects:
//   1. a text consent box that is required or ticked for the visitor;
//   2. text wording on a checkbox outside the declared pages;
//   3. one box that covers texts together with email or calls (bundled);
//   4. a sentence that makes sending a form count as agreeing to texts;
//   5. a script that refuses to send a form until a text box is ticked.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', 'public');

let fails = 0;
const t = (name, cond, detail) => {
  console.log((cond ? 'OK   ' : 'FAIL ') + name + (cond || !detail ? '' : '\n       ' + detail));
  if (!cond) fails++;
};

// Every page and script the site serves, except third-party code.
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(full); continue; }
    if (/\.(html|js)$/.test(e.name)) files.push(path.relative(root, full).split(path.sep).join('/'));
  }
})(root);

// The pages the campaign filing declares as text opt-in points. Each shows
// two separate boxes, held word for word by consent-labels.test.cjs.
const DECLARED = new Set(['webinar.html', 'corporate.html', 'financial-services.html', 'js/consent-labels.js']);

// The Academy sign-up, behind a login. Its one optional box covers calls,
// texts and email together. The server stores it as marketing consent only,
// never as text consent, so ticking it cannot switch texts on. Its wording is
// the owner's to change, so it is pinned here rather than rewritten: this
// test fails if the box becomes required or ticked, or if a second page
// copies the pattern.
const BUNDLED_PENDING = new Set(['onboarding.html']);

// Staff screens. A box here is an admin recording or filtering consent for a
// contact, not a visitor giving it, so text wording is expected.
const STAFF = /^js\/(crm[a-z-]*|contact-page|hand-sales-console|sequences-page|dialer-page|campaigns?|opportunities|recruiting[a-z-]*|calendar|manage-[a-z-]+|owner[a-z-]*|admin[a-z-]*|beta-admin|certification-admin|class-admin)\.js$|^(crm[a-z-]*|admin|owner|campaigns|sequences|opportunities|recruiting|class-admin|certification-admin|manage-[a-z-]+|chatbot-kb)\.html$/;

const TEXT_WORDS = /\bSMS\b|\btext messages?\b|\btexts\b|\btext (me|you|us)\b|\bby text\b/i;
const OTHER_CHANNEL = /\bemails?\b|\bcalls?\b/i;
const plain = (s) => s.replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// Every checkbox with the words a person reads beside it. Covers a label
// that wraps its input, a label tied to it by for="", and the styled
// role="checkbox" toggle some pages use.
function checkboxes(src) {
  const out = [];
  for (const m of src.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
    const attrs = m[1], body = m[2];
    const inner = body.match(/<input\b[^>]*type="checkbox"[^>]*>/) || body.match(/<[a-z]+\b[^>]*role="checkbox"[^>]*>/);
    if (inner) { out.push({ input: inner[0], text: plain(body) }); continue; }
    const forId = (attrs.match(/\bfor="([^"]+)"/) || [])[1];
    if (!forId) continue;
    const tied = src.match(new RegExp(`<input\\b[^>]*\\bid="${forId.replace(/[^\w-]/g, '')}"[^>]*>`));
    if (tied && /type="checkbox"/.test(tied[0])) out.push({ input: tied[0], text: plain(body) });
  }
  return out;
}
// `checked` or `required` written as a fixed attribute. A staff screen that
// fills a box from saved data writes it inside ${...}, which is not a default.
const fixedAttr = (input, name) => new RegExp(`\\b${name}\\b`).test(input.replace(/\$\{[^}]*\}/g, '').replace(/aria-[a-z]+="[^"]*"/g, ''));

let boxes = 0, textBoxes = 0;
const undeclared = [], forced = [], bundled = [], seenBundled = new Set();
for (const rel of files) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  for (const { input, text } of checkboxes(src)) {
    boxes++;
    if (!TEXT_WORDS.test(text)) continue;
    if (STAFF.test(rel)) continue;
    textBoxes++;
    const where = `${rel}: "${text.slice(0, 110)}"`;
    if (fixedAttr(input, 'required') || fixedAttr(input, 'checked') || /aria-checked="true"/.test(input)) forced.push(where);
    if (!DECLARED.has(rel) && !BUNDLED_PENDING.has(rel)) undeclared.push(where);
    if (OTHER_CHANNEL.test(text)) {
      if (BUNDLED_PENDING.has(rel)) seenBundled.add(rel); else bundled.push(where);
    }
  }
}
t(`walked ${files.length} pages and scripts, ${boxes} checkboxes`, files.length > 100 && boxes > 20);
t('no text consent box is required or ticked for the visitor', forced.length === 0, forced.join('\n       '));
t(`text wording appears on a checkbox only on the declared opt-in pages (${textBoxes} found)`, undeclared.length === 0, undeclared.join('\n       '));
t('no box bundles texts with email or calls, outside the one pinned below', bundled.length === 0, bundled.join('\n       '));

// The declared pages: both boxes are real, optional and unticked, and the
// phone field beside them is optional.
for (const [page, ids, phoneId] of [
  ['webinar.html', ['c1', 'c2'], null],
  ['corporate.html', ['a-sms', 'a-mkt'], 'a-phone'],
  ['financial-services.html', ['bk-sms', 'bk-mkt'], 'bk-phone']
]) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  for (const id of ids) {
    const input = (html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`)) || [''])[0];
    t(`/${page}: #${id} is an optional, unticked checkbox`,
      /type="checkbox"/.test(input) && !/\brequired\b/.test(input) && !/\bchecked\b/.test(input), input || 'not found');
  }
  if (phoneId) {
    const phone = (html.match(new RegExp(`<input[^>]*id="${phoneId}"[^>]*>`)) || [''])[0];
    t(`/${page}: the phone field is optional`, !!phone && !/\brequired\b/.test(phone), phone || 'not found');
  }
}

// The Academy box, pinned as it is today.
{
  const html = fs.readFileSync(path.join(root, 'onboarding.html'), 'utf8');
  const input = (html.match(/<input[^>]*id="consent"[^>]*>/) || [''])[0];
  t('/onboarding.html: the Academy box is optional and unticked',
    /type="checkbox"/.test(input) && !/\brequired\b/.test(input) && !/\bchecked\b/.test(input), input || 'not found');
  t('/onboarding.html: is the only page with a bundled box', seenBundled.size <= 1);
  t('/onboarding.html: the page never refuses to continue over the box',
    !/\$\('consent'\)\.checked\s*\)\s*(return|\{)|!\s*payload\.marketingConsent/.test(html));
  t('/onboarding.html: the box is sent as marketing consent, not text consent',
    /marketingConsent: \$\('consent'\)\.checked/.test(html) && !/smsConsent|consents\s*:/.test(html));
}

// 4. Sending a form must never count as agreeing to texts. Only ticking a
// box does. /privacy and /terms describe the programme and are held to the
// filing separately, so they are not scanned here.
const implied = [];
const IMPLIED = /by (submitting|providing|entering|clicking|signing up|registering|continuing|creating)[^.<]{0,200}(\bSMS\b|\btext messages?\b|\btexts\b)/i;
for (const rel of files) {
  if (rel === 'privacy.html' || rel === 'terms.html') continue;
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  const m = plain(src).match(IMPLIED);
  if (m) implied.push(`${rel}: "${m[0].slice(0, 140)}"`);
}
t('no page says that sending a form means agreeing to texts', implied.length === 0, implied.join('\n       '));

// 5. No script may hold a form back until a text box is ticked. The one
// allowed check runs the other way: a ticked text box needs a phone number.
const gated = [];
for (const rel of files) {
  if (STAFF.test(rel)) continue;
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  for (const id of ['c1', 'c2', 'a-sms', 'a-mkt', 'bk-sms', 'bk-mkt']) {
    const re = new RegExp(`if\\s*\\(\\s*!\\s*(\\$|document\\.getElementById)\\(['"]${id}['"]\\)\\.checked`);
    if (re.test(src)) gated.push(`${rel}: blocks unless #${id} is ticked`);
  }
  if (/if\s*\(\s*!\s*(smsConsent|consents\.sms|consents\.marketing)\s*\)\s*(\{\s*)?(return|throw|show)/.test(src)) gated.push(`${rel}: blocks unless text consent is given`);
}
t('no script holds a form back until a text box is ticked', gated.length === 0, gated.join('\n       '));

// The three boxes this test was written to fix stay email-only, and the one
// required box on a form with a phone field says email, not "updates".
{
  const upcoming = fs.readFileSync(path.join(root, 'upcoming.html'), 'utf8');
  const interest = fs.readFileSync(path.join(root, 'js', 'product-interest.js'), 'utf8');
  const events = fs.readFileSync(path.join(root, 'js', 'events-page.js'), 'utf8');
  t('/upcoming early access box is email only', /id="ea-consent" \/> Email me about new releases</.test(upcoming));
  t('product waitlist box is email only', /id="i-consent" \/> Email me updates about this</.test(interest));
  t('event registration box names email, and its phone field is marked optional',
    /agree to receive emails about it from The One Percent Nation\./.test(events) && /for="c-reg-phone">Phone \(optional\)</.test(events));
}

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
