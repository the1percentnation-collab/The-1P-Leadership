// click-tracking.js: tells Google Analytics which button or link a visitor
// clicked, on which page, so a report can answer "how many people pressed
// Book a Call, and from where".
//
// Loaded on every public page through js/attribution.js (one import there,
// no tag to add to a page). One listener on the document sends one event:
//
//   button_click
//     button_text   the label on the button or link ("Book a Call")
//     button_area   where on the page it sits: nav, footer, popup, a
//                   section's id ("hero", "audit"), or main
//     click_type    link | button | submit | email | phone
//     link_url      where a link leads inside the site ("/book-a-call")
//     button_id     the element's id, when it has one
//
// The page itself needs no parameter: Analytics records the page address
// with every event.
//
// What is left alone, on purpose:
//   - Links that leave the site and links to files. Analytics' own Enhanced
//     measurement already counts those as `click` and `file_download`;
//     sending them again here would count them twice.
//   - Member and admin pages (the CRM, dashboards, course player and the
//     rest of PRIVATE_PAGES). They do not load this file, and the list is a
//     second lock in case one ever does.
//   - Anything a visitor typed. Only the label the page itself shows on a
//     button or link is read: never a field's value. The signed-in name
//     chip is reported as "Account menu" and anything inside a chat
//     conversation as "Chat message", with no label, link or id. An email
//     address or a long number inside a label is blanked before it is sent.
//   - A visitor who declined cookies on the consent banner.
//   - Anything inside an element marked data-click-off.
//
// To name a button something other than its label, give it
// data-click-name="...". To name a region, give it data-click-area="...".
//
// To see what would be sent without sending it, open any public page with
// ?clicktest=1. A small panel lists each click as it is read, and stays on
// from page to page in that tab until ?clicktest=0 or the tab closes.
// Nothing reaches Analytics while the panel is on.
//
// A click is never slowed or stopped by this file, and nothing that goes
// wrong in it can break a page.

export const EVENT_NAME = 'button_click';
const MAX = 100;          // Analytics keeps 100 characters of a value
const TEST_KEY = '1p-clicktest';
const TEST_LOG_KEY = '1p-clicktest-log';

// What counts as something to press.
export const CLICKABLE = 'a[href], button, [role="button"], input[type="submit"], input[type="button"], summary, [data-click-name]';

// First part of the address of pages that are never reported.
export const PRIVATE_PAGES = [
  'admin', 'affiliate', 'agreements', 'beta-admin', 'bug-reports', 'calendar', 'campaigns',
  'certificate', 'certification-admin', 'chatbot-kb', 'class-admin', 'commit', 'community',
  'conversations', 'course', 'dashboard', 'dialer', 'invite', 'invoice', 'library', 'members',
  'onboarding', 'opportunities', 'owner', 'plan', 'profile', 'recruiting', 'review',
  'scorecards', 'sequences', 'sign', 'tasks'
];
const PRIVATE_PREFIXES = ['crm', 'manage-'];

// The query tags that say which thing a link is for. Every other tag is
// dropped, so a token or an address in a link never reaches Analytics.
const KEEP_QUERY = ['book', 'program', 'course', 'role', 'source'];
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

// The file types Enhanced measurement counts as a download.
const DOWNLOAD = /\.(pdf|xlsx?|docx?|txt|rtf|csv|exe|key|pp(s|t|tx)|7z|pkg|rar|gz|zip|avi|mov|mp4|mpe?g|wmv|midi?|mp3|wav|wma)$/i;

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}/g;
const LONG_NUMBER = /[+(]{0,2}\d[\d\s().-]{5,}\d/g;

/** true for a member or admin page, which is never reported. */
export function isPrivatePage(pathname) {
  const first = String(pathname || '/').split('/').filter(Boolean)[0] || '';
  const name = first.replace(/\.html$/i, '').toLowerCase();
  if (PRIVATE_PAGES.includes(name)) return true;
  return PRIVATE_PREFIXES.some((p) => name.startsWith(p));
}

/** A label made safe to send: one line, no address, no long number. */
export function cleanLabel(raw) {
  let s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  s = s.replace(EMAIL, '[email]');
  // A phone or account number has seven digits or more; a date or a price does not.
  s = s.replace(LONG_NUMBER, (m) => (m.replace(/\D/g, '').length >= 7 ? '[number]' : m));
  s = s.replace(/\s*(→|->|»|›|←)\s*$/u, '').replace(/^\s*(←|‹|«)\s*/u, '').trim();
  return s.slice(0, MAX);
}

const bareHost = (h) => String(h || '').replace(/^www\./, '').toLowerCase();

function sameSite(a, b) {
  a = bareHost(a); b = bareHost(b);
  return a === b || a.endsWith('.' + b) || b.endsWith('.' + a);
}

/**
 * Where a link leads, as far as a report should know.
 * kind: internal | outbound | download | email | phone | none
 * url:  for an internal link only: its path, the few query tags that name
 *       the thing, and its #section.
 */
export function destination(href, loc) {
  const raw = String(href == null ? '' : href).trim();
  if (!raw) return { kind: 'none', url: '' };
  if (/^mailto:/i.test(raw)) return { kind: 'email', url: '' };
  if (/^(tel|sms):/i.test(raw)) return { kind: 'phone', url: '' };
  let u;
  try { u = new URL(raw, loc.href); } catch (e) { return { kind: 'none', url: '' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'none', url: '' };
  if (!sameSite(u.hostname, loc.hostname)) return { kind: 'outbound', url: '' };
  if (DOWNLOAD.test(u.pathname)) return { kind: 'download', url: '' };

  const keep = [];
  for (const key of KEEP_QUERY) {
    const v = u.searchParams.get(key);
    if (v && SLUG.test(v)) keep.push(key + '=' + v);
  }
  const hash = /^#[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(u.hash) ? u.hash : '';
  const url = (u.pathname || '/') + (keep.length ? '?' + keep.join('&') : '') + hash;
  return { kind: 'internal', url: url.slice(0, MAX) };
}

// Regions whose words can come from a person, not from the page. A press
// inside one is counted under a fixed name, and nothing in it is read.
const PERSONAL = [
  ['.user-chip, #user-chip', 'Account menu'],
  ['[role="log"]', 'Chat message']
];

const attr = (el, name) => (el && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null) || '';
const up = (el, selector) => { try { return el && typeof el.closest === 'function' ? el.closest(selector) : null; } catch (e) { return null; } };
const tag = (el) => String((el && el.tagName) || '').toLowerCase();

/** The fixed name for a press inside a personal region, or ''. */
function personalName(el) {
  for (const [selector, name] of PERSONAL) if (up(el, selector)) return name;
  return '';
}

/** The label a visitor saw on the thing they pressed. */
export function labelOf(el) {
  const personal = personalName(el);
  if (personal) return personal;
  const named = attr(el, 'data-click-name');
  if (named) return cleanLabel(named);
  const aria = attr(el, 'aria-label');
  if (aria) return cleanLabel(aria);
  if (tag(el) === 'input') return cleanLabel(attr(el, 'value'));
  let heading = null;
  try { heading = typeof el.querySelector === 'function' ? el.querySelector('h1, h2, h3, h4, h5, h6') : null; } catch (e) { /* none */ }
  const text = cleanLabel(heading ? heading.textContent : el.textContent);
  if (text) return text;
  const title = attr(el, 'title');
  if (title) return cleanLabel(title);
  let img = null;
  try { img = typeof el.querySelector === 'function' ? el.querySelector('img[alt]') : null; } catch (e) { /* none */ }
  const alt = cleanLabel(img ? attr(img, 'alt') : '');
  if (alt) return alt;
  // A card covered by one empty link: the card's heading is what was pressed.
  const card = up(el, 'article');
  let cardHeading = null;
  try { cardHeading = card && typeof card.querySelector === 'function' ? card.querySelector('h1, h2, h3, h4, h5, h6') : null; } catch (e) { /* none */ }
  return cleanLabel(cardHeading ? cardHeading.textContent : '');
}

/** Where on the page the thing sits. */
export function areaOf(el) {
  const named = up(el, '[data-click-area]');
  if (named) return cleanLabel(attr(named, 'data-click-area')).slice(0, 40) || 'main';
  if (up(el, 'dialog, [role="dialog"], [aria-modal="true"]')) return 'popup';
  if (up(el, 'footer')) return 'footer';
  if (up(el, 'nav, header')) return 'nav';
  const section = up(el, 'section[id], article[id], aside[id]');
  const id = section ? cleanLabel(attr(section, 'id')).slice(0, 40) : '';
  return id || 'main';
}

/**
 * What to tell Analytics about a click on `target`, or null when the click
 * is not ours to report.
 */
export function describeClick(target, loc) {
  if (!target || !loc || isPrivatePage(loc.pathname)) return null;
  const el = up(target, CLICKABLE);
  if (!el) return null;
  if (up(el, '[data-click-off]')) return null;
  if (up(el, '[aria-label="Cookie consent"]')) return null;
  if (el.disabled || attr(el, 'aria-disabled') === 'true') return null;

  const name = tag(el);
  const inChip = !!personalName(el);
  const params = {};
  let type = 'button';

  if (name === 'a') {
    const dest = destination(attr(el, 'href'), loc);
    if (dest.kind === 'outbound' || dest.kind === 'download') return null;
    type = dest.kind === 'email' || dest.kind === 'phone' ? dest.kind : 'link';
    if (dest.kind === 'internal' && !inChip) params.link_url = dest.url;
  } else if ((name === 'input' || name === 'button') && String(attr(el, 'type') || el.type || '').toLowerCase() === 'submit') {
    type = 'submit';
  }

  params.button_text = labelOf(el) || '(no label)';
  params.button_area = areaOf(el);
  params.click_type = type;
  const id = inChip ? '' : cleanLabel(attr(el, 'id')).slice(0, 60);
  if (id) params.button_id = id;
  return params;
}

// ── In the browser ────────────────────────────────────────────────────────

function declined() {
  try { return localStorage.getItem('cookieConsent') === 'declined'; } catch (e) { return false; }
}

function testMode() {
  try {
    const q = new URLSearchParams(location.search).get('clicktest');
    if (q === '1') sessionStorage.setItem(TEST_KEY, '1');
    if (q === '0') { sessionStorage.removeItem(TEST_KEY); sessionStorage.removeItem(TEST_LOG_KEY); }
    return sessionStorage.getItem(TEST_KEY) === '1';
  } catch (e) { return false; }
}

function readLog() {
  try { return JSON.parse(sessionStorage.getItem(TEST_LOG_KEY) || '[]'); } catch (e) { return []; }
}

/** The test panel: what the last few clicks would have sent. */
function showTest(entry) {
  try {
    const log = readLog();
    if (entry) {
      log.unshift(entry);
      sessionStorage.setItem(TEST_LOG_KEY, JSON.stringify(log.slice(0, 8)));
    }
    let box = document.getElementById('click-test-panel');
    if (!box) {
      box = document.createElement('div');
      box.id = 'click-test-panel';
      box.setAttribute('data-click-off', '');
      box.style.cssText = 'position:fixed;left:12px;bottom:96px;z-index:100000;max-width:360px;max-height:60vh;overflow:auto;'
        + 'background:#111;color:#fff;border:2px solid #E60306;border-radius:10px;padding:10px 12px;'
        + 'font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;box-shadow:0 10px 30px rgba(0,0,0,.5);';
      document.body.appendChild(box);
    }
    box.textContent = '';
    const head = document.createElement('div');
    head.style.cssText = 'font-weight:700;color:#ff5a5c;margin-bottom:6px;';
    head.textContent = 'Click test: nothing is sent to Analytics';
    box.appendChild(head);
    const list = readLog();
    if (!list.length) {
      const none = document.createElement('div');
      none.textContent = 'Click a button or link to see what would be sent.';
      box.appendChild(none);
    }
    list.slice(0, 8).forEach((e, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'padding:5px 0;border-top:1px solid rgba(255,255,255,.18);' + (i ? 'opacity:.7;' : '');
      row.textContent = (i === 0 ? 'Latest: ' : '') + e;
      box.appendChild(row);
    });
  } catch (e) { /* the panel is a convenience */ }
}

function line(params, why) {
  if (!params) return 'not sent (' + why + ') on ' + location.pathname;
  return '"' + params.button_text + '" | area: ' + params.button_area + ' | type: ' + params.click_type
    + (params.link_url ? ' | to: ' + params.link_url : '')
    + (params.button_id ? ' | id: ' + params.button_id : '')
    + ' | on page: ' + location.pathname;
}

/** Why a click is not reported, for the test panel only. */
function whyNot(target) {
  const el = up(target, CLICKABLE);
  if (!el) return '';
  if (up(el, '#click-test-panel')) return '';
  if (tag(el) === 'a') {
    const kind = destination(attr(el, 'href'), location).kind;
    if (kind === 'outbound') return 'leaves the site: Analytics counts it as an outbound click';
    if (kind === 'download') return 'a file: Analytics counts it as a download';
  }
  if (isPrivatePage(location.pathname)) return 'member or admin page';
  return 'switched off for this element';
}

let lastEl = null;
let lastAt = 0;

function onClick(ev) {
  try {
    // A middle click opens a link in a new tab; any other extra button is not a press.
    if (ev.type === 'auxclick' && ev.button !== 1) return;
    const target = ev.target && ev.target.nodeType === 1 ? ev.target : (ev.target && ev.target.parentElement);
    const params = describeClick(target, location);
    const testing = testMode();
    if (!params) {
      if (testing) { const why = whyNot(target); if (why) showTest(line(null, why)); }
      return;
    }
    const el = up(target, CLICKABLE);
    const now = Date.now();
    if (el === lastEl && now - lastAt < 600) return; // a double click is one press
    lastEl = el; lastAt = now;

    if (testing) { showTest(line(params)); return; }
    if (declined()) return;
    if (typeof window.gtag === 'function') window.gtag('event', EVENT_NAME, params);
  } catch (e) { /* analytics never breaks the page */ }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && !window.__1pClickTracking) {
  window.__1pClickTracking = true;
  try {
    if (!isPrivatePage(location.pathname)) {
      document.addEventListener('click', onClick, true);
      document.addEventListener('auxclick', onClick, true);
      if (testMode()) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => showTest());
        else showTest();
      }
    }
  } catch (e) { /* never break the page */ }
}
