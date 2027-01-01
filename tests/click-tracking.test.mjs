// Click reporting to Google Analytics, against the shipped source.
//
// Six things have to stay true:
//   - a press on a button or a link inside the site is described by its
//     label, where it sits, what kind of thing it is and where it leads;
//   - a link that leaves the site, or a link to a file, is left to
//     Analytics' own Enhanced measurement, so nothing is counted twice;
//   - nothing a visitor typed, and no address, token or long number, is
//     ever part of what is sent;
//   - member and admin pages are never reported;
//   - every public page gets it from the one shared file, with no tag of
//     its own, and a visitor who declined cookies is not reported;
//   - the events the site already sends keep their names.
//
// Run: node tests/click-tracking.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { loadPure } from './_load-pure.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const {
  EVENT_NAME, CLICKABLE, PRIVATE_PAGES, isPrivatePage, cleanLabel, destination, labelOf, areaOf, describeClick
} = await loadPure('click-tracking.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

// ── A page small enough to read: just what the code asks of an element ───
function matchesOne(el, sel) {
  const m = /^([a-z0-9]+)?((?:[#.][\w-]+|\[[^\]]+\])*)$/i.exec(sel.trim());
  if (!m) throw new Error('selector not supported by the test page: ' + sel);
  if (m[1] && el.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
  for (const part of m[2].match(/[#.][\w-]+|\[[^\]]+\]/g) || []) {
    if (part[0] === '#') { if (el.attrs.id !== part.slice(1)) return false; continue; }
    if (part[0] === '.') { if (!String(el.attrs.class || '').split(/\s+/).includes(part.slice(1))) return false; continue; }
    const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (!(a[1] in el.attrs)) return false;
    if (a[2] !== undefined && el.attrs[a[1]] !== a[2]) return false;
  }
  return true;
}
const matches = (el, selector) => selector.split(',').some((s) => matchesOne(el, s));

function h(tagName, attrs = {}, ...children) {
  const el = {
    nodeType: 1, tagName: tagName.toUpperCase(), attrs, parent: null, children: [],
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    closest(sel) { for (let e = this; e; e = e.parent) if (matches(e, sel)) return e; return null; },
    querySelector(sel) {
      for (const c of this.children) {
        if (typeof c === 'string') continue;
        if (matches(c, sel)) return c;
        const deep = c.querySelector(sel);
        if (deep) return deep;
      }
      return null;
    },
    get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  };
  for (const c of children) { el.children.push(c); if (typeof c !== 'string') c.parent = el; }
  return el;
}
const at = (p) => new URL('https://the1pnation.com' + p);
const HOME = at('/');

// ── What a press is called ────────────────────────────────────────────────
console.log('click tracking: what is sent');

ok('a link in the top menu says its label, that it is in the nav, and where it leads', () => {
  const link = h('a', { href: '/book-a-call', class: 'btn-cta-nav' }, 'Book a Call');
  h('header', { class: 'nav', id: 'nav' }, h('div', {}, link));
  assert.deepStrictEqual(describeClick(link, HOME), {
    link_url: '/book-a-call', button_text: 'Book a Call', button_area: 'nav', click_type: 'link'
  });
});

ok('a press on something inside the button still counts as the button', () => {
  const arrow = h('span', { class: 'arr' }, '→');
  const link = h('a', { href: '/assessments/alignment-scorecard' }, 'Take the free 5-minute assessment ', arrow);
  h('section', { id: 'hero' }, link);
  const sent = describeClick(arrow, HOME);
  assert.strictEqual(sent.button_text, 'Take the free 5-minute assessment', 'the trailing arrow is not part of the name');
  assert.strictEqual(sent.button_area, 'hero');
  assert.strictEqual(sent.link_url, '/assessments/alignment-scorecard');
});

ok('the same label in two places can be told apart', () => {
  const top = h('a', { href: '/login' }, 'Member Portal');
  h('nav', {}, top);
  const bottom = h('a', { href: '/login' }, 'Member Portal');
  h('footer', {}, h('nav', {}, bottom));
  const middle = h('a', { href: '/login' }, 'Member Portal');
  h('main', {}, middle);
  assert.strictEqual(describeClick(top, HOME).button_area, 'nav');
  assert.strictEqual(describeClick(bottom, HOME).button_area, 'footer', 'a menu inside the footer is the footer');
  assert.strictEqual(describeClick(middle, HOME).button_area, 'main');
});

ok('a button with no words uses its accessible name, and its id comes along', () => {
  const burger = h('button', { id: 'burger', type: 'button', 'aria-label': 'Open menu' }, h('span'), h('span'));
  h('header', {}, burger);
  assert.deepStrictEqual(describeClick(burger, HOME), {
    button_text: 'Open menu', button_area: 'nav', click_type: 'button', button_id: 'burger'
  });
});

ok('a submit button is a submit, named by its label and never by the form', () => {
  const submit = h('button', { class: 'btn btn-red', type: 'submit' }, 'Subscribe');
  const field = h('input', { id: 'nl-email', type: 'email', value: 'someone@example.com' });
  h('footer', {}, h('form', { id: 'nl-form' }, field, submit));
  const sent = describeClick(submit, HOME);
  assert.strictEqual(sent.click_type, 'submit');
  assert.strictEqual(sent.button_text, 'Subscribe');
  assert(!JSON.stringify(sent).includes('example.com'), 'a typed address was sent');
  assert.strictEqual(describeClick(field, HOME), null, 'a click into a field is not a button press');
});

ok('a card that is one big link is named by its heading', () => {
  const card = h('a', { href: '/book?program=mindset-reset' },
    h('h3', {}, 'Mindset Reset'), h('p', {}, 'A long description that nobody wants in a report.'));
  h('section', { id: 'programs' }, card);
  const sent = describeClick(card, HOME);
  assert.strictEqual(sent.button_text, 'Mindset Reset');
  assert.strictEqual(sent.link_url, '/book?program=mindset-reset', 'the tag that says which program is kept');
});

ok('a picture link falls back to the picture\'s description, and a bare one still counts', () => {
  const pic = h('a', { href: '/books' }, h('img', { alt: 'I CAN\'T book cover', src: '/x.jpg' }));
  assert.strictEqual(describeClick(pic, HOME).button_text, 'I CAN\'T book cover');
  assert.strictEqual(describeClick(h('a', { href: '/books' }), HOME).button_text, '(no label)');
  const cover = h('a', { href: '/clc', class: 'card-link' });
  h('article', {}, cover, h('div', {}, h('h4', {}, 'Get certified.')));
  assert.strictEqual(describeClick(cover, HOME).button_text, 'Get certified.', 'an empty link over a card is named by the card');
});

ok('data-click-name and data-click-area name a button and a region by hand', () => {
  const b = h('button', { 'data-click-name': 'Hero video play' }, '▶');
  h('div', { 'data-click-area': 'founder-story' }, b);
  const sent = describeClick(b, HOME);
  assert.strictEqual(sent.button_text, 'Hero video play');
  assert.strictEqual(sent.button_area, 'founder-story');
});

ok('a pop-up is reported as a pop-up', () => {
  const b = h('button', {}, 'See my results');
  h('div', { role: 'dialog' }, b);
  assert.strictEqual(describeClick(b, HOME).button_area, 'popup');
});

ok('an email or phone link is counted without the address or the number', () => {
  const mail = h('a', { href: 'mailto:hello@the1pnation.com' }, 'hello@the1pnation.com');
  const phone = h('a', { href: 'tel:+14055550123' }, 'Call (405) 555-0123');
  const a = describeClick(mail, HOME);
  const b = describeClick(phone, HOME);
  assert.deepStrictEqual(a, { button_text: '[email]', button_area: 'main', click_type: 'email' });
  assert.deepStrictEqual(b, { button_text: 'Call [number]', button_area: 'main', click_type: 'phone' });
});

// ── What is left to Analytics itself ──────────────────────────────────────
console.log('click tracking: nothing is counted twice');

ok('a link that leaves the site is not sent: Enhanced measurement counts it', () => {
  for (const href of ['https://www.facebook.com/TheOnePercentNation', 'https://onepstudio-9a3ef.web.app/', '//zoom.us/x']) {
    assert.strictEqual(describeClick(h('a', { href }, 'Out'), HOME), null, href);
  }
  assert.strictEqual(destination('https://www.the1pnation.com/books', HOME).kind, 'internal', 'www is the same site');
  assert.strictEqual(destination('https://the1pnation.com/books', at('/')).url, '/books');
});

ok('a link to a file is not sent: Enhanced measurement counts the download', () => {
  for (const href of ['/books/i-cant-preview.pdf', '/assets/i-cant-book.mp4', '/files/workbook.docx']) {
    assert.strictEqual(describeClick(h('a', { href }, 'Download'), HOME), null, href);
  }
});

ok('the event has its own name, so it cannot collide with Analytics\' click event', () => {
  assert.strictEqual(EVENT_NAME, 'button_click');
  assert(EVENT_NAME.length <= 40);
});

// ── Nothing personal ──────────────────────────────────────────────────────
console.log('click tracking: nothing personal is sent');

ok('only the tags that name a thing survive in a link; tokens and addresses do not', () => {
  assert.strictEqual(destination('/login?next=%2Freads%2Fmoney-notes', HOME).url, '/login');
  assert.strictEqual(destination('/sign?token=abc123&email=a@b.co', HOME).url, '/sign');
  assert.strictEqual(destination('/read?book=i-cant-preview', HOME).url, '/read?book=i-cant-preview');
  assert.strictEqual(destination('/join?role=life-insurance#team-financial', HOME).url, '/join?role=life-insurance#team-financial');
  assert.strictEqual(destination('/book?program=a b@c.co', HOME).url, '/book', 'a tag whose value is not a plain slug is dropped');
  assert.strictEqual(destination('/x#access_token=abc.def', HOME).url, '/x', 'a # that is not a section name is dropped');
  assert.strictEqual(destination('#audit', at('/corporate')).url, '/corporate#audit');
});

ok('an address or a long number inside a label is blanked; a date or a price is not', () => {
  assert.strictEqual(cleanLabel('Email  jane.doe@example.com\n now'), 'Email [email] now');
  assert.strictEqual(cleanLabel('Text 405-555-0123'), 'Text [number]');
  assert.strictEqual(cleanLabel('Join for $1,997'), 'Join for $1,997');
  assert.strictEqual(cleanLabel('12 - 14 weeks'), '12 - 14 weeks');
  assert.strictEqual(cleanLabel('January 8, 2027 at 6:00 PM'), 'January 8, 2027 at 6:00 PM');
  assert.strictEqual(cleanLabel('x'.repeat(300)).length, 100, 'Analytics keeps 100 characters');
});

ok('the signed-in name chip is reported as the account menu, with no name, id or link', () => {
  const link = h('a', { class: 'user-chip-link', id: 'u-123', href: '/profile?uid=abc' }, 'Jane Doe');
  h('div', { class: 'user-chip', id: 'user-chip' }, link);
  assert.deepStrictEqual(describeClick(link, at('/book-a-call')), {
    button_text: 'Account menu', button_area: 'main', click_type: 'link'
  });
});

ok('a press inside a chat conversation is counted as a chat message and nothing in it is read', () => {
  const link = h('a', { id: 'm-9', href: '/courses?course=the-focus-tax' }, 'Something a person typed');
  h('div', { role: 'dialog', 'aria-label': '1PN' }, h('div', { role: 'log', id: 'opn-msgs' }, link));
  assert.deepStrictEqual(describeClick(link, HOME), {
    button_text: 'Chat message', button_area: 'popup', click_type: 'link'
  });
  const open = h('button', { id: 'opn-fab', 'aria-label': 'Open course advisor' });
  assert.strictEqual(describeClick(open, HOME).button_text, 'Open course advisor', 'the chat\'s own buttons keep their names');
});

ok('the value of a field is never read, only the label of a button', () => {
  const src = read('public/js/click-tracking.js');
  assert(!/\.value\b/.test(src), 'the source reads a .value');
  const go = h('input', { type: 'submit', value: 'Send my request' });
  assert.strictEqual(describeClick(go, HOME).button_text, 'Send my request');
  assert.strictEqual(describeClick(h('input', { type: 'text', value: 'typed words' }), HOME), null);
  assert.strictEqual(describeClick(h('textarea', {}, 'typed words'), HOME), null);
});

ok('an element can opt out, the cookie banner is not reported, and a disabled button is not a press', () => {
  const off = h('button', {}, 'Private thing');
  h('div', { 'data-click-off': '' }, off);
  assert.strictEqual(describeClick(off, HOME), null);
  const accept = h('button', { type: 'button' }, 'Accept');
  h('div', { role: 'dialog', 'aria-label': 'Cookie consent' }, h('div', {}, accept));
  assert.strictEqual(describeClick(accept, HOME), null);
  assert.strictEqual(describeClick(h('button', { 'aria-disabled': 'true' }, 'Wait'), HOME), null);
  assert.strictEqual(describeClick(h('p', {}, 'Just words'), HOME), null, 'plain text is not a button');
});

// ── Member and admin pages ────────────────────────────────────────────────
console.log('click tracking: member and admin pages stay out');

ok('the CRM, the dashboards and the other signed-in pages are never described', () => {
  const b = () => h('a', { href: '/crm' }, 'Open contact');
  for (const p of ['/crm', '/crm.html', '/crm-dashboard', '/dashboard', '/sequences', '/admin', '/manage-courses',
    '/campaigns', '/community', '/course', '/plan', '/affiliate', '/owner', '/profile', '/dialer']) {
    assert.strictEqual(isPrivatePage(p), true, p);
    assert.strictEqual(describeClick(b(), at(p)), null, p);
  }
});

ok('public pages with similar names are still reported', () => {
  for (const p of ['/', '/courses', '/plan-build', '/assessments/alignment-scorecard', '/book-a-call', '/financial-services',
    '/join', '/books', '/membership', '/webinar', '/follow', '/start', '/reads/money-notes', '/login']) {
    assert.strictEqual(isPrivatePage(p), false, p);
  }
});

ok('no page on the private list loads the shared file, apart from the affiliate dashboard the list exists for', () => {
  const loads = PRIVATE_PAGES.filter((p) => fs.existsSync(path.join(ROOT, 'public', p + '.html'))
    && read(`public/${p}.html`).includes('/js/attribution.js'));
  assert.deepStrictEqual(loads, ['affiliate']);
  const crm = fs.readdirSync(path.join(ROOT, 'public')).filter((f) => /^(crm|manage-).*\.html$/.test(f));
  assert(crm.length > 0);
  for (const f of crm) assert(!read('public/' + f).includes('/js/attribution.js'), f + ' loads the public file');
});

// ── How it reaches the pages ──────────────────────────────────────────────
console.log('click tracking: how it reaches the pages');

ok('the shared file every public page loads is what switches it on', () => {
  assert(/^import '\.\/click-tracking\.js';$/m.test(read('public/js/attribution.js')));
});

ok('the pages asked for all load the shared file and the Analytics tag', () => {
  const pages = ['index', 'start', 'corporate', 'about', 'assessments', 'assessment', 'book-a-call', 'financial-services',
    'join', 'books', 'book', 'membership', 'webinar', 'follow', 'free-tools', 'programs', 'speaking', 'contact-us'];
  for (const p of pages) {
    const html = read(`public/${p}.html`);
    assert(html.includes('<script type="module" src="/js/attribution.js"></script>'), p + ' does not load the shared file');
    assert(html.includes('gtag/js?id=G-'), p + ' has no Analytics tag');
  }
});

ok('it listens once, early, and sends through the tag the pages already have', () => {
  const src = read('public/js/click-tracking.js');
  assert(/addEventListener\('click', onClick, true\)/.test(src), 'a page script that stops a click would hide it');
  assert(/window\.gtag\('event', EVENT_NAME, params\)/.test(src));
  assert(/window\.__1pClickTracking/.test(src), 'two pages scripts importing it would count twice');
  assert(!/preventDefault|stopPropagation/.test(src), 'it must never hold up a click');
});

ok('a visitor who declined cookies is not reported, and the test panel sends nothing', () => {
  const src = read('public/js/click-tracking.js');
  const send = src.indexOf("window.gtag('event', EVENT_NAME, params)");
  const gate = src.lastIndexOf('if (declined()) return;', send);
  const test = src.lastIndexOf('if (testing) { showTest(line(params)); return; }', send);
  assert(gate > 0 && test > 0 && test < gate && gate < send);
  assert((src.match(/gtag\(/g) || []).length === 1, 'there is one place that sends, and it is behind both checks');
});

ok('every kind of thing that can be pressed is covered', () => {
  for (const s of ['a[href]', 'button', '[role="button"]', 'input[type="submit"]', 'summary']) assert(CLICKABLE.includes(s), s);
  assert.strictEqual(labelOf(h('summary', {}, 'What does it cost?')), 'What does it cost?');
  assert.strictEqual(areaOf(h('a', {})), 'main');
});

// ── The events the site already sends ─────────────────────────────────────
console.log('click tracking: the existing events are untouched');

ok('the named events the pages send today are all still there', () => {
  const all = fs.readdirSync(path.join(ROOT, 'public', 'js')).filter((f) => f.endsWith('.js'))
    .map((f) => read('public/js/' + f)).join('\n');
  for (const name of ['generate_lead', 'priority_lead', 'sign_up', 'assessment_library_view', 'event_registration']) {
    assert(all.includes(`'${name}'`), name + ' is gone');
  }
  for (const name of ['assessment_view', 'assessment_start', 'assessment_complete', 'assessment_link_click', 'plan_build_start']) {
    assert(all.includes(name), name + ' is gone');
  }
});

console.log(`\n${passed} passed`);
