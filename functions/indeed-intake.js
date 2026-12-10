// Indeed applicant intake: what the Gmail watcher may send, and what it means.
//
// Indeed hides every applicant behind a per-conversation relay address
// (conversation-…@indeedemail.com), and its "New application" email holds
// only the name, that relay address, the job title and a link to the
// candidate page. scripts/apps-script/indeed-to-crm.gs reads those emails in
// the owner's Gmail and posts them here; indeedApplicantIntake in index.js
// turns them into CRM contacts.
//
// Kept free of firebase so tests/indeed-intake.test.cjs can exercise it.

const INDEED_TAG = 'Indeed applicant';
const INDEED_SOURCE = 'Indeed';
// Routing key for config/leadRouting. Unmapped, applicants land in the
// academy (1P) CRM like every other recruiting lead.
const INDEED_ROUTE_KEY = 'indeed-applicants';

// The relay is the only address an applicant has until they share their
// own, so it is also the dedupe key. Anything else is refused: the endpoint
// must not become a way to write arbitrary contacts into the CRM.
const RELAY_RE = /^conversation-[a-z0-9._-]+@indeedemail\.com$/;

// Candidate links are Indeed's own pages. Anything else is dropped rather
// than stored, so a link in the CRM never leads off Indeed.
const INDEED_LINK_RE = /^https:\/\/([a-z0-9-]+\.)*indeed\.com\//i;

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * A US phone number in free text, as +1XXXXXXXXXX, or null.
 * Used on applicant messages, which is where Indeed applicants share a
 * number ("you can reach me at 405-555-0123").
 */
function extractUsPhone(text) {
  const s = String(text || '');
  const re = /(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})(?!\d)/g;
  let m;
  while ((m = re.exec(s))) {
    // A digit right before the match means it is part of a longer number.
    const before = m.index > 0 ? s[m.index - 1] : '';
    if (/\d/.test(before)) continue;
    return `+1${m[1]}${m[2]}${m[3]}`;
  }
  return null;
}

/**
 * Validate one request body from the watcher.
 *
 *   { kind: 'application', name, email, jobTitle, applicationUrl, receivedAt, messageId }
 *   { kind: 'message', email, phone, messageId }
 *
 * Returns { ok: true, value } or { ok: false, error }.
 */
function parseIntake(body) {
  const b = body && typeof body === 'object' ? body : {};
  const kind = clean(b.kind, 20) || 'application';
  if (kind !== 'application' && kind !== 'message') return { ok: false, error: 'unknown kind' };

  const email = clean(b.email, 200).toLowerCase();
  if (!RELAY_RE.test(email)) return { ok: false, error: 'email must be an Indeed relay address' };

  const messageId = clean(b.messageId, 64).replace(/[^A-Za-z0-9_-]/g, '');
  if (!messageId) return { ok: false, error: 'messageId is required' };

  if (kind === 'message') {
    const phone = extractUsPhone(b.phone);
    if (!phone) return { ok: false, error: 'no US phone number' };
    return { ok: true, value: { kind, email, phone, messageId } };
  }

  const name = clean(b.name, 120);
  if (!name) return { ok: false, error: 'name is required' };
  const jobTitle = clean(b.jobTitle, 160) || null;
  const url = clean(b.applicationUrl, 2000);
  const applicationUrl = INDEED_LINK_RE.test(url) ? url : null;
  let receivedAt = null;
  if (b.receivedAt) {
    const t = Date.parse(String(b.receivedAt));
    if (Number.isFinite(t)) receivedAt = new Date(t).toISOString();
  }
  return { ok: true, value: { kind, name, email, jobTitle, applicationUrl, receivedAt, messageId } };
}

/** Tags for a new applicant: the Indeed filter plus the recruiting pipeline. */
function indeedTags(recruitingTag) {
  return [INDEED_TAG, recruitingTag];
}

module.exports = {
  INDEED_TAG, INDEED_SOURCE, INDEED_ROUTE_KEY, RELAY_RE,
  extractUsPhone, parseIntake, indeedTags
};
