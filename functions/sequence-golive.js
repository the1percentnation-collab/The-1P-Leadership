// Going live with a sequence: the rules, and nothing else.
//
// Two things the owner needs before a switch is flipped, and one after:
//
//   1. To read the copy in a real inbox. sendSequenceTest (functions/index.js)
//      sends every message of a sequence to the admin who asks. This file
//      decides what that test contains and how each copy is labelled, so a
//      test can never be mistaken for the real thing or sent to anyone else.
//   2. To know the plumbing is in place. readinessFacts() gathers what only
//      the server can see (is email sending set up, is the calendar
//      connected, when did the clock last run); the page turns the facts into
//      a checklist (public/js/sequence-results-core.js).
//
// Pure: no Firestore, no network, no clock of its own. tests/sequence-golive.test.cjs
// runs these functions directly.

const HOUR_MS = 3600 * 1000;
// A sequence is a handful of steps. Anything past this is not a test any
// more, it is a mail run to one inbox.
const TEST_MAX_MESSAGES = 12;
const TEST_BODY_MAX = 20000;
// The clock runs every five minutes. Half an hour of silence means it stopped.
// The Sequences page uses the same number for its red line.
const CLOCK_STALE_MINUTES = 30;

const hoursOf = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** "Right away", "4 hours in", "Day 7": when a step lands, counted from enrollment. */
function whenLabel(hoursFromStart) {
  const h = hoursOf(hoursFromStart);
  if (h === 0) return 'Right away';
  if (h < 24) {
    const r = Math.round(h * 10) / 10;
    return `${r} hour${r === 1 ? '' : 's'} in`;
  }
  return `Day ${Math.round(h / 24)}`;
}

/**
 * Each step with the moment it lands. A step's delay is counted from the step
 * before it, which is how the engine schedules them (runEnrollmentStep).
 */
function stepTimeline(steps) {
  let at = 0;
  return (Array.isArray(steps) ? steps : []).map((s, i) => {
    at += hoursOf(s && s.delayHours);
    const channel = s && ['email', 'sms', 'task'].includes(s.channel) ? s.channel : 'unknown';
    return { n: i + 1, channel, atHours: at, when: whenLabel(at), step: s || {} };
  });
}

/**
 * What a test of these steps sends. `steps` carry the copy already resolved
 * (template applied, merge fields filled).
 *
 *   messages  email and text steps, in order, each sent as one email
 *   tasks     task steps: listed for the owner, never created
 *   skipped   steps with nothing to send, and anything past the cap
 */
function testPlan(steps, { maxMessages = TEST_MAX_MESSAGES } = {}) {
  const line = stepTimeline(steps);
  const of = line.length;
  const messages = [];
  const tasks = [];
  const skipped = [];
  for (const row of line) {
    const body = String(row.step.body || '').trim();
    const subject = String(row.step.subject || '').trim();
    if (row.channel === 'task') {
      tasks.push({ n: row.n, of, when: row.when, text: (subject || body || 'Follow up').slice(0, 300) });
      continue;
    }
    if (row.channel === 'unknown') { skipped.push({ n: row.n, reason: 'unknown channel' }); continue; }
    if (!body) { skipped.push({ n: row.n, reason: 'no message' }); continue; }
    if (body.length > TEST_BODY_MAX) { skipped.push({ n: row.n, reason: 'message too long' }); continue; }
    if (messages.length >= maxMessages) { skipped.push({ n: row.n, reason: `over the ${maxMessages}-message test limit` }); continue; }
    messages.push({ n: row.n, of, when: row.when, channel: row.channel, subject, body });
  }
  return { of, messages, tasks, skipped };
}

/** The subject of one test copy. Always starts with [TEST …], so it cannot pass for the real send. */
function testSubject(m, fallbackFromName) {
  const base = m.channel === 'sms'
    ? 'Text message'
    : (m.subject || `A note from ${fallbackFromName || 'The One Percent'}`);
  return `[TEST ${m.n} of ${m.of} · ${m.when}] ${base}`;
}

/** The line above one test copy, saying what it is and what a real recipient gets. */
function testNote(m, sequenceName) {
  const name = String(sequenceName || 'this sequence').trim();
  const whenText = m.when === 'Right away' ? 'right away' : m.when.replace(/^Day /, 'on day ').replace(/ in$/, ' after they start');
  if (m.channel === 'sms') {
    return `Test copy. Step ${m.n} of ${m.of} in "${name}". A real recipient gets this ${whenText}, as a text message. Only you received this test.`;
  }
  return `Test copy. Step ${m.n} of ${m.of} in "${name}". A real recipient gets this ${whenText}, with an unsubscribe link at the bottom. Only you received this test.`;
}

/**
 * What the server knows about readiness, as plain facts. Everything is read by
 * the caller and passed in; this only shapes it, and never returns a secret
 * (a key or a token is reported as present or absent, nothing more).
 */
function readinessFacts({ nowMs, tick, company, emailReady, smsReady, google } = {}) {
  const t = tick || {};
  const at = t.lastFinishedAt && typeof t.lastFinishedAt.toMillis === 'function' ? t.lastFinishedAt.toMillis() : null;
  const minutesAgo = at ? Math.max(0, Math.round(((Number(nowMs) || Date.now()) - at) / 60000)) : null;
  const emailCfg = (company && company.email) || {};
  const replyTo = String(emailCfg.replyTo || '').trim();
  const g = google || {};
  return {
    clock: {
      lastFinishedAt: at,
      minutesAgo,
      running: minutesAgo !== null && minutesAgo < CLOCK_STALE_MINUTES,
      lastOk: at ? t.lastOk !== false : null
    },
    email: { ready: emailReady === true, replyTo, replyToSet: !!replyTo },
    sms: { ready: smsReady === true },
    calendar: { connected: !!g.refreshToken, watching: !!g.watchChannelId && Number(g.watchExpiry) > (Number(nowMs) || Date.now()) }
  };
}

module.exports = {
  HOUR_MS, TEST_MAX_MESSAGES, TEST_BODY_MAX, CLOCK_STALE_MINUTES,
  whenLabel, stepTimeline, testPlan, testSubject, testNote, readinessFacts
};
