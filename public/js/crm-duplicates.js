// CRM duplicates: pairs of contacts that may be the same person, each waiting
// for a yes or a no. The matching and the merge run on the server
// (functions/crm-duplicates.js); this page only shows the pairs and sends the
// decision. Nothing is merged until "Approve merge" is pressed twice.

import { functions, firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { getRoleInfo } from './roles.js';
import { renderCrmShell } from './crm-shell.js';
import { resolveCrmCompany, mountCrmCompanySwitcher } from './company-resolver.js';
import { escapeHtml, stageMeta } from './crm.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

const $ = (id) => document.getElementById(id);

const state = {
  companyId: null,
  total: 0,
  pairs: [],
  flagged: [],
  keep: {},        // pair id → the contact id the admin chose to keep
  confirming: null,
  busy: null,
  errors: {},      // pair or contact id → message
  notice: '',
  load: null,      // () => Promise<{ total, pairs, flagged }>
  resolve: null    // (decision) => Promise
};

const date = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const keptId = (p) => p.mustKeep || state.keep[p.id] || p.suggested;

function cardHtml(c, other, { pair = null } = {}) {
  const kept = pair && !pair.blocked && keptId(pair) === c.id;
  const locked = pair && pair.mustKeep;
  const same = (k) => other && c[k] && other[k] && String(c[k]).toLowerCase() === String(other[k]).toLowerCase();
  const row = (label, key, value) => (value
    ? `<div class="crm-dup-row"><dt>${label}</dt><dd class="${same(key) ? 'same' : ''}">${escapeHtml(value)}</dd></div>` : '');
  const flags = [
    ...c.inUse.map((r) => `This card ${r}`),
    ...(c.optedIn ? ['Has an opt-in on record'] : []),
    ...(c.optedOut ? ['Has opted out'] : [])
  ];
  return `
    <div class="crm-dup-card ${kept ? 'kept' : ''}">
      <a class="crm-dup-name" href="/contact.html?id=${encodeURIComponent(c.id)}">${escapeHtml(c.name)}</a>
      <dl>
        ${row('Email', 'email', c.email)}
        ${row('Phone', 'phone', c.phone)}
        ${row('Company', 'companyName', c.companyName)}
        ${row('License', 'licenseNumber', c.licenseNumber)}
        ${row('Stage', 'stage', stageMeta(c.stage).label)}
        ${row('Source', 'source', c.source)}
        ${row('Details', 'sourceDetail', c.sourceDetail)}
        ${row('Tags', 'tags', c.tags.join(', '))}
        ${row('Added', 'added', date(c.addedMs))}
        ${row('Last contact', 'lastContact', date(c.lastContactedMs) || 'Never')}
      </dl>
      ${flags.map((f) => `<div class="crm-dup-flag">${escapeHtml(f)}</div>`).join('')}
      ${pair && !pair.blocked ? `
        <label class="crm-dup-keep">
          <input type="radio" name="keep-${escapeHtml(pair.id)}" value="${escapeHtml(c.id)}" ${kept ? 'checked' : ''} ${locked || state.busy ? 'disabled' : ''}>
          <span>${kept ? 'Keeping this card' : 'Keep this card instead'}</span>
        </label>` : ''}
    </div>`;
}

function confirmHtml(p) {
  const keep = keptId(p) === p.a.id ? p.a : p.b;
  const gone = keep === p.a ? p.b : p.a;
  return `
    <div class="crm-dup-confirm" role="alertdialog" aria-label="Confirm merge">
      <p><b>Merge these into one contact?</b> The card for ${escapeHtml(keep.name)}${keep.email ? ` (${escapeHtml(keep.email)})` : ''} stays.
      The other card, ${escapeHtml(gone.name)}${gone.email ? ` (${escapeHtml(gone.email)})` : ''}, is removed after its notes, history, tasks, deals and tags move over.
      Nobody is emailed or texted. This page has no undo.</p>
      ${gone.optedIn && !keep.optedIn ? '<p class="crm-dup-flag">The card being removed has an opt-in on record, and an opt-in does not move to another card. Keep that card instead if you want to go on messaging them.</p>' : ''}
      <div class="crm-dup-actions">
        <button class="btn btn-primary" data-act="merge" data-id="${escapeHtml(p.id)}">Yes, merge them</button>
        <button class="btn btn-ghost" data-act="cancel" data-id="${escapeHtml(p.id)}">Cancel</button>
      </div>
    </div>`;
}

function pairHtml(p) {
  const busy = state.busy === p.id;
  return `
    <section class="card crm-dup-pair" data-pair="${escapeHtml(p.id)}">
      <div class="crm-import-stats">
        <span class="crm-import-stat ${p.level === 'sure' ? 'warn' : ''}">${p.level === 'sure' ? 'Very likely the same person' : 'Possibly the same person'}</span>
        ${p.reasons.map((r) => `<span class="crm-import-stat">${escapeHtml(r)}</span>`).join('')}
      </div>
      <div class="crm-dup-cards">${cardHtml(p.a, p.b, { pair: p })}${cardHtml(p.b, p.a, { pair: p })}</div>
      ${p.blocked ? `<div class="crm-import-note">${escapeHtml(p.blocked)}</div>` : ''}
      ${state.errors[p.id] ? `<div class="auth-error" style="margin-top:12px;">${escapeHtml(state.errors[p.id])}</div>` : ''}
      ${state.confirming === p.id && !busy ? confirmHtml(p) : `
        <div class="crm-dup-actions">
          ${p.blocked ? '' : `<button class="btn btn-primary" data-act="confirm" data-id="${escapeHtml(p.id)}" ${state.busy ? 'disabled' : ''}>${busy ? 'Working…' : 'Approve merge'}</button>`}
          <button class="btn btn-ghost" data-act="separate" data-id="${escapeHtml(p.id)}" ${state.busy ? 'disabled' : ''}>Not a duplicate</button>
        </div>`}
    </section>`;
}

function flaggedHtml(c) {
  return `
    <section class="card crm-dup-pair" data-flagged="${escapeHtml(c.id)}">
      <div class="crm-import-stats"><span class="crm-import-stat">Tagged for review, no match found</span></div>
      <div class="crm-dup-cards">${cardHtml(c, null)}</div>
      ${state.errors[c.id] ? `<div class="auth-error" style="margin-top:12px;">${escapeHtml(state.errors[c.id])}</div>` : ''}
      <div class="crm-dup-actions">
        <button class="btn btn-ghost" data-act="clear" data-id="${escapeHtml(c.id)}" ${state.busy ? 'disabled' : ''}>${state.busy === c.id ? 'Working…' : 'Not a duplicate'}</button>
      </div>
    </section>`;
}

function render() {
  const shown = state.pairs.length + state.flagged.length;
  $('crm-content').innerHTML = `
    <div class="crm-section-sub">
      Contacts that may be the same person. Approve a pair to merge it into one card, or say it is not a duplicate and it won't be asked again.
      Nothing changes until you decide.
    </div>
    <div class="crm-import-stats" aria-live="polite">
      <span class="crm-import-stat ${state.total ? 'warn' : 'ok'}" id="dup-count">${state.total ? `${state.total.toLocaleString()} to review` : 'Nothing to review'}</span>
      ${state.notice ? `<span class="crm-import-stat ok" id="dup-notice">${escapeHtml(state.notice)}</span>` : ''}
      ${shown < state.total ? `<span class="crm-import-stat">Showing the first ${shown.toLocaleString()}</span>` : ''}
    </div>
    ${state.pairs.map(pairHtml).join('')}
    ${state.flagged.map(flaggedHtml).join('')}
    ${state.total ? '' : '<div class="card crm-dup-pair"><div class="crm-import-note" style="margin:0;">No possible duplicates right now. New ones show up here on their own.</div></div>'}
  `;
}

async function refresh() {
  const r = await state.load();
  state.total = r.total; state.pairs = r.pairs; state.flagged = r.flagged;
}

async function decide(id, payload, notice) {
  state.busy = id; state.confirming = null; delete state.errors[id]; state.notice = '';
  render();
  try {
    await state.resolve(payload);
    state.notice = notice;
    // Read again rather than dropping the pair here: a merge can settle, or
    // change, other pairs that name the same person.
    await refresh();
  } catch (err) {
    state.errors[id] = (err && err.message) || 'That did not work. Refresh the page and try again.';
  }
  state.busy = null;
  render();
}

function wire() {
  $('crm-content').addEventListener('change', (e) => {
    const p = e.target.name && state.pairs.find((x) => `keep-${x.id}` === e.target.name);
    if (!p) return;
    state.keep[p.id] = e.target.value;
    render();
  });
  $('crm-content').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || state.busy) return;
    const { act, id } = b.dataset;
    if (act === 'confirm') { state.confirming = id; render(); return; }
    if (act === 'cancel') { state.confirming = null; render(); return; }
    if (act === 'clear') { decide(id, { decision: 'clear', keepId: id }, 'Tag removed'); return; }
    const p = state.pairs.find((x) => x.id === id);
    if (!p) return;
    if (act === 'separate') { decide(id, { decision: 'separate', keepId: p.a.id, otherId: p.b.id }, 'Kept as two contacts'); return; }
    if (act === 'merge') {
      const keepId = keptId(p);
      decide(id, { decision: 'merge', keepId, otherId: keepId === p.a.id ? p.b.id : p.a.id }, 'Merged into one contact');
    }
  });
}

/** A page preview runs before the server half exists, so it can show made-up pairs. Never on the live site. */
const isPreviewHost = () => /--.+\.web\.app$/.test(location.hostname) || ['localhost', '127.0.0.1'].includes(location.hostname);

async function start() {
  $('crm-content').innerHTML = '<div class="crm-section-sub">Looking for possible duplicates…</div>';
  try {
    await refresh();
  } catch (err) {
    $('crm-content').innerHTML = `<div class="card"><div class="auth-error">The list could not be loaded. ${escapeHtml((err && err.message) || '')}</div></div>`;
    return;
  }
  render();
  wire();
}

async function main() {
  if (isPreviewHost() && new URLSearchParams(location.search).has('sample')) {
    renderCrmShell({ active: 'duplicates', title: 'Duplicates (made-up people)' });
    Object.assign(state, (await import('./crm-duplicates-sample.js')).sampleBackend());
    await start();
    return;
  }
  if (!firebaseReady) return;
  const u = await onAuthReady();
  if (!u) { location.replace('/login.html?next=' + encodeURIComponent('/crm-duplicates.html')); return; }
  const info = await getRoleInfo(true);
  if (!info.isAdmin) { location.replace('/index.html'); return; }

  const content = renderCrmShell({ active: 'duplicates', title: 'Duplicates', user: u, role: info.role });
  let companyId = new URLSearchParams(location.search).get('companyId') || info.companyId || null;
  try {
    const resolved = await resolveCrmCompany(u.uid, { own: info.companyId || null });
    if (resolved.companyId) companyId = resolved.companyId;
  } catch (e) { /* the company above still works */ }
  if (companyId) mountCrmCompanySwitcher(u.uid, companyId);
  if (!companyId) {
    content.innerHTML = '<div class="card"><div class="auth-error">You are not an admin of any company yet. Use /owner.html.</div></div>';
    return;
  }
  state.companyId = companyId;
  const list = httpsCallable(functions, 'listCrmDuplicates');
  const resolve = httpsCallable(functions, 'resolveCrmDuplicate', { timeout: 300000 });
  state.load = async () => (await list({ companyId })).data;
  state.resolve = async (payload) => (await resolve({ companyId, ...payload })).data;
  await start();
}

main();
