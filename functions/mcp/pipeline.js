// The CRM half of the owner's Monday digest.
//
// The digest used to cover the member portal only: signups, course progress,
// capstones. This adds the pipeline: who came in last week and from where,
// which calls are on the calendar, who bought, where recruits are sitting,
// and what follow-up is overdue. Read-only, and every part is read on its
// own, so one failed query costs one line of the digest, not the digest.

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const STUCK_DAYS = 14;
const HOT_TAGS = ['Alignment Audit', 'Speaking Request', 'Priority Lead'];
const RECRUIT_TRACKS = { financial: 'Financial Team', coach: 'Coaching Team', unsorted: 'Not sorted yet' };
// Stages nobody is waiting in.
const RECRUIT_RESTING = ['closed', 'field_training', 'delivering'];
const CHICAGO = 'America/Chicago';

const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0));
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const who = (c) => c.name || c.email || 'Unnamed';

function tally(list, keyOf) {
  const m = new Map();
  list.forEach((x) => { const k = keyOf(x); m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function when(msValue) {
  return new Date(msValue).toLocaleString('en-US', { timeZone: CHICAGO, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Everything the pipeline section says, as plain data. `problems` names any
 * part that could not be read, so the digest says so instead of showing a
 * confident zero.
 */
async function collectPipeline(db, companyId, now = Date.now()) {
  const out = {
    ok: false, problems: [],
    newLeads: [], bySource: [], byChannel: [], hot: [],
    callsAhead: [], bookedThisWeek: 0,
    buyers: [], recruits: [], stuckRecruits: [],
    overdueTasks: 0, oldestOverdue: null
  };
  if (!companyId) { out.problems.push('no CRM company is set up yet'); return out; }
  const co = db.collection('companies').doc(String(companyId));
  const since = new Date(now - WEEK_MS);
  const part = async (label, fn) => {
    try { await fn(); } catch (e) { out.problems.push(label); console.warn('[digest pipeline]', label, e && e.message); }
  };

  await part('new leads', async () => {
    const leads = rows(await co.collection('contacts').where('createdAt', '>=', since).get());
    out.newLeads = leads;
    out.bySource = tally(leads, (c) => c.source || 'Unknown');
    out.byChannel = tally(leads, (c) => (c.attribution && c.attribution.channel) || 'Not recorded');
    out.hot = leads
      .filter((c) => Array.isArray(c.tags) && c.tags.some((t) => HOT_TAGS.includes(t)))
      .map((c) => ({ name: who(c), email: c.email || null, company: c.companyName || null, why: c.tags.filter((t) => HOT_TAGS.includes(t)).join(', ') }));
  });

  await part('calls on the calendar', async () => {
    const ahead = rows(await co.collection('appointments')
      .where('startAt', '>=', new Date(now)).where('startAt', '<=', new Date(now + WEEK_MS)).get());
    out.callsAhead = ahead
      .filter((a) => (a.status || 'scheduled') === 'scheduled')
      .sort((a, b) => ms(a.startAt) - ms(b.startAt))
      .map((a) => ({ title: a.title || 'Appointment', with: a.contactName || null, at: when(ms(a.startAt)) }));
    const made = rows(await co.collection('appointments').where('createdAt', '>=', since).get());
    // The CRM writes 'canceled'; an older import may carry the other spelling.
    out.bookedThisWeek = made.filter((a) => !['canceled', 'cancelled'].includes(a.status || 'scheduled')).length;
  });

  await part('purchases', async () => {
    const bought = rows(await co.collection('contacts').where('lastPurchaseAt', '>=', since).get());
    out.buyers = bought
      .sort((a, b) => ms(b.lastPurchaseAt) - ms(a.lastPurchaseAt))
      .map((c) => ({ name: who(c), what: c.lastPurchaseLabel || 'an order', first: ms(c.customerSince) >= since.getTime() }));
  });

  await part('recruits', async () => {
    const recruits = rows(await co.collection('contacts').where('recruitTrack', 'in', Object.keys(RECRUIT_TRACKS)).get());
    out.recruits = Object.keys(RECRUIT_TRACKS).map((t) => {
      const mine = recruits.filter((r) => r.recruitTrack === t);
      return {
        team: RECRUIT_TRACKS[t],
        inProgress: mine.filter((r) => r.recruitStage !== 'closed').length,
        movedThisWeek: mine.filter((r) => ms(r.recruitStageAt) >= since.getTime()).length
      };
    }).filter((t) => t.inProgress || t.movedThisWeek);
    out.stuckRecruits = recruits
      .filter((r) => !RECRUIT_RESTING.includes(r.recruitStage) && ms(r.recruitStageAt) && ms(r.recruitStageAt) <= now - STUCK_DAYS * DAY_MS)
      .sort((a, b) => ms(a.recruitStageAt) - ms(b.recruitStageAt))
      .map((r) => ({ name: who(r), team: RECRUIT_TRACKS[r.recruitTrack], days: Math.floor((now - ms(r.recruitStageAt)) / DAY_MS) }));
  });

  await part('overdue tasks', async () => {
    const open = rows(await co.collection('tasks').where('status', '==', 'open').get());
    const late = open.filter((t) => ms(t.dueAt) && ms(t.dueAt) < now).sort((a, b) => ms(a.dueAt) - ms(b.dueAt));
    out.overdueTasks = late.length;
    out.oldestOverdue = late.length
      ? { title: String(late[0].title || 'Untitled task').slice(0, 90), days: Math.max(1, Math.floor((now - ms(late[0].dueAt)) / DAY_MS)) }
      : null;
  });

  out.ok = out.problems.length === 0;
  return out;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const top = (list, max) => (list.length > max ? list.slice(0, max) : list);

/** The section as lines of text, in the digest's own plain layout. */
function renderPipeline(p) {
  const out = [];
  out.push('', 'PIPELINE (CRM)');
  if (!p || (p.problems.length && !p.ok && p.problems.includes('no CRM company is set up yet'))) {
    out.push('  The CRM is not set up yet.');
    return out;
  }
  out.push(`  New leads: ${p.newLeads.length} · Hot: ${p.hot.length} · Calls in the next 7 days: ${p.callsAhead.length} · `
    + `Bought this week: ${p.buyers.length} · Overdue tasks: ${p.overdueTasks}`);

  out.push('', `  NEW LEADS BY SOURCE (${p.newLeads.length})`);
  if (!p.newLeads.length) out.push('    None this week.');
  p.bySource.forEach((s) => out.push(`    ${s.name}: ${s.count}`));
  if (p.newLeads.length) {
    out.push('', '  HOW THEY FOUND YOU');
    p.byChannel.forEach((s) => out.push(`    ${s.name}: ${s.count}`));
  }

  out.push('', `  HOT LEADS (${p.hot.length})`);
  if (!p.hot.length) out.push('    None this week.');
  top(p.hot, 12).forEach((h) => out.push(`    ${[h.name, h.company, h.email, h.why].filter(Boolean).join(' · ')}`));
  if (p.hot.length > 12) out.push(`    and ${p.hot.length - 12} more in the CRM.`);

  out.push('', `  CALLS IN THE NEXT 7 DAYS (${p.callsAhead.length})`);
  if (!p.callsAhead.length) out.push('    Nothing on the calendar.');
  top(p.callsAhead, 12).forEach((c) => out.push(`    ${[c.at + ' Central', c.title, c.with].filter(Boolean).join(' · ')}`));
  out.push(`    Booked during the last 7 days: ${p.bookedThisWeek}`);

  out.push('', `  BOUGHT THIS WEEK (${p.buyers.length})`);
  if (!p.buyers.length) out.push('    Nobody this week.');
  top(p.buyers, 12).forEach((b) => out.push(`    ${[b.name, b.what, b.first ? 'first purchase' : null].filter(Boolean).join(' · ')}`));

  out.push('', '  RECRUITING');
  if (!p.recruits.length) out.push('    Nobody on the recruiting board.');
  p.recruits.forEach((t) => out.push(`    ${t.team}: ${t.inProgress} in progress, ${t.movedThisWeek} moved this week`));
  if (p.stuckRecruits.length) {
    out.push(`    Not moved in ${STUCK_DAYS}+ days (${p.stuckRecruits.length}):`);
    top(p.stuckRecruits, 8).forEach((r) => out.push(`      ${r.name} · ${r.team} · ${plural(r.days, 'day')}`));
  }

  out.push('', `  FOLLOW-UP OWED: ${plural(p.overdueTasks, 'overdue task')}`
    + (p.oldestOverdue ? `. Oldest: "${p.oldestOverdue.title}", ${plural(p.oldestOverdue.days, 'day')} late.` : '.'));

  if (p.problems.length) out.push('', `  Could not be read this week: ${p.problems.join(', ')}.`);
  return out;
}

module.exports = { collectPipeline, renderPipeline, HOT_TAGS, STUCK_DAYS };
