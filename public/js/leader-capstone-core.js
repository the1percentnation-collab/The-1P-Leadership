// Leader Coach practicum: the pure rules, with no Firebase and no DOM, so the
// certificate gate and the submission form agree and both can be unit tested.
//
// The practicum used to be "email us a recording". Marking the last module
// complete showed "Awaiting Review" whether or not anything had been sent, and
// the certificate unlocked on module completion alone. A submission is now a
// record in users/{uid}/capstone, reviewed against the same four-criterion
// rubric as the Life Coach session, and the certificate waits for an approval.

export const LEADER_SLUG = '1p-clc-leader';
export const REFLECTION_MIN_WORDS = 300;

export const LEADER_CRITERIA = [
  { key: 'presence', label: 'Presence & Listening' },
  { key: 'questions', label: 'Question Quality' },
  { key: 'structure', label: 'Session Structure' },
  { key: 'nonAdvising', label: 'Non-Advising' }
];

function millis(t) {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.toDate === 'function') return t.toDate().getTime();
  const n = new Date(t).getTime();
  return Number.isFinite(n) ? n : 0;
}

export function wordCount(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Only an http(s) link is accepted as a recording. */
export function cleanRecordingUrl(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
  } catch (e) {
    return '';
  }
}

/**
 * Where a member stands, from their capstone records.
 *   approved   a practicum has been approved; the certificate is earned
 *   submitted  one is waiting for review
 *   revise     the latest one was sent back; they can submit again
 *   none       nothing submitted yet
 */
export function leaderCapstoneState(docs) {
  const mine = (Array.isArray(docs) ? docs : [])
    .filter((d) => d && d.courseSlug === LEADER_SLUG)
    .slice()
    .sort((a, b) => millis(a.submittedAt) - millis(b.submittedAt));
  const approved = mine.filter((d) => d.status === 'approved').pop() || null;
  if (approved) return { phase: 'approved', latest: approved, count: mine.length };
  const pending = mine.filter((d) => d.status === 'submitted').pop() || null;
  if (pending) return { phase: 'submitted', latest: pending, count: mine.length };
  const sentBack = mine.filter((d) => d.status === 'revise').pop() || null;
  if (sentBack) return { phase: 'revise', latest: sentBack, count: mine.length };
  return { phase: 'none', latest: null, count: mine.length };
}

/** What is wrong with a submission, or an empty list when it can be sent. */
export function submissionProblems({ sessionUrl, reflection, consent } = {}) {
  const problems = [];
  if (!cleanRecordingUrl(sessionUrl)) problems.push('Add a working link to your recording (it should start with https://).');
  const words = wordCount(reflection);
  if (words < REFLECTION_MIN_WORDS) {
    problems.push(`Your reflection is ${words} of ${REFLECTION_MIN_WORDS} words. Finish it above before you submit.`);
  }
  if (!consent) problems.push('Confirm the person you coached gave written consent to be recorded.');
  return problems;
}

/**
 * The certificate needs every module done AND an approved practicum. A
 * certificate issued before the review step existed stays valid.
 */
export function leaderCertificateGate({ modulesComplete, docs, alreadyIssued } = {}) {
  if (alreadyIssued) return { earned: true, reason: '' };
  const phase = leaderCapstoneState(docs).phase;
  if (!modulesComplete) {
    return { earned: false, reason: 'modules' };
  }
  if (phase === 'approved') return { earned: true, reason: '' };
  return { earned: false, reason: phase };
}
