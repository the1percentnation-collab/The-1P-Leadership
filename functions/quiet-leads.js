'use strict';
// Who a "went quiet" sequence may write to, and when it may run.
//
// Every other sequence trigger is an event: a tag arrives, a call is logged,
// a booking lands. This one is the absence of an event. Nothing has reached
// the lead, and the lead has not reached us, for N days. Only the clock can
// notice that, so the tick (functions/index.js enrollQuietLeads) asks these
// rules who qualifies.
//
// The rules exist because a trigger that reads a date is a trigger that can
// sweep the whole back book. Switched on carelessly, "30 days quiet" matches
// every contact last touched in 2024. So:
//
//   - A window, not a threshold. A lead qualifies between N and N + 14 days
//     of silence. Older than that and the moment has passed; they are left
//     for a campaign the owner chooses to send.
//   - An audience. With onlyIfTagged set, only leads carrying one of those
//     tags qualify. The seeded sequence names the three kinds of lead worth
//     a personal note.
//   - Never a customer, a closed lead, a recruit, someone who opted out, or
//     someone already in a sequence.
//   - A daily cap, weekdays, working hours.
//
// Pure: no Firestore, no clock of its own. Tested in tests/quiet-leads.test.cjs.

const { isUnsolicited } = require('./crm-duplicates.js');

const DAY_MS = 24 * 3600 * 1000;
const QUIET_DAYS_DEFAULT = 30;
const QUIET_DAYS_MIN = 7;
const QUIET_DAYS_MAX = 365;
// How long after the mark a lead still qualifies.
const QUIET_WINDOW_DAYS = 14;
const QUIET_DAILY_CAP_DEFAULT = 20;
const QUIET_DAILY_CAP_MAX = 100;
// Company local time. A note that reads as written by hand arrives when a
// person would have written it.
const QUIET_SEND_FROM_MIN = 9 * 60;
const QUIET_SEND_UNTIL_MIN = 17 * 60;
// A lead in one of these stages is left alone: Customer and Lost are not leads
// any more, and a deal in Negotiating is being worked by hand, where an
// automated "still on your list?" would undercut the conversation.
const QUIET_CLOSED_STAGES = ['negotiating', 'customer', 'lost'];
const CUSTOMER_TAG = 'Customer';
/** Anything recorded on the card this recently means the lead is not quiet. */
const QUIET_RECENT_ACTIVITY_DAYS = 7;

/** The trigger's value as whole days. Empty or nonsense reads as 30. */
function quietDays(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return QUIET_DAYS_DEFAULT;
  return Math.min(QUIET_DAYS_MAX, Math.max(QUIET_DAYS_MIN, n));
}

/** How many leads one sequence may enroll in a day. */
function quietDailyCap(seq) {
  const n = Math.round(Number(seq && seq.dailyCap));
  if (!Number.isFinite(n) || n <= 0) return QUIET_DAILY_CAP_DEFAULT;
  return Math.min(QUIET_DAILY_CAP_MAX, n);
}

/** The stretch of "last touched" dates that qualify today. */
function quietWindow(days, nowMs) {
  const d = quietDays(days);
  return { fromMs: nowMs - (d + QUIET_WINDOW_DAYS) * DAY_MS, toMs: nowMs - d * DAY_MS };
}

const toMs = (t) => {
  if (!t) return null;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (t instanceof Date) return t.getTime();
  return typeof t === 'number' ? t : null;
};

/**
 * When this lead was last reached, or reached us. lastContactedAt moves only
 * on real outreach (see lastContactedFields). A lead nobody has ever written
 * to has none, and has been quiet since the day they arrived.
 */
function lastTouchMs(contact) {
  const c = contact || {};
  return toMs(c.lastContactedAt) || toMs(c.createdAt) || null;
}

const lower = (list) => (Array.isArray(list) ? list : []).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
const hasAny = (contact, names) => {
  const have = new Set(lower(contact && contact.tags));
  return lower(names).some((n) => have.has(n));
};

/**
 * Why this contact is not enrolled, or null when they qualify.
 *
 *   seq            the sequence (trigger.value, onlyIfTagged, skipIfTagged)
 *   nowMs          the moment being judged
 *   inSequence     Set of contact ids with any active enrollment
 *   alreadyHad     Set of contact ids ever enrolled in this sequence
 *   recruitTags    the tags that mark a recruit (functions/careers.js)
 *   sessions       Map of contact id to their latest live appointment (ms)
 */
function quietSkipReason(contact, seq, { nowMs, inSequence, alreadyHad, recruitTags, sessions } = {}) {
  const c = contact || {};
  const s = seq || {};
  if (!c.id) return 'no id';
  if (!String(c.email || '').includes('@')) return 'no email';
  if (c.emailOptOut === true || hasAny(c, ['Unsubscribed'])) return 'unsubscribed';
  if (c._automationSuppressed === true) return 'automation paused for this contact';
  if (isUnsolicited(c)) return 'from a prospect list, has not opted in';
  if (QUIET_CLOSED_STAGES.includes(c.stage)) return `stage ${c.stage}`;
  if (hasAny(c, [CUSTOMER_TAG])) return 'customer';
  if (c.recruitTrack || hasAny(c, recruitTags)) return 'recruit';
  if (lower(s.onlyIfTagged).length && !hasAny(c, s.onlyIfTagged)) return 'not in the audience';
  if (hasAny(c, s.skipIfTagged)) return 'carries a skip tag';
  const touched = lastTouchMs(c);
  if (!touched) return 'no date to judge by';
  const w = quietWindow(s.trigger && s.trigger.value, nowMs);
  if (touched > w.toMs) return 'not quiet long enough';
  if (touched < w.fromMs) return 'quiet too long';
  // Silence in the inbox is not silence. A session booked or held since the
  // last message, or anything recorded on the card this week (a form sent, a
  // booking, a purchase, a note), means this lead is not the one to ask
  // "still on your list?".
  const session = sessions && sessions.get(c.id);
  if (session && session >= touched) return 'has a session since the last contact';
  const active = toMs(c.lastActivityAt);
  if (active && active > touched && nowMs - active < QUIET_RECENT_ACTIVITY_DAYS * DAY_MS) return 'active on the card this week';
  if (inSequence && inSequence.has(c.id)) return 'already in a sequence';
  if (alreadyHad && alreadyHad.has(c.id)) return 'already had this sequence';
  return null;
}

/**
 * May this sequence look for quiet leads right now?
 *
 *   clock   { date: 'YYYY-MM-DD', weekday: 0-6, minutes } in company time
 *
 * Once per day: the day is claimed on the sequence (quietRun.day) before
 * anyone is enrolled, so two ticks cannot both run it.
 */
function quietRunDue(seq, clock) {
  if (!clock) return { due: false, why: 'no clock' };
  if (clock.weekday === 0 || clock.weekday === 6) return { due: false, why: 'weekend' };
  if (clock.minutes < QUIET_SEND_FROM_MIN || clock.minutes >= QUIET_SEND_UNTIL_MIN) return { due: false, why: 'outside 9am to 5pm' };
  const ran = seq && seq.quietRun && seq.quietRun.day;
  if (ran === clock.date) return { due: false, why: 'already ran today' };
  return { due: true, why: null };
}

/** The contacts to enroll today: longest quiet first, up to the cap. */
function pickQuietLeads(contacts, seq, opts = {}) {
  const picked = [];
  const skipped = {};
  for (const c of (contacts || [])) {
    const why = quietSkipReason(c, seq, opts);
    if (why) { skipped[why] = (skipped[why] || 0) + 1; continue; }
    picked.push(c);
  }
  picked.sort((a, b) => lastTouchMs(a) - lastTouchMs(b));
  const cap = quietDailyCap(seq);
  return { picked: picked.slice(0, cap), waiting: Math.max(0, picked.length - cap), skipped };
}

module.exports = {
  DAY_MS, QUIET_DAYS_DEFAULT, QUIET_DAYS_MIN, QUIET_DAYS_MAX, QUIET_WINDOW_DAYS,
  QUIET_DAILY_CAP_DEFAULT, QUIET_DAILY_CAP_MAX, QUIET_SEND_FROM_MIN, QUIET_SEND_UNTIL_MIN,
  QUIET_CLOSED_STAGES, CUSTOMER_TAG, QUIET_RECENT_ACTIVITY_DAYS,
  quietDays, quietDailyCap, quietWindow, lastTouchMs, quietSkipReason, quietRunDue, pickQuietLeads
};
