// Where a lead came from.
//
// Every lead form on the site sends what the visitor's browser remembered
// about how they arrived (public/js/attribution.js): the campaign tags on the
// link they clicked, the site that referred them, and the page they landed
// on. This file is the server's side of it: it cleans that up, because a
// public form can send anything, and names the channel in plain words so the
// CRM can answer "which channel produces customers" without anyone reading a
// URL.
//
// Pure: no Firestore, no clock. tests/attribution.test.cjs covers it.

const SOCIAL = ['facebook', 'fb', 'instagram', 'ig', 'meta', 'linkedin', 'lnkd', 'tiktok', 'twitter', 'x', 't.co', 'youtube', 'youtu.be', 'threads', 'pinterest', 'reddit'];
const SEARCH = ['google', 'bing', 'duckduckgo', 'yahoo', 'ecosia', 'brave'];
const PAID_MEDIUMS = ['cpc', 'ppc', 'paid', 'paidsocial', 'paid-social', 'paid_social', 'paidsearch', 'paid-search', 'paid_search', 'ad', 'ads', 'display', 'cpm', 'sponsored'];
const EMAIL_WORDS = ['email', 'e-mail', 'newsletter', 'crm', 'sequence', 'campaign-email'];
const JOB_BOARDS = ['indeed', 'ziprecruiter', 'glassdoor'];
// The site's own hosts. A visit "referred" by one of these is someone moving
// between our own pages, which says nothing about where they came from.
const OWN_HOSTS = ['the1pnation.com', 'the-1p-leadership.web.app', 'the-1p-leadership.firebaseapp.com'];

const CHANNELS = [
  'Paid social', 'Paid search', 'Paid ad', 'Organic social', 'Organic search',
  'Email', 'Job board', 'Referral', 'On-site prompt', 'Campaign link', 'Direct'
];
const NOT_RECORDED = 'Not recorded';

/** A short, safe token: lower case, no control characters, bounded. */
function token(v, max = 80) {
  if (v == null) return '';
  return String(v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().toLowerCase().slice(0, max);
}

/** The bare host of a referrer ("www.google.com/search?q=x" → "google.com"). */
function hostOf(v) {
  let s = token(v, 300);
  if (!s) return '';
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].split('@').pop().split(':')[0];
  s = s.replace(/^(www|m|l|lm|mobile)\./, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s.slice(0, 80) : '';
}

/** The path of the landing page, with no query string: "/corporate". */
function pathOf(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  if (!s.startsWith('/') || s.startsWith('//')) return '';
  // "/corporate.html" and "/corporate" are the same page; so are "/" and "/index".
  const p = s.split(/[?#]/)[0].toLowerCase().replace(/\.html$/, '').replace(/\/index$/, '/');
  return p.slice(0, 120);
}

// Preview channels are ours too: the-1p-leadership--pr274-abc123.web.app.
const isOwnHost = (host) => OWN_HOSTS.some((h) => host === h || host.endsWith('.' + h))
  || /^the-1p-leadership--[a-z0-9-]+\.web\.app$/.test(host);
const matches = (list, value) => !!value && list.some((w) => value === w || value.startsWith(w + '.') || value.includes('.' + w + '.'));

/**
 * What a form sent, made safe. Returns null when it says nothing at all, so
 * a lead with no information is "Direct" by the channel rule, not a record
 * full of blanks.
 */
function cleanAttribution(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const referrer = hostOf(raw.referrer);
  const click = ['facebook', 'google'].includes(token(raw.click, 20)) ? token(raw.click, 20) : '';
  const out = {
    source: token(raw.source),
    medium: token(raw.medium),
    campaign: token(raw.campaign),
    content: token(raw.content),
    term: token(raw.term),
    referrer: referrer && !isOwnHost(referrer) ? referrer : '',
    landing: pathOf(raw.landing),
    click
  };
  const said = out.source || out.medium || out.campaign || out.content || out.term || out.referrer || out.click;
  if (!said && !out.landing) return null;
  return out;
}

/** The channel, in the words the report uses. */
function channelOf(a) {
  if (!a) return 'Direct';
  const src = token(a.source);
  const med = token(a.medium);
  const ref = token(a.referrer);
  const paid = PAID_MEDIUMS.includes(med) || !!a.click;
  const social = matches(SOCIAL, src) || (!src && matches(SOCIAL, ref)) || a.click === 'facebook';
  const search = matches(SEARCH, src) || (!src && matches(SEARCH, ref)) || a.click === 'google';

  if (src === 'site' || med === 'popup') return 'On-site prompt';
  if (paid && social) return 'Paid social';
  if (paid && search) return 'Paid search';
  if (paid) return 'Paid ad';
  if (EMAIL_WORDS.includes(med) || EMAIL_WORDS.includes(src)) return 'Email';
  if (matches(JOB_BOARDS, src) || (!src && matches(JOB_BOARDS, ref))) return 'Job board';
  if (social) return 'Organic social';
  if (search) return 'Organic search';
  if (src || med || a.campaign) return 'Campaign link';
  if (ref) return 'Referral';
  return 'Direct';
}

/**
 * One line for the owner's alert and the timeline:
 * "Paid social · facebook / spring-audit · landed on /corporate".
 */
function describeAttribution(a) {
  if (!a) return 'Direct (no campaign or referring site)';
  const parts = [channelOf(a)];
  const from = a.source || a.referrer || '';
  const detail = [from, a.campaign].filter(Boolean).join(' / ');
  if (detail) parts.push(detail);
  if (a.landing) parts.push('landed on ' + a.landing);
  return parts.join(' · ');
}

/** What is stored on the contact: the cleaned fields plus the channel. */
function storedAttribution(a) {
  const c = a || {};
  const out = { channel: channelOf(a) };
  ['source', 'medium', 'campaign', 'content', 'term', 'referrer', 'landing', 'click'].forEach((k) => {
    if (c[k]) out[k] = c[k];
  });
  return out;
}

/** The tag a campaign adds, matching the one assessments already write. */
function campaignTag(a) {
  return a && a.campaign ? `Campaign: ${a.campaign}`.slice(0, 70) : '';
}

module.exports = {
  CHANNELS, NOT_RECORDED, OWN_HOSTS,
  cleanAttribution, channelOf, describeAttribution, storedAttribution, campaignTag
};
