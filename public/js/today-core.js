// Today: the short list of who needs the owner, in the order to work it.
//
// The dashboard's reports answer "how is the business doing". This answers
// "what do I do in the next hour". It is ranked by how close each item is to
// a signed client, because the goal is one annual program, not a clean inbox:
//
//   1. scorecard  a scorecard promised within 48 hours of an Audit session
//   2. session    a conversation on the calendar today
//   3. outcome    a session that happened and has no outcome recorded
//   4. hot        someone who asked for a conversation and has not had one
//   5. reply      someone who wrote back and has not been read
//   6. nextstep   an open deal with nothing on the calendar
//   7. task       a task due today or overdue
//
// One row per person: a contact who is both a hot lead and has a task due
// shows once, at the higher rank, with the rest folded underneath.
//
// Pure by design (no Firebase, no DOM): crm-dashboard.js loads the records
// and renders, this decides what is on the list, so tests can pin the rules.

import { dueAt as scorecardDueAt } from './scorecard-core.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;

export const RANK = { scorecard: 1, session: 2, outcome: 3, hot: 4, reply: 5, nextstep: 6, task: 7 };

export const KIND_LABEL = {
  scorecard: 'Scorecard owed',
  session: 'Today',
  outcome: 'Record the outcome',
  hot: 'Hot lead',
  reply: 'Reply waiting',
  nextstep: 'No next step',
  task: 'Task'
};

/** The tags that mean "this person asked for a conversation", most valuable first. */
export const HOT_TAGS = [
  { tag: 'Alignment Audit', label: 'Asked for an Alignment Audit' },
  { tag: 'Speaking Request', label: 'Asked about speaking' },
  { tag: 'Focus Tax: Team', label: 'Asked for the team Focus Tax report' },
  { tag: 'Priority Lead', label: 'Leads a team and took the assessment' },
  { tag: 'Insurance', label: 'Asked about insurance' },
  { tag: 'Contact Form', label: 'Sent a message through the site' }
];

/** How long a new request stays on the list before it is the quiet-lead sequence's job. */
export const HOT_WINDOW_DAYS = 14;
/** How far back a held session is still chased for its outcome or its scorecard. */
export const LOOKBACK_DAYS = 14;
/** The scorecard promise. */
export const SCORECARD_HOURS = 48;

const CLOSED_STAGES = new Set(['customer', 'lost']);

/** Epoch ms from a Firestore Timestamp, a Date, a number or an ISO string. 0 when unknown. */
export function ms(v) {
  if (!v) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime() || 0;
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
}

export function startOfDay(now) { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function endOfDay(now) { const d = new Date(now); d.setHours(23, 59, 59, 999); return d.getTime(); }

/** "just now", "3h ago", "2d ago". */
export function ago(then, now) {
  const diff = now - then;
  if (!then || diff < 0) return '';
  if (diff < HOUR) return diff < 5 * 60000 ? 'just now' : `${Math.round(diff / 60000)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  return `${Math.floor(diff / DAY)}d ago`;
}

/** "in 5h", "in 2d", or "3h overdue". */
export function until(then, now) {
  const diff = then - now;
  const abs = Math.abs(diff);
  const span = abs < HOUR ? `${Math.max(1, Math.round(abs / 60000))}m`
    : abs < DAY ? `${Math.floor(abs / HOUR)}h` : `${Math.floor(abs / DAY)}d`;
  return diff >= 0 ? `in ${span}` : `${span} overdue`;
}

/** "due in 17h" or "14h overdue", to finish a sentence about a deadline. */
export function dueText(then, now) {
  const u = until(then, now);
  return then >= now ? `due ${u}` : u;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtTime = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const money = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
const contactHref = (id) => `/contact?id=${encodeURIComponent(id)}`;
const tagsOf = (c) => (Array.isArray(c && c.tags) ? c.tags : []);
const live = (a) => a && a.status !== 'canceled' && a.status !== 'cancelled';

/** The first hot tag a contact carries, or null. */
export function hotTagOf(contact) {
  const tags = tagsOf(contact);
  return HOT_TAGS.find((h) => tags.includes(h.tag)) || null;
}

/**
 * Build the list.
 *
 * Every input is optional and may be empty: a company with no scorecards, or
 * an admin who cannot read them, still gets the rest of the list.
 *
 * Returns { items, counts, total }. Each item:
 *   { key, kind, rank, contactId, name, why, when, urgent, href, cta, also }
 */
export function buildToday({
  contacts = [], tasks = [], appts = [], opps = [], scorecards = [], conversations = [], now = Date.now()
} = {}) {
  const sod = startOfDay(now);
  const eod = endOfDay(now);
  const byId = new Map(contacts.filter((c) => c && c.id).map((c) => [c.id, c]));
  const nameOf = (id, fallback) => {
    const c = id ? byId.get(id) : null;
    return (c && (c.name || c.email)) || fallback || 'Unnamed';
  };
  const raw = [];

  const apptsOf = new Map();
  appts.filter(live).forEach((a) => {
    if (!a.contactId) return;
    if (!apptsOf.has(a.contactId)) apptsOf.set(a.contactId, []);
    apptsOf.get(a.contactId).push(a);
  });
  const openTasks = tasks.filter((t) => t && t.status !== 'done');

  // 1. Scorecards. A draft with a session date that has passed, and an Audit
  // session that was held with no scorecard started at all.
  const scorecardContacts = new Set();
  scorecards.forEach((s) => {
    if (!s) return;
    if (s.contactId) scorecardContacts.add(s.contactId);
    if (s.status === 'delivered') return;
    const due = scorecardDueAt(s.sessionDate);
    if (due == null) return;
    // Not owed until the session has happened.
    if (due - SCORECARD_HOURS * HOUR > eod) return;
    raw.push({
      key: `scorecard:${s.id}`, kind: 'scorecard', contactId: s.contactId || null,
      name: s.orgName || s.preparedFor || nameOf(s.contactId, 'Alignment Scorecard'),
      why: `The scorecard from the ${fmtDay(due - SCORECARD_HOURS * HOUR)} session is ${dueText(due, now)}.`,
      when: until(due, now), urgent: now > due || due - now < DAY, sort: due,
      href: `/scorecards.html?id=${encodeURIComponent(s.id)}`, cta: 'Write it'
    });
  });
  contacts.forEach((c) => {
    if (!c || !c.id || !tagsOf(c).includes('Alignment Audit') || scorecardContacts.has(c.id)) return;
    const held = (apptsOf.get(c.id) || [])
      .map((a) => ms(a.startAt))
      .filter((t) => t && t < now && t >= now - LOOKBACK_DAYS * DAY)
      .sort((a, b) => b - a)[0];
    if (!held) return;
    const due = held + SCORECARD_HOURS * HOUR;
    raw.push({
      key: `scorecard-new:${c.id}`, kind: 'scorecard', contactId: c.id, name: nameOf(c.id),
      why: `Audit session on ${fmtDay(held)}. No scorecard started. ${cap(dueText(due, now))}.`,
      when: until(due, now), urgent: true, sort: due,
      href: '/scorecards.html', cta: 'Start it'
    });
  });

  // 2 and 3. Sessions today, and held sessions still marked as scheduled.
  appts.filter(live).forEach((a) => {
    const at = ms(a.startAt);
    if (!at || a.status !== 'scheduled') return;
    const who = a.contactName || nameOf(a.contactId, a.title || 'Appointment');
    if (at >= sod && at <= eod) {
      raw.push({
        key: `session:${a.id}`, kind: 'session', contactId: a.contactId || null, name: who,
        why: `${a.title || 'Appointment'} at ${fmtTime(at)}.`,
        when: fmtTime(at), urgent: at > now && at - now < 2 * HOUR, sort: at,
        href: a.contactId ? contactHref(a.contactId) : '/calendar.html', cta: 'Prepare'
      });
    } else if (a.contactId && at < sod && at >= now - LOOKBACK_DAYS * DAY) {
      // Only a session with a person on it: a calendar block has no outcome.
      raw.push({
        key: `outcome:${a.id}`, kind: 'outcome', contactId: a.contactId || null, name: who,
        why: `${a.title || 'Appointment'} on ${fmtDay(at)} has no outcome recorded. Mark it done and set the next step.`,
        when: ago(at, now), urgent: false, sort: at,
        href: contactHref(a.contactId), cta: 'Close it out'
      });
    }
  });

  // 4. Hot leads: asked for a conversation, and no person has reached them
  // since. A sequence email is outreach but it is not the conversation, so a
  // task the sequence left for the owner keeps the lead on the list.
  contacts.forEach((c) => {
    if (!c || !c.id || CLOSED_STAGES.has(c.stage)) return;
    const hot = hotTagOf(c);
    if (!hot) return;
    const arrived = ms(c.createdAt);
    if (!arrived || arrived < now - HOT_WINDOW_DAYS * DAY) return;
    // They booked: the session row carries it from here.
    if ((apptsOf.get(c.id) || []).some((a) => ms(a.startAt) >= arrived)) return;
    const reached = c.lastContactDirection === 'out' && ms(c.lastContactedAt) > arrived;
    const dueTask = openTasks.find((t) => t.contactId === c.id && ms(t.dueAt) && ms(t.dueAt) <= eod);
    if (reached && !dueTask) return;
    raw.push({
      key: `hot:${c.id}`, kind: 'hot', contactId: c.id, name: nameOf(c.id),
      why: `${hot.label} ${ago(arrived, now)}. ${reached ? `Task: ${dueTask.title || 'follow up'}.` : 'No reply from you yet.'}`,
      when: ago(arrived, now), urgent: now - arrived < DAY,
      sort: HOT_TAGS.indexOf(hot) * 1e15 - arrived,
      href: contactHref(c.id), cta: 'Reach out'
    });
  });

  // 5. Replies nobody has read.
  contacts.forEach((c) => {
    if (!c || !c.id || !(Number(c.emailUnreadCount) > 0)) return;
    const at = ms(c.lastEmailAt);
    raw.push({
      key: `reply-email:${c.id}`, kind: 'reply', contactId: c.id, name: nameOf(c.id),
      why: `Emailed you${at ? ' ' + ago(at, now) : ''}. Unread.`,
      when: at ? ago(at, now) : '', urgent: false, sort: at || now,
      href: contactHref(c.id), cta: 'Read it'
    });
  });
  conversations.forEach((v) => {
    if (!v || !v.id || !(Number(v.unreadCount) > 0)) return;
    const at = ms(v.lastMessageAt);
    raw.push({
      key: `reply-sms:${v.id}`, kind: 'reply', contactId: byId.has(v.id) ? v.id : null,
      name: nameOf(v.id, v.contactName || v.contactPhone || 'Text message'),
      why: `Texted you${at ? ' ' + ago(at, now) : ''}. Unread.`,
      when: at ? ago(at, now) : '', urgent: false, sort: at || now,
      href: '/conversations.html', cta: 'Read it'
    });
  });

  // 6. Open deals with nothing ahead of them on the calendar.
  opps.forEach((o) => {
    if (!o || !o.id || o.status !== 'open') return;
    const hasAppt = o.contactId && (apptsOf.get(o.contactId) || []).some((a) => a.status === 'scheduled' && ms(a.startAt) >= now);
    const hasTask = o.contactId && openTasks.some((t) => t.contactId === o.contactId && ms(t.dueAt) >= sod);
    if (hasAppt || hasTask) return;
    const value = Number(o.value) || 0;
    raw.push({
      key: `nextstep:${o.id}`, kind: 'nextstep', contactId: o.contactId || null,
      name: o.contactName || nameOf(o.contactId, o.title || 'Open deal'),
      why: `Open deal${o.title ? `: ${o.title}` : ''}${value ? ` (${money(value)})` : ''}. Nothing on the calendar.`,
      when: value ? money(value) : '', urgent: false, sort: -value,
      href: o.contactId ? contactHref(o.contactId) : '/opportunities.html', cta: 'Set the next step'
    });
  });

  // 7. Tasks due today or overdue.
  openTasks.forEach((t) => {
    const due = ms(t.dueAt);
    if (!t.id || !due || due > eod) return;
    const overdue = due < sod;
    const who = t.contactName || (t.contactId ? nameOf(t.contactId) : '');
    const state = overdue ? `Overdue since ${fmtDay(due)}.` : 'Due today.';
    raw.push({
      key: `task:${t.id}`, kind: 'task', contactId: t.contactId || null,
      // A task with nobody on it is its own headline.
      name: who || t.title || 'Task',
      why: who ? `${t.title || 'Task'}. ${state}` : state,
      when: overdue ? `${Math.max(1, Math.floor((sod - due) / DAY) + 1)}d overdue` : 'today',
      urgent: false, sort: due,
      href: t.contactId ? contactHref(t.contactId) : '/tasks.html', cta: 'Do it'
    });
  });

  raw.forEach((r) => { r.rank = RANK[r.kind]; });
  raw.sort((a, b) => a.rank - b.rank || a.sort - b.sort);

  // One row per person, at their highest rank.
  const items = [];
  const seen = new Map();
  raw.forEach((r) => {
    const first = r.contactId ? seen.get(r.contactId) : null;
    if (first) {
      // The hot row already names its task.
      if (!(first.kind === 'hot' && r.kind === 'task')) first.also.push(r.why);
      return;
    }
    const item = { ...r, also: [] };
    delete item.sort;
    if (r.contactId) seen.set(r.contactId, item);
    items.push(item);
  });

  const counts = Object.fromEntries(Object.keys(RANK).map((k) => [k, 0]));
  items.forEach((i) => { counts[i.kind]++; });
  return { items, counts, total: items.length };
}

/** The one-line summary above the list. */
export function todaySummary({ total, counts }) {
  if (!total) return 'Nothing is waiting on you.';
  const parts = [];
  const say = (n, one, many) => { if (n) parts.push(`${n} ${n === 1 ? one : many}`); };
  say(counts.scorecard, 'scorecard owed', 'scorecards owed');
  say(counts.session, 'session today', 'sessions today');
  say(counts.outcome, 'session to close out', 'sessions to close out');
  say(counts.hot, 'hot lead', 'hot leads');
  say(counts.reply, 'reply waiting', 'replies waiting');
  say(counts.nextstep, 'deal with no next step', 'deals with no next step');
  say(counts.task, 'task due', 'tasks due');
  return parts.join(' · ');
}
