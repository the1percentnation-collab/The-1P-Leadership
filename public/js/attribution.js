// attribution.js: remembers how a visitor arrived, so a lead can say where
// it came from.
//
// Loaded on every public page with
//   <script type="module" src="/js/attribution.js"></script>
// and imported by the lead forms (js/lead-submit.js).
//
// What is kept: the campaign tags on the link they clicked (utm_source,
// utm_medium, utm_campaign, utm_content, utm_term), whether the link carried
// an ad click id (the id itself is not kept), the site that referred them,
// and the page they landed on. Nothing about the person.
//
// Where it is kept:
//   - This browser tab's session, always. The first arrival of a visit wins:
//     moving between our own pages never replaces it.
//   - This browser, for 90 days, only if the visitor accepted cookies on the
//     consent banner. That is what lets a lead who clicked an ad on Monday
//     and came back on Thursday still count for the ad.
//
// The server cleans whatever is sent (functions/attribution.js) and names the
// channel. Storage being blocked, or anything else going wrong here, never
// breaks a page or a form: the lead is simply recorded without a source.

// Every public page loads this file, so it is also what switches on click
// reporting to Google Analytics (which button or link was pressed, on which
// page). That lives in its own file and shares nothing with the code below.
import './click-tracking.js';

const SESSION_KEY = '1p-attr';
const FIRST_KEY = '1p-attr-first';
const LEGACY_SESSION_KEY = '1p-utm';      // written by the assessment pages
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const OWN_HOSTS = ['the1pnation.com', 'the-1p-leadership.web.app', 'the-1p-leadership.firebaseapp.com'];

const clip = (v, n = 80) => (v == null ? '' : String(v).trim().slice(0, n));

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; }
}

// Checkout, sign-in and booking pages send people back to us. Coming back
// from one is the same visit, not a new arrival from "stripe.com".
const PASS_THROUGH_HOSTS = ['stripe.com', 'paypal.com', 'accounts.google.com', 'appleid.apple.com', 'zoom.us', 'zoom.com'];

/** true for a host a visitor only passed through on the way back to us. */
export function isPassThrough(host) {
  return !!host && PASS_THROUGH_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}

function isOwn(host) {
  if (!host) return true;
  if (host === location.hostname.replace(/^www\./, '')) return true;
  return OWN_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}

/** What this page load says about how the visitor arrived. */
export function readArrival(loc = location, referrer = document.referrer) {
  const p = new URLSearchParams(loc.search || '');
  const ref = hostOf(referrer);
  const out = {
    source: clip(p.get('utm_source')),
    medium: clip(p.get('utm_medium')),
    campaign: clip(p.get('utm_campaign')),
    content: clip(p.get('utm_content')),
    term: clip(p.get('utm_term')),
    click: p.get('fbclid') ? 'facebook' : (p.get('gclid') || p.get('gbraid') || p.get('wbraid') ? 'google' : ''),
    referrer: ref && !isOwn(ref) && !isPassThrough(ref) ? ref : '',
    landing: clip(loc.pathname || '/', 120)
  };
  return out;
}

/** true when the arrival says where they came from, not just which page. */
function saysSomething(a) {
  return !!(a && (a.source || a.medium || a.campaign || a.click || a.referrer));
}

/** A link from our own pages (the assessment prompt) is not an arrival. */
function isInternal(a) {
  return !!a && (a.source === 'site' || a.medium === 'popup') && !a.referrer && !a.click;
}

function readJson(store, key) {
  try { return JSON.parse(store.getItem(key) || 'null'); } catch (e) { return null; }
}
function writeJson(store, key, value) {
  try { store.setItem(key, JSON.stringify(value)); } catch (e) { /* blocked or full: go without */ }
}
function consented() {
  try { return localStorage.getItem('cookieConsent') === 'accepted'; } catch (e) { return false; }
}

/**
 * Record this page load. The first arrival of the visit is kept; a later
 * page replaces it only when the first said nothing and this one does (they
 * landed directly, then came back in the same tab from an ad).
 */
export function capture() {
  try {
    const now = readArrival();
    const have = readJson(sessionStorage, SESSION_KEY);
    if (!have || (!saysSomething(have) && saysSomething(now) && !isInternal(now))) {
      writeJson(sessionStorage, SESSION_KEY, now);
    }
    if (consented()) {
      const first = readJson(localStorage, FIRST_KEY);
      const stale = first && !(Number(first.at) > Date.now() - KEEP_MS);
      const kept = readJson(sessionStorage, SESSION_KEY) || now;
      if ((!first || stale) && saysSomething(kept) && !isInternal(kept)) {
        writeJson(localStorage, FIRST_KEY, { ...kept, at: Date.now() });
      }
    }
  } catch (e) { /* never break the page */ }
}

/**
 * What a lead form sends: the 90-day first touch when there is one, else
 * this visit's arrival, else what the assessment pages remembered.
 */
export function leadAttribution() {
  try {
    capture(); // they may have accepted cookies since the page loaded
    const first = consented() ? readJson(localStorage, FIRST_KEY) : null;
    if (first && Number(first.at) > Date.now() - KEEP_MS && saysSomething(first)) {
      const { at, ...rest } = first;
      return rest;
    }
    const visit = readJson(sessionStorage, SESSION_KEY);
    if (visit && saysSomething(visit)) return visit;
    const old = readJson(sessionStorage, LEGACY_SESSION_KEY);
    if (old && (old.source || old.campaign)) {
      return { source: clip(old.source), medium: clip(old.medium), campaign: clip(old.campaign), landing: (visit && visit.landing) || clip(location.pathname, 120) };
    }
    return visit || readArrival();
  } catch (e) {
    return null;
  }
}

/**
 * Tell analytics a lead came in. Google Analytics gets `generate_lead`; the
 * Meta pixel gets `Lead`, and only exists for visitors who accepted cookies
 * (js/consent-banner.js). Neither is sent the person's name or email.
 */
export function trackLead(formType) {
  const form = clip(formType, 40) || 'lead';
  // A visitor who declined cookies is not reported as a lead to analytics.
  let declined = false;
  try { declined = localStorage.getItem('cookieConsent') === 'declined'; } catch (e) { /* blocked: treat as not declined */ }
  try { if (!declined && typeof window.gtag === 'function') window.gtag('event', 'generate_lead', { form }); } catch (e) { /* optional */ }
  try { if (typeof window.fbq === 'function') window.fbq('track', 'Lead', { content_name: form }); } catch (e) { /* optional */ }
}

capture();
// Accepting cookies happens after the page has loaded. Keep the first touch
// on the way out, so someone who accepts and leaves still counts for the ad
// when they come back.
try { window.addEventListener('pagehide', capture); } catch (e) { /* not a browser */ }
