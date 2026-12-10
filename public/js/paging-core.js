// Paging helpers shared by the CRM and members pages. Pure, so the node
// tests can import this file directly.
//
// Two kinds of paging live here:
//  - render paging: the rows are already in memory (search and filters need
//    them all), but only the first `shown` are drawn, with a "Show more" row.
//  - load paging: only the newest `cap` documents are read, and "Load
//    earlier" asks again with a bigger cap.

export const PAGE = Object.freeze({
  list: 100,      // CRM list view rows
  column: 40,     // cards per board column
  timeline: 150,  // newest notes / activities / texts on a contact card
  thread: 100,    // newest texts in an inbox thread
  inbox: 100,     // newest conversations in the inbox
  side: 50,       // dialer side panels
  members: 48     // member directory cards
});

/** The first `shown` rows, and how many are left undrawn. */
export function pageOf(rows, shown) {
  const list = Array.isArray(rows) ? rows : [];
  const n = Math.max(0, Math.floor(Number(shown) || 0));
  return { rows: list.slice(0, n), remaining: Math.max(0, list.length - n) };
}

/** A capped read that came back full may have older rows behind it. */
export function mayHaveMore(rows, cap) {
  return !!cap && Array.isArray(rows) && rows.length >= cap;
}

/** Each "Load earlier" doubles the window, up to a ceiling. */
export function nextCap(cap, ceiling = 5000) {
  const cur = Math.max(1, Math.floor(Number(cap) || 0));
  return Math.min(cur * 2, ceiling);
}

/** "Show 60 more" style label: the next step, never more than what is left. */
export function moreLabel(remaining, step, noun = '') {
  const n = Math.min(remaining, step);
  return `Show ${n} more${noun ? ' ' + noun : ''}${remaining > n ? ` (${remaining} left)` : ''}`;
}
