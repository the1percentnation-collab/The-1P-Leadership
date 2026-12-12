// What the sequences did, and whether they are ready to run. Pure: no
// imports, no DOM, no network, so the Sequences page and
// tests/sequence-results.test.mjs read the same arithmetic.
//
// Two questions the page could not answer before:
//
//   1. "Is this sequence working?" The list showed how many people were in a
//      sequence right now and nothing about what happened to the rest. Every
//      enrollment already records how it ended (functions/index.js writes
//      `status` and `stoppedReason`); sequenceResults() counts them.
//   2. "Can I switch one on?" A sequence that is on while the clock is down,
//      or while replies go to an inbox the CRM cannot see, looks fine and
//      does the wrong thing. readinessChecks() turns the server's facts
//      (getSequenceReadiness) into a short list, each line with its fix.

// The engine's own words for why a sequence stopped (stopEnrollmentsForContact
// in functions/index.js). A reply by any channel is the outcome a sequence is
// written for, so an inbound call counts with the replies.
export function stopKind(reason) {
  const r = String(reason || '').trim().toLowerCase();
  if (/^replied\b/.test(r) || r === 'called in') return 'replied';
  if (r === 'booked an appointment') return 'booked';
  if (r === 'made a purchase') return 'bought';
  return 'other';
}

const blank = () => ({ started: 0, active: 0, finished: 0, replied: 0, booked: 0, bought: 0, stopped: 0 });

/**
 * Per sequence: how many people started it and how each one ended.
 *
 *   started   everyone ever enrolled
 *   active    still in it
 *   finished  ran every step with no response
 *   replied   stopped by a reply or an inbound call
 *   booked    stopped by a booked appointment
 *   bought    stopped by a purchase
 *   stopped   stopped for any other reason (by hand, superseded, opted out)
 */
export function sequenceResults(enrollments) {
  const out = {};
  (Array.isArray(enrollments) ? enrollments : []).forEach((e) => {
    if (!e || !e.sequenceId) return;
    const r = out[e.sequenceId] || (out[e.sequenceId] = blank());
    r.started += 1;
    if (e.status === 'active') r.active += 1;
    else if (e.status === 'completed') r.finished += 1;
    else if (e.status === 'stopped') {
      const kind = stopKind(e.stoppedReason);
      if (kind === 'other') r.stopped += 1; else r[kind] += 1;
    } else r.stopped += 1;
  });
  return out;
}

/** People who answered in a way the sequence was written to earn. */
export function responded(r) {
  return r ? r.replied + r.booked + r.bought : 0;
}

/**
 * The share of people who responded, among those whose run is over. Someone
 * still in the sequence has not had the chance to answer the later steps, so
 * counting them would understate every sequence that is still running.
 * null until five runs are over: a rate from two people is noise.
 */
export function responseRate(r) {
  if (!r) return null;
  const over = r.started - r.active;
  if (over < 5) return null;
  return Math.round((responded(r) / over) * 100);
}

const n = (count, one, many) => `${count} ${count === 1 ? one : (many || one)}`;

/** The one-line version for the list: "12 started · 4 in progress · 3 replied". */
export function resultsLine(r) {
  if (!r || !r.started) return 'Nobody has started it yet';
  const parts = [`${r.started} started`];
  if (r.active) parts.push(`${r.active} in progress`);
  if (r.replied) parts.push(`${r.replied} replied`);
  if (r.booked) parts.push(`${r.booked} booked`);
  if (r.bought) parts.push(`${r.bought} bought`);
  return parts.join(' · ');
}

/** The longer version for the editor, with what the short one leaves out. */
export function resultsDetail(r) {
  if (!r || !r.started) return 'Nobody has started this sequence yet. Results appear here once someone has.';
  const rate = responseRate(r);
  const over = r.started - r.active;
  const bits = [
    `${n(r.started, 'person', 'people')} started.`,
    r.active ? `${r.active} still in progress.` : '',
    `${r.replied} replied, ${r.booked} booked, ${r.bought} bought.`,
    `${r.finished} finished every step without answering.`,
    r.stopped ? `${r.stopped} stopped for another reason.` : '',
    rate === null
      ? (over ? `Response rate appears after 5 runs are over (${over} so far).` : '')
      : `Response rate: ${rate}% of the ${over} whose run is over.`
  ];
  return bits.filter(Boolean).join(' ');
}

// ── Ready to go live ─────────────────────────────────────────────────────

const ago = (m) => (m < 1 ? 'under a minute ago' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`);

/**
 * The go-live list. `facts` is what getSequenceReadiness returned (null when
 * it could not be reached); `sequences` is the page's own list.
 *
 * Each item: { id, state, title, detail }. state is 'ok', 'fix' (a sequence
 * switched on now would misbehave) or 'note' (worth knowing, blocks nothing).
 */
export function readinessChecks(facts, sequences) {
  const seqs = Array.isArray(sequences) ? sequences : [];
  const on = seqs.filter((s) => s && s.active !== false);
  const usesText = seqs.some((s) => (s.steps || []).some((st) => st && st.channel === 'sms'));
  const usesBooking = seqs.some((s) => s && s.stopOnBooking !== false);
  const items = [];
  if (!facts) {
    items.push({ id: 'unknown', state: 'note', title: 'Could not check', detail: 'The readiness check did not answer. Reload the page to try again.' });
  } else {
    const c = facts.clock || {};
    if (c.lastFinishedAt == null) {
      items.push({ id: 'clock', state: 'fix', title: 'Automation clock', detail: 'It has never run. Every step after the first waits on it. Set it up from docs/crm-clock.md.' });
    } else if (!c.running) {
      items.push({ id: 'clock', state: 'fix', title: 'Automation clock', detail: `It last ran ${ago(Number(c.minutesAgo) || 0)}. Steps after the first are waiting on it. See docs/crm-clock.md.` });
    } else if (c.lastOk === false) {
      items.push({ id: 'clock', state: 'fix', title: 'Automation clock', detail: `It ran ${ago(Number(c.minutesAgo) || 0)}, and part of that run failed. The function log for runAutomationTick names the step.` });
    } else {
      items.push({ id: 'clock', state: 'ok', title: 'Automation clock', detail: `Running. Last ran ${ago(Number(c.minutesAgo) || 0)}.` });
    }

    const e = facts.email || {};
    items.push(e.ready
      ? { id: 'email', state: 'ok', title: 'Email sending', detail: 'Set up.' }
      : { id: 'email', state: 'fix', title: 'Email sending', detail: 'Not set up, so no sequence email can go out.' });
    items.push(e.replyToSet
      ? { id: 'replyTo', state: 'ok', title: 'Where replies go', detail: `Replies go to ${e.replyTo}.` }
      : { id: 'replyTo', state: 'fix', title: 'Where replies go', detail: 'No Reply-to is saved, so replies go to your login address. If the CRM cannot see that inbox, a reply will not show on the contact and will not stop the sequence. Save one in CRM > Settings > Email.' });

    const cal = facts.calendar || {};
    if (cal.connected) {
      items.push({ id: 'calendar', state: 'ok', title: 'Google Calendar', detail: 'Connected, so a booked call stops the follow-up.' });
    } else if (usesBooking) {
      items.push({ id: 'calendar', state: 'fix', title: 'Google Calendar', detail: 'Not connected. A call booked on your calendar will not stop a sequence until it is. Connect it in CRM > Settings > Google Calendar.' });
    }

    if (usesText) {
      const s = facts.sms || {};
      items.push(s.ready
        ? { id: 'sms', state: 'ok', title: 'Texts', detail: 'Set up. Text steps wait for your quiet hours to end.' }
        : { id: 'sms', state: 'fix', title: 'Texts', detail: 'Not set up. Text steps are skipped and say so on the contact. Email and task steps are unaffected.' });
    }
  }

  items.push({
    id: 'sequences', state: 'note', title: 'Sequences',
    detail: !seqs.length ? 'None yet.'
      : !on.length ? `All ${seqs.length} are paused. Nothing is being sent.`
        : `${on.length} of ${seqs.length} ${on.length === 1 ? 'is' : 'are'} on.`
  });

  const fixes = items.filter((i) => i.state === 'fix').length;
  return { items, fixes, ready: !!facts && fixes === 0 };
}

/** The heading over the list. */
export function readinessHeadline(result) {
  if (!result) return '';
  if (result.items.some((i) => i.id === 'unknown')) return 'Go-live check';
  if (result.ready) return 'Go-live check: ready';
  return `Go-live check: ${n(result.fixes, 'thing', 'things')} to fix first`;
}
