// Certification rules that more than one place has to agree on.
//
// The recorded-session review runs through two doors (the admin page's
// reviewCapstone callable and the edit connector's review_capstone tool),
// and a pass decided differently in each would make the credential mean two
// things. The rules live here, pure and dependency-free, so both doors, the
// status call and the tests read the same ones.

const CRITERIA = ['presence', 'questions', 'structure', 'nonAdvising'];

const CRITERION_LABELS = {
  presence: 'Presence and Listening',
  questions: 'Question Quality',
  structure: 'Session Structure',
  nonAdvising: 'Non-Advising'
};

// The pass rule from docs/1p-clc-rubric.md: at least 3 on every criterion and
// 14 or more out of 20. Both numbers can be changed without a deploy through
// config/certification (capstoneMinEach, capstoneMinTotal).
const PASS_RULE_DEFAULTS = { capstoneMinEach: 3, capstoneMinTotal: 14 };

function passRule(cfg) {
  const c = cfg || {};
  const num = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };
  return {
    minEach: num(c.capstoneMinEach, PASS_RULE_DEFAULTS.capstoneMinEach, 0, 5),
    minTotal: num(c.capstoneMinTotal, PASS_RULE_DEFAULTS.capstoneMinTotal, 0, 20)
  };
}

/** Scores as sent, reduced to the four criteria and clamped to 0..5. */
function cleanScores(scores) {
  const out = {};
  const src = scores || {};
  CRITERIA.forEach((k) => {
    if (src[k] === '' || src[k] == null) return;
    const v = Number(src[k]);
    if (Number.isFinite(v)) out[k] = Math.max(0, Math.min(5, v));
  });
  return out;
}

/**
 * Does a set of rubric scores meet the pass rule?
 *
 *   { complete, total, passes, reasons }
 *
 * `complete` is false until all four criteria carry a score. `reasons` says,
 * in words a reviewer can act on, exactly what stands between these scores
 * and a pass; it is empty when they pass.
 */
function capstoneVerdict(scores, rule) {
  const r = rule || passRule();
  const s = cleanScores(scores);
  const missing = CRITERIA.filter((k) => !(k in s));
  const total = CRITERIA.reduce((sum, k) => sum + (s[k] || 0), 0);
  const reasons = [];
  if (missing.length) {
    reasons.push(`No score yet for ${missing.map((k) => CRITERION_LABELS[k]).join(', ')}.`);
  }
  const low = CRITERIA.filter((k) => k in s && s[k] < r.minEach);
  if (low.length) {
    reasons.push(`${low.map((k) => `${CRITERION_LABELS[k]} is ${s[k]}`).join('; ')}. Each criterion needs at least ${r.minEach}.`);
  }
  if (!missing.length && total < r.minTotal) {
    reasons.push(`The total is ${total} of 20. A pass needs ${r.minTotal} or more.`);
  }
  return { complete: !missing.length, total, passes: reasons.length === 0, reasons };
}

/**
 * Has a member finished the course itself?
 *
 * `modules` is every lesson of the course, drafts included: [{ id, published }].
 * `completedIds` is the set of lesson ids the member has completed. A course
 * with a lesson still in draft is not finishable yet, so nobody is complete.
 */
function moduleCompletion(modules, completedIds) {
  const list = Array.isArray(modules) ? modules : [];
  const have = completedIds instanceof Set ? completedIds : new Set(completedIds || []);
  const total = list.length;
  const drafts = list.filter((m) => m && m.published === false).length;
  const done = list.filter((m) => m && have.has(String(m.id))).length;
  return { total, drafts, done, complete: total > 0 && drafts === 0 && done === total };
}

/**
 * Where an annual license stands at `nowMs`.
 *   'active'  — not yet expired
 *   'grace'   — expired, still inside the grace window
 *   'lapsed'  — expired and past the grace window
 *   'none'    — no expiry on record
 */
function licenseStanding(expiresAtMs, nowMs, graceDays) {
  const exp = Number(expiresAtMs);
  if (!Number.isFinite(exp) || exp <= 0) return 'none';
  const now = Number(nowMs) || Date.now();
  if (now < exp) return 'active';
  const grace = Math.max(0, Number(graceDays) || 0) * 24 * 60 * 60 * 1000;
  return now < exp + grace ? 'grace' : 'lapsed';
}

// ── Renewal reminders ────────────────────────────────────────────────────
// A license used to expire in silence: the coach found out when the directory
// listing disappeared. Three reminders ahead of the date, one notice on the
// day it passes, one when the grace window closes.
const DAY_MS = 24 * 60 * 60 * 1000;
const LICENSE_REMINDER_DAYS = [60, 30, 7];
// After this long past the grace window, a "your license lapsed" note is old
// news. It also keeps the day this ships from writing to every coach who
// lapsed long ago.
const LICENSE_LAPSED_NOTICE_DAYS = 30;

/**
 * The renewal reminder due at `nowMs`, or null.
 *
 *   { mark: '60' | '30' | '7' | 'expired' | 'lapsed', daysLeft }
 *
 * `sent` is the list of marks already sent for THIS expiry date. Only the
 * tightest mark that applies is ever due: a coach first seen 20 days out gets
 * the 30-day note once and then the 7-day one, never the 60 and the 30
 * together. A revoked credential gets nothing.
 */
function licenseReminderDue({ expiresAtMs, nowMs, graceDays, sent, status } = {}) {
  if (status === 'revoked') return null;
  const exp = Number(expiresAtMs);
  const now = Number(nowMs);
  if (!Number.isFinite(exp) || exp <= 0 || !Number.isFinite(now)) return null;
  const had = new Set((Array.isArray(sent) ? sent : []).map(String));
  const daysLeft = Math.ceil((exp - now) / DAY_MS);
  let mark = null;
  const standing = licenseStanding(exp, now, graceDays);
  if (standing === 'active') {
    const tightest = LICENSE_REMINDER_DAYS.filter((d) => daysLeft <= d).pop();
    mark = tightest ? String(tightest) : null;
  } else if (standing === 'grace') {
    mark = 'expired';
  } else if (standing === 'lapsed') {
    const grace = Math.max(0, Number(graceDays) || 0) * DAY_MS;
    if (now < exp + grace + LICENSE_LAPSED_NOTICE_DAYS * DAY_MS) mark = 'lapsed';
  }
  if (!mark || had.has(mark)) return null;
  return { mark, daysLeft };
}

/** "March 4, 2027", on the Central calendar the rest of the portal uses. */
function licenseDate(ms, timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'America/Chicago', year: 'numeric', month: 'long', day: 'numeric'
  }).format(new Date(ms));
}

/**
 * The words of a renewal reminder. Pure, so the copy can be read and tested
 * without sending anything.
 *
 *   { subject, lines, cta, url, summary }
 *
 * `lines` are the paragraphs of the email, in order; `summary` is the one
 * line the owner sees on the coach's CRM timeline.
 */
function licenseReminderMessage({
  mark, daysLeft, firstName, expiresAtMs, graceDays,
  hours, hoursNeeded, ce, ceNeeded, feeDollars, renewUrl, hoursUrl, timeZone
} = {}) {
  const name = String(firstName || '').trim();
  const hi = name ? `Hi ${name},` : 'Hello,';
  const on = licenseDate(expiresAtMs, timeZone);
  const graceEnds = licenseDate(Number(expiresAtMs) + Math.max(0, Number(graceDays) || 0) * DAY_MS, timeZone);
  const h = Math.max(0, Math.floor(Number(hours) || 0));
  const c = Math.max(0, Number(ce) || 0);
  const ready = h >= hoursNeeded && c >= ceNeeded;
  const days = Math.max(1, Number(daysLeft) || 0);
  const inDays = days === 1 ? 'tomorrow' : `in ${days} days`;

  const checklist = [
    'Renewal has three parts:',
    `1. Coaching hours: ${h} of ${hoursNeeded} approved this license year.`,
    `2. Continuing education: ${c} of ${ceNeeded} credits approved this license year.`,
    `3. The annual renewal fee of $${feeDollars}.`
  ].join('\n');
  const next = ready
    ? 'Your hours and credits are in, so you can renew today.'
    : `Hours and credits are reviewed before the renewal can be paid, so log what you have now and leave time for the review. Coaching hours go in your certification course (${hoursUrl}). Continuing education goes on your coach dashboard.`;

  const sign = 'Anthony Brown Sr.\nThe One Percent';
  let subject;
  let lines;
  if (mark === 'expired') {
    subject = 'Your A.L.I.G.N. Practitioner License has expired';
    lines = [
      hi,
      `Your A.L.I.G.N. Practitioner License expired on ${on}. Nothing changes yet: you have until ${graceEnds} to renew, and your directory listing stays up until then.`,
      checklist,
      next,
      'Your certification is yours and does not expire. The license is the yearly right to deliver the A.L.I.G.N. framework commercially, and it is what keeps your listing in the coach directory.',
      sign
    ];
  } else if (mark === 'lapsed') {
    subject = 'Your A.L.I.G.N. Practitioner License has lapsed';
    lines = [
      hi,
      `Your A.L.I.G.N. Practitioner License expired on ${on} and the renewal window has closed, so your coach directory listing is hidden for now.`,
      'Your certification is yours and does not expire. The license is the yearly right to deliver the A.L.I.G.N. framework commercially. Renewing restores it and your listing, and the new license year starts the day you renew.',
      checklist,
      next,
      sign
    ];
  } else {
    subject = `Your A.L.I.G.N. Practitioner License is due for renewal ${inDays}`;
    lines = [
      hi,
      `Your A.L.I.G.N. Practitioner License is current through ${on}. That is ${days === 1 ? 'one day' : days + ' days'} from today.`,
      checklist,
      next,
      'Renewing early costs you nothing. The new year is added to your current expiry date, not to the day you pay.',
      sign
    ];
  }
  const state = mark === 'expired' ? 'has expired' : mark === 'lapsed' ? 'has lapsed' : `expires ${inDays}`;
  return {
    subject,
    lines,
    cta: 'Open your coach dashboard',
    url: renewUrl,
    summary: `License ${state} (${on}). Hours ${h}/${hoursNeeded}, CE ${c}/${ceNeeded}.`
  };
}

/**
 * Which course a recorded-session submission belongs to. Submissions made
 * before the Leader Coach course had its own review carry no courseSlug and
 * are all Life Coach sessions.
 */
function capstoneCourse(data) {
  const slug = String((data && data.courseSlug) || '').trim();
  return slug || '1p-clc';
}

const SUBMISSION_COURSE_LABELS = {
  '1p-clc': { course: 'Life Coach', what: 'recorded session' },
  '1p-clc-leader': { course: 'Leader Coach', what: 'practicum' }
};

/**
 * The owner's alert for a new submission, or null when the document is not
 * one waiting for review (a verdict written by the Admin SDK, say).
 *
 * The recording link is the member's own text. It is shown only when it is a
 * plain http(s) address, and the alert links to the review queue, never to
 * the recording, so nothing a member types becomes a button the owner clicks.
 * The reflection is left out: it can run to thousands of words and belongs in
 * the queue, where it is read next to the rubric.
 */
function submissionAlert({ data, member, reviewUrl }) {
  const d = data || {};
  if (String(d.status || '') !== 'submitted') return null;
  const slug = capstoneCourse(d);
  const label = SUBMISSION_COURSE_LABELS[slug] || { course: slug, what: 'submission' };
  const who = String((member && (member.name || member.email)) || 'A member').trim().slice(0, 120);
  const email = String((member && member.email) || '').trim().slice(0, 200);
  const raw = String(d.sessionUrl || '').trim();
  const recording = /^https?:\/\/[^\s<>"']+$/i.test(raw) ? raw.slice(0, 500) : '';
  const words = String(d.notes || '').trim().split(/\s+/).filter(Boolean).length;
  const fields = { Course: label.course, Type: label.what };
  if (recording) fields.Recording = recording;
  if (words) fields['Written notes'] = `${words} word${words === 1 ? '' : 's'}`;
  fields['Client consent'] = d.clientConsent === true ? 'Confirmed' : 'Not confirmed';
  return {
    subject: `${label.course} ${label.what} to review: ${who}`,
    heading: `${label.course} ${label.what} submitted`,
    who,
    email,
    fields,
    reviewUrl: String(reviewUrl || '')
  };
}

module.exports = {
  capstoneCourse,
  submissionAlert,
  CRITERIA,
  CRITERION_LABELS,
  PASS_RULE_DEFAULTS,
  passRule,
  cleanScores,
  capstoneVerdict,
  moduleCompletion,
  licenseStanding,
  LICENSE_REMINDER_DAYS,
  LICENSE_LAPSED_NOTICE_DAYS,
  licenseReminderDue,
  licenseReminderMessage
};
