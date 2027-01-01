// Be the One They Call (/be-the-one): when each email goes out, and what it says.
//
// Sequences in the CRM count hours from the moment someone is enrolled. These
// emails count from the night of the training, so they have their own rules.
// Pure: functions/index.js does the reading, claiming and sending.
//
// The life of a seat (agentTrainingSeats/{contactId}):
//   told       the dates this person was last told, or null while they wait
//   toldAt     when they were told
//   holdUntil  a VIP checkout is open: say nothing until it is paid or this passes
//   vip        true once the VIP seat is paid for
//   sent       the emails already sent for those dates
//   open       false once the training they signed up for is over
//
// After changing copy:
//   node scripts/print-agent-training-emails.js > docs/agent-training-emails.md

const ZONE = 'America/Chicago';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NIGHT_MS = 3 * HOUR;              // how long a night can run
const CLOSE_MS = 4 * DAY;               // when a finished training is closed
const VIP_CLOSE_MS = 30 * DAY;          // later for VIP: recordings may still be coming
const MIN_GAP_MS = 12 * HOUR;           // between the two nights
const HOLD_MS = 45 * MIN;               // how long an open checkout holds the confirmation
const MAX_TRIES = 3;

// The price on /be-the-one. tests/agent-training.test.mjs fails if they differ.
const VIP_PRICE = 99;

const SITE = 'https://the1pnation.com';
const CALL_URL = `${SITE}/book-a-call`;
const JOIN_URL = `${SITE}/join?role=life-insurance`;

const DISCLOSURE = 'Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.';

// ── Dates ────────────────────────────────────────────────────────────────

/** '2027-02-02T19:00' on a Central wall clock, as epoch ms. null if unreadable. */
function centralToMs(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(local || ''));
  if (!m) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (!Number.isFinite(want)) return null;
  // Guess, see what the guess reads as in Central, and correct. Twice, so a
  // guess on the other side of a clock change still lands.
  let ms = want;
  for (let i = 0; i < 2; i++) ms += want - Date.parse(`${msToCentral(ms)}:00Z`);
  return msToCentral(ms) === local ? ms : null;
}

/** The reverse, in the form a datetime-local input takes. */
function msToCentral(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const centralHour = (ms) => Number(msToCentral(ms).slice(11, 13));

const dayText = (ms) => new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: ZONE });
function timeText(ms) {
  const at = (timeZone) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
    .replace(':00', '').replace(/\u202f/g, ' ');
  return `${at(ZONE)} Central (${at('America/New_York')} Eastern)`;
}

/** The training that is ahead or under way, from config/agentTraining. Else null. */
function scheduleOf(cfg, nowMs) {
  const night1 = Number(cfg && cfg.night1) || 0;
  const night2 = Number(cfg && cfg.night2) || 0;
  if (!night1 || night2 <= night1 || nowMs > night2 + NIGHT_MS) return null;
  return { night1, night2 };
}

/** VIP is sold until the first VIP hour starts, and only once it can be delivered. */
function vipOnSale(cfg, nowMs) {
  const s = scheduleOf(cfg, nowMs);
  return !!(s && cfg.vipOn === true && cfg.emailsOn === true && cfg.vipZoomUrl && nowMs < s.night1 - HOUR);
}

const sameDates = (a, b) => (!a && !b) || !!(a && b && a.night1 === b.night1 && a.night2 === b.night2);

const LINK = /^https:\/\/[^\s"<>]+$/;
const VIDEO = /^https:\/\/((www\.|m\.)?youtube\.com\/(watch\?|shorts\/|embed\/|live\/)|youtu\.be\/|(www\.|player\.)?vimeo\.com\/|[^\s"<>]+\.(mp4|webm)(\?|$))/i;

/**
 * What an admin typed, checked against what is saved now.
 * Returns { value } to store or { error } to show.
 */
function cleanSettings(typed, saved, nowMs) {
  const url = (k) => String(typed[k] || '').trim();
  const out = {
    night1: null, night2: null,
    zoomUrl: url('zoomUrl'), vipZoomUrl: url('vipZoomUrl'), videoUrl: url('videoUrl'),
    vipOn: typed.vipOn === true, emailsOn: typed.emailsOn === true
  };
  if ([out.zoomUrl, out.vipZoomUrl, url('recordingsUrl')].some((u) => u && !LINK.test(u))) {
    return { error: 'Links must start with https:// and have no spaces.' };
  }
  if (out.videoUrl && !(LINK.test(out.videoUrl) && VIDEO.test(out.videoUrl))) {
    return { error: 'For the video, paste a YouTube or Vimeo link, or a direct link to an .mp4 file.' };
  }
  if (typed.night1 || typed.night2) {
    out.night1 = centralToMs(typed.night1);
    out.night2 = centralToMs(typed.night2);
    if (!out.night1 || !out.night2) return { error: 'Set a date and time for both nights, or clear both.' };
    if (out.night2 < out.night1 + MIN_GAP_MS) return { error: 'Night 2 has to be on a later day than night 1.' };
    // Saving again once it has started (to add the recordings) is fine.
    if (out.night1 <= nowMs && !(saved && saved.night1 === out.night1)) return { error: 'Those dates have already passed.' };
    if (!out.zoomUrl) return { error: 'Add the Zoom link. Every email about the training carries it.' };
  }
  if (out.vipOn) {
    if (!out.night1) return { error: 'Set the dates before you sell VIP seats.' };
    if (!out.vipZoomUrl) return { error: 'Add the Zoom link for the VIP hour before you sell VIP seats.' };
    if (!out.emailsOn) return { error: 'Turn the emails on before you sell VIP seats. They deliver what people pay for.' };
  }
  // Recordings belong to the training they were made at, so the next class
  // is never sent the last one's link.
  const rec = url('recordingsUrl');
  const had = (saved && saved.recordings) || null;
  if (!rec) out.recordings = null;
  else if (had && had.url === rec) out.recordings = had;
  else if (!out.night2) return { error: 'Keep the dates in place when you add the recordings, so they go to the right people.' };
  else out.recordings = { url: rec, night2: out.night2 };
  return { value: out };
}

// ── What is due ──────────────────────────────────────────────────────────

// Each reminder has a window. The clock can be late, and a reminder that
// missed its window is dropped rather than sent after it stopped being true.
// A VIP's "soon" reminder comes an hour earlier, ahead of the VIP hour.
const soon = (vip) => (vip ? 120 : 60) * MIN;
const REMINDERS = [
  { kind: 'night1Tomorrow', from: (d) => d.night1 - DAY, to: (d) => d.night1 - 3 * HOUR },
  { kind: 'night1Soon', from: (d, vip) => d.night1 - soon(vip), to: (d) => d.night1 + 10 * MIN },
  { kind: 'night2Today', from: (d) => d.night2 - 9 * HOUR, to: (d) => d.night2 - 3 * HOUR, morning: true },
  { kind: 'night2Soon', from: (d, vip) => d.night2 - soon(vip), to: (d) => d.night2 + 10 * MIN }
];

/**
 * The one thing to do for this seat right now:
 *   { kind }         send that email
 *   { close: true }  the training is over and everything has been said
 *   null             nothing yet
 */
function nextForSeat(seat, cfg, nowMs) {
  const schedule = scheduleOf(cfg, nowMs);
  const told = seat.told || null;
  const sent = seat.sent || {};
  const vip = seat.vip === true;

  // Their training is over. New dates in the settings belong to the next one,
  // so they never reach someone who signed up for the last one.
  if (told && nowMs > told.night2 + NIGHT_MS) {
    const rec = cfg && cfg.recordings;
    if (vip && !sent.recordings && rec && rec.night2 === told.night2) return { kind: 'recordings' };
    const waitingOnRecordings = vip && !sent.recordings && nowMs <= told.night2 + VIP_CLOSE_MS;
    if (sent.after || nowMs > told.night2 + CLOSE_MS) return waitingOnRecordings ? null : { close: true };
    return nowMs >= told.night2 + 15 * HOUR && centralHour(nowMs) >= 8 ? { kind: 'after' } : null;
  }

  if (!schedule) return null;
  if (!told && Number(seat.holdUntil)) return nowMs >= Number(seat.holdUntil) ? { kind: 'confirm' } : null;
  if (!sameDates(told, schedule)) return { kind: told ? 'moved' : 'announce' };

  for (const r of REMINDERS) {
    const from = r.from(told, vip);
    if (sent[r.kind] || nowMs < from || nowMs > r.to(told)) continue;
    // They were sent the dates and the link after this window opened.
    if (Number(seat.toldAt) >= from) continue;
    if (r.morning && centralHour(nowMs) < 8) continue;
    return { kind: r.kind };
  }
  return null;
}

/** What sending `kind` changes on the seat. */
function seatAfter(seat, kind, cfg, nowMs) {
  if (['confirm', 'announce', 'moved', 'vipConfirm'].includes(kind)) {
    return { told: scheduleOf(cfg, nowMs), toldAt: nowMs, holdUntil: null, sent: {} };
  }
  return { sent: { ...(seat.sent || {}), [kind]: nowMs } };
}

// ── The words ────────────────────────────────────────────────────────────

/** A first name safe to print: the form is public, so anything can be typed. */
function firstNameOf(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}\p{M}'’-]{1,30}$/u.test(first) ? first : '';
}

/**
 * { subject, body } for one email. `dates` is { night1, night2 } or null,
 * `cfg` holds the links, `nowMs` decides which nights are still ahead.
 */
function trainingEmail(kind, { name, dates, cfg = {}, vip = false, talk = false, nowMs }) {
  const first = firstNameOf(name);
  const hi = first ? `${first},` : 'Hi there,';
  const sign = 'Anthony Brown Sr.\nAligned Wealth';
  const ahead = dates ? [['Night 1, Build a longer table', dates.night1], ['Night 2, Sit down the right way', dates.night2]]
    .filter(([, ms]) => nowMs <= ms + NIGHT_MS) : [];
  const one = ahead.length === 1;
  const when = ahead.map(([label, ms]) => [label, `${dayText(ms)}, ${timeText(ms)}`,
    ...(vip ? [`VIP hour first, at ${timeText(ms - HOUR)}`] : [])].join('\n')).join('\n\n');
  const main = `Your Zoom link, for ${one ? 'the night' : 'both nights'}:\n${cfg.zoomUrl}`;
  const links = vip ? [`Your VIP hour link. Please keep this one to yourself:\n${cfg.vipZoomUrl}`, main] : [main];
  const bring = 'Bring something to write with, and one family situation you got stuck on. Leave the names out.';
  const talkNote = talk ? [`You also asked to talk about the team. Pick a time that works for you:\n${CALL_URL}`] : [];
  const mail = (subject, parts, { disclose = false } = {}) => ({
    subject, body: [hi, ...parts, sign, ...(disclose ? [DISCLOSURE] : [])].join('\n\n')
  });

  switch (kind) {
    case 'confirm':
      return mail('Your seat is saved', [
        'You are in. Here is everything you need.',
        when, ...links,
        `Put ${one ? 'it' : 'both'} on your calendar now, while you are looking at it.`,
        bring, ...talkNote
      ], { disclose: talk });
    case 'vipConfirm':
      return mail('Your VIP seat is confirmed', [
        'Your payment went through and your VIP seat is set. Here is everything you need.',
        when, ...links,
        'The VIP hour is yours to ask me anything about how you work with families. Reply to this email with your question ahead of time and I will have it in front of me.',
        'The recordings of both nights come to this address after night two.',
        bring, ...talkNote
      ], { disclose: talk });
    case 'confirmWaiting':
      return mail('Your seat is saved', [
        'You are in. The next dates are being set, and I will email them to you with the Zoom link as soon as they are.',
        'Until then, think about one question families ask you over and over. We will use it on night one.',
        ...talkNote
      ], { disclose: talk });
    case 'announce':
      return mail('The dates are set', [
        'You saved a seat for Be the One They Call, and now it has dates.',
        when, ...links, bring
      ]);
    case 'moved':
      return mail('New dates for the training', [
        'The dates for Be the One They Call have changed. Your seat is still yours. Please use these and ignore the earlier ones.',
        when, ...links,
        vip ? 'If the new dates do not work for you, reply to this email and we will make it right.'
          : 'If you can no longer make it, there is nothing you need to do.'
      ]);
    case 'night1Tomorrow':
      return mail('Night one is almost here', [
        `We start ${dayText(dates.night1)} at ${timeText(dates.night1)}.${vip ? ` Your VIP hour is first, at ${timeText(dates.night1 - HOUR)}.` : ''}`,
        'We are working on how to teach one useful thing to a room, so the families who need you already know who you are.',
        'One thing to do before then: write down a question families ask you all the time. That is your first lesson.',
        ...links
      ]);
    case 'night1Soon':
    case 'night2Soon': {
      const n1 = kind === 'night1Soon';
      const ms = n1 ? dates.night1 : dates.night2;
      return mail(vip ? 'Your VIP hour is coming up' : `Night ${n1 ? 'one' : 'two'} starts soon`, vip ? [
        `VIP hour at ${timeText(ms - HOUR)}:\n${cfg.vipZoomUrl}`,
        `Night ${n1 ? 'one' : 'two'} at ${timeText(ms)}:\n${cfg.zoomUrl}`,
        'Come with your questions.'
      ] : [
        `We start at ${timeText(ms)}. Here is the link:\n${cfg.zoomUrl}`,
        n1 ? 'Have your question ready, and something to write with.' : 'Have the situation you got stuck on ready. Leave the names out.'
      ]);
    }
    case 'night2Today':
      return mail('Night two is tonight', [
        `We are back at ${timeText(dates.night2)}.${vip ? ` Your VIP hour is first, at ${timeText(dates.night2 - HOUR)}.` : ''}`,
        'Tonight is the sit-down itself: what to ask, how to do the math with a family, and how to explain the options in plain words.',
        'If you missed night one, come anyway.',
        ...links
      ]);
    case 'after':
      return mail('What to do with this now', [
        'Thank you for saving a seat this week, whether you made both nights, one, or neither.',
        'Here is the smallest next step. Pick one question families ask you. Write a two-minute answer. Give it to one room in the next seven days, even if the room is three people.',
        'Before you post anything publicly, check what your company has to approve.',
        ...(vip ? ['Your recordings come in a separate email.'] : []),
        `And as I said, I am building a team at Aligned Wealth. If you want to talk about it, pick a time here. You will not be asked to decide on that call.\n${CALL_URL}`,
        `If you are not licensed yet, this is how that path works:\n${JOIN_URL}`,
        'If you are happy where you are, go use it there. I would love to hear how it went. Just reply.'
      ], { disclose: true });
    case 'recordings':
      return mail('Your recordings', [
        `Here are both nights, yours to keep:\n${cfg.recordings && cfg.recordings.url}`,
        'Start with night one, and stop it when you have your first lesson. Go teach that one before you watch the rest.'
      ]);
    default:
      throw new Error(`Unknown training email: ${kind}`);
  }
}

const EMAIL_KINDS = ['confirm', 'vipConfirm', 'confirmWaiting', 'announce', 'moved', ...REMINDERS.map((r) => r.kind), 'after', 'recordings'];

module.exports = {
  ZONE, HOUR, HOLD_MS, MAX_TRIES, VIP_PRICE, EMAIL_KINDS, DISCLOSURE,
  centralToMs, msToCentral, scheduleOf, vipOnSale, sameDates, cleanSettings,
  nextForSeat, seatAfter, firstNameOf, trainingEmail
};
