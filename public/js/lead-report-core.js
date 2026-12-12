// lead-report-core.js: the arithmetic behind the dashboard's "Where leads
// come from" report. Pure, so it runs in the browser and in node tests
// (tests/lead-report.test.mjs).
//
// The report follows a group of leads through: of the people who arrived in
// the period, how many booked a call, how many became customers, and what
// they have paid. It reads what the CRM records on its own (a booked
// appointment, a purchase, a deal marked won), so nothing depends on anyone
// remembering to move a stage by hand.

export const NOT_RECORDED = 'Not recorded';

export const PERIODS = [
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: '365', label: 'Last 12 months', days: 365 },
  { id: 'all', label: 'All time', days: 0 }
];

export const VIEWS = [
  { id: 'source', label: 'Form or list', head: 'Source' },
  { id: 'channel', label: 'How they found you', head: 'Channel' },
  { id: 'campaign', label: 'Campaign', head: 'Campaign' }
];

/** Milliseconds from a Firestore Timestamp, a Date, a number, or 0. */
export function ms(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

/** When the period starts, in ms. 0 means all time. */
export function periodStart(periodId, nowMs = Date.now()) {
  const p = PERIODS.find((x) => x.id === periodId);
  return p && p.days ? nowMs - p.days * 86400000 : 0;
}

/** The row a contact belongs to in a view. null leaves them out of it. */
export function keyOf(contact, view) {
  const a = (contact && contact.attribution) || null;
  if (view === 'channel') return (a && a.channel) || NOT_RECORDED;
  if (view === 'campaign') return (a && a.campaign) || null;
  return (contact && contact.source) || 'Unknown';
}

/**
 * leadReport({ contacts, opps, appts, view, sinceMs })
 *   -> { rows: [{ key, leads, booked, customers, revenue }], totals }
 *
 * - leads: contacts created at or after sinceMs. A contact with no creation
 *   date counts only for all time.
 * - booked: those leads with at least one appointment that was not cancelled.
 * - customers: those leads who bought (a recorded purchase), sit in the
 *   Customer stage, or have a deal marked won.
 * - revenue: per lead, the larger of recorded purchases and deals marked won,
 *   so a sale that was both charged and marked won is counted once.
 */
export function leadReport({ contacts = [], opps = [], appts = [], view = 'source', sinceMs = 0 } = {}) {
  const booked = new Set();
  appts.forEach((a) => {
    if (a && a.contactId && a.status !== 'cancelled' && a.status !== 'canceled') booked.add(a.contactId);
  });
  const won = new Map();
  opps.forEach((o) => {
    if (!o || o.status !== 'won' || !o.contactId) return;
    won.set(o.contactId, (won.get(o.contactId) || 0) + (Number(o.amountPaid || o.value || 0) || 0));
  });

  const byKey = new Map();
  const totals = { leads: 0, booked: 0, customers: 0, revenue: 0 };
  contacts.forEach((c) => {
    if (!c) return;
    if (sinceMs && !(ms(c.createdAt) >= sinceMs)) return;
    const key = keyOf(c, view);
    if (key == null) return;
    const row = byKey.get(key) || { key, leads: 0, booked: 0, customers: 0, revenue: 0 };
    const paid = Math.max(Number(c.lifetimeValue) || 0, won.get(c.id) || 0);
    const isCustomer = c.stage === 'customer' || Number(c.purchaseCount) > 0 || won.has(c.id);
    row.leads++; totals.leads++;
    if (booked.has(c.id)) { row.booked++; totals.booked++; }
    if (isCustomer) { row.customers++; totals.customers++; }
    row.revenue += paid; totals.revenue += paid;
    byKey.set(key, row);
  });

  const rows = [...byKey.values()].sort((a, b) =>
    b.revenue - a.revenue || b.customers - a.customers || b.booked - a.booked || b.leads - a.leads ||
    String(a.key).localeCompare(String(b.key)));
  return { rows, totals };
}

/** A share of the leads, as "12%". "0%" when there are no leads. */
export function pct(part, whole) {
  return whole ? Math.round((part / whole) * 100) + '%' : '0%';
}

/**
 * One line for the contact card: "Paid social · facebook / paid · campaign
 * spring-audit · landed on /corporate". '' when nothing was recorded.
 */
export function describeFirstTouch(a) {
  if (!a || !a.channel) return '';
  const parts = [a.channel];
  const via = [a.source, a.medium].filter(Boolean).join(' / ');
  if (via) parts.push(via);
  if (a.campaign) parts.push('campaign ' + a.campaign);
  if (a.content) parts.push('ad ' + a.content);
  if (a.referrer && a.referrer !== a.source) parts.push('from ' + a.referrer);
  if (a.landing) parts.push('landed on ' + a.landing);
  return parts.join(' · ');
}
