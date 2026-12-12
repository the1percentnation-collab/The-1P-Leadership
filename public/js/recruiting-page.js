// Recruiting board. The licensed side of the CRM: who is on the way to
// joining the financial team or the coaching bench, and how far along.
//
// One tab per track, one column per stage, one card per recruit. Drag a card
// (or use its "Move to" list on a phone) to change stage. The page writes the
// stage and nothing else; the server stamps the date, logs the move, ends the
// follow-up for the stage they left and starts the sequence for the new one.
// Admin/owner only.

import { firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { getRoleInfo } from './roles.js';
import { renderCrmShell } from './crm-shell.js';
import { resolveCrmCompany, mountCrmCompanySwitcher } from './company-resolver.js';
import {
  listRecruits, listUnplacedRecruits, placeExistingRecruits,
  setRecruitStage, sortRecruit, addToRecruiting, listContacts, escapeHtml
} from './crm.js';
import {
  RECRUIT_TRACKS, RECRUIT_TRACK_IDS, RECRUIT_SORT_ROLES, RECRUIT_CLOSED,
  recruitStages, daysInStage
} from './recruiting-data.js';

const $ = (id) => document.getElementById(id);

// A recruit who has sat in one stage this long is the one to call today.
const STUCK_DAYS = 14;
// Stages nobody is waiting in: the end of the line either way.
const RESTING = { financial: ['field_training', RECRUIT_CLOSED], coach: ['delivering', RECRUIT_CLOSED], unsorted: [RECRUIT_CLOSED] };

const state = { uid: null, companyId: null, track: null, recruits: [], unplaced: [], placing: false, contacts: null, error: '' };

function inTrack(track) { return state.recruits.filter((r) => r.recruitTrack === track); }

function isStuck(r) {
  if ((RESTING[r.recruitTrack] || []).includes(r.recruitStage)) return false;
  const d = daysInStage(r.recruitStageAt);
  return d != null && d >= STUCK_DAYS;
}

function roleOf(r) {
  const tags = Array.isArray(r.tags) ? r.tags : [];
  const role = tags.find((t) => /^Recruit: /.test(t));
  if (role) return role.replace(/^Recruit: /, '');
  if (tags.includes('Indeed applicant')) return 'Indeed applicant';
  return r.source || '';
}

function cardHtml(r) {
  const days = daysInStage(r.recruitStageAt);
  const here = days == null ? '' : (days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} here`);
  const sub = [roleOf(r), here].filter(Boolean).map(escapeHtml);
  const stages = recruitStages(r.recruitTrack);
  const move = `<select class="c-input crm-select rec-move" data-move="${escapeHtml(r.id)}" aria-label="Move ${escapeHtml(r.name || 'recruit')} to another stage">
      ${stages.map((s) => `<option value="${s.id}" ${s.id === r.recruitStage ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
    </select>`;
  const sort = r.recruitTrack === 'unsorted'
    ? `<select class="c-input crm-select rec-move" data-sort="${escapeHtml(r.id)}" aria-label="Sort ${escapeHtml(r.name || 'recruit')} into a team">
        <option value="">Sort into a team…</option>
        ${RECRUIT_SORT_ROLES.map((x) => `<option value="${x.key}">${escapeHtml(x.label)}</option>`).join('')}
      </select>`
    : '';
  return `
    <div class="opp-card rec-card${isStuck(r) ? ' rec-stuck' : ''}" draggable="true" data-id="${escapeHtml(r.id)}" data-stage="${escapeHtml(r.recruitStage)}">
      <a class="opp-card-title rec-name" href="/contact?id=${encodeURIComponent(r.id)}">${escapeHtml(r.name || r.email || 'Unnamed')}</a>
      ${sub.length ? `<div class="opp-card-sub">${sub.join(' · ')}</div>` : ''}
      <div class="rec-actions">${move}${sort}</div>
    </div>`;
}

function render() {
  const content = $('crm-content');
  const track = state.track;
  const list = inTrack(track);
  const stages = recruitStages(track);
  const open = list.filter((r) => r.recruitStage !== RECRUIT_CLOSED);
  const stuck = list.filter(isStuck);
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const moved = list.filter((r) => r.recruitStageAt && r.recruitStageAt.toMillis && r.recruitStageAt.toMillis() >= weekAgo);

  content.innerHTML = `
    <style>
      .rec-card { cursor: grab; }
      .rec-name { display: block; text-decoration: none; }
      .rec-name:hover { text-decoration: underline; }
      .rec-stuck { border-color: var(--border-red); }
      .rec-stuck .opp-card-sub { color: var(--red); }
      .rec-actions { display: flex; flex-direction: column; gap: 6px; margin-top: 9px; }
      .rec-move { font-size: 12px; padding: 6px 8px; }
      .rec-note { color: var(--gray-light); font-size: 13px; margin: 0 0 16px; max-width: 760px; line-height: 1.5; }
      .rec-unplaced { display: flex; gap: 16px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 16px; }
    </style>
    <div class="crm-page-head" style="flex-wrap:wrap;gap:12px;">
      <div class="crm-tabs" role="tablist">
        ${RECRUIT_TRACK_IDS.map((t) => `<button class="crm-tab${t === track ? ' active' : ''}" role="tab" aria-selected="${t === track}" data-track="${t}">${escapeHtml(RECRUIT_TRACKS[t].label)} · ${inTrack(t).filter((r) => r.recruitStage !== RECRUIT_CLOSED).length}</button>`).join('')}
      </div>
      <div class="crm-toolbar-spacer"></div>
      <button class="btn btn-ghost" id="btn-add-recruit">+ Add a contact</button>
    </div>
    ${state.error ? `<div class="auth-error" style="margin-bottom:14px;">${escapeHtml(state.error)}</div>` : ''}
    ${state.unplaced.length ? `
    <div class="card rec-unplaced">
      <div>
        <strong>${state.unplaced.length} recruit${state.unplaced.length === 1 ? '' : 's'} already in your CRM ${state.unplaced.length === 1 ? 'is' : 'are'} not on this board yet.</strong>
        <p class="rec-note" style="margin:6px 0 0;">Placing them files each one at Applied on the team their tags point to, dated from the day they entered the CRM. No email goes out and no sequence starts.</p>
      </div>
      <button class="btn btn-primary" id="btn-place-recruits" type="button"${state.placing ? ' disabled' : ''}>${state.placing ? 'Placing…' : 'Place them on the board'}</button>
    </div>` : ''}
    <div class="opp-forecast">
      <div class="opp-forecast-item"><span class="crm-widget-label">In progress</span><div class="opp-forecast-val">${open.length}</div></div>
      <div class="opp-forecast-item"><span class="crm-widget-label">Moved this week</span><div class="opp-forecast-val">${moved.length}</div></div>
      <div class="opp-forecast-item"><span class="crm-widget-label">${STUCK_DAYS}+ days in one stage</span><div class="opp-forecast-val"${stuck.length ? ' style="color:var(--red);"' : ''}>${stuck.length}</div></div>
    </div>
    <p class="rec-note">${track === 'unsorted'
      ? 'Recruits whose role is not known yet: Indeed applicants and anyone who chose "not sure" on the Join the Team form. Sort each one into a team once you know, and that team\'s follow-up takes over.'
      : 'Moving a card ends the follow-up for the stage they left and starts the sequence for the new stage, if one is switched on in Sequences. A card outlined in red has not moved in ' + STUCK_DAYS + ' days.'}</p>
    <div class="opp-board">
      ${stages.map((s) => {
        const col = list.filter((r) => r.recruitStage === s.id);
        return `
          <div class="opp-col">
            <div class="opp-col-head">
              <div class="opp-col-title-row">
                <span class="crm-dot" style="background:${s.color}"></span>
                <span class="opp-col-title">${escapeHtml(s.label)}</span>
                <span class="opp-col-count">${col.length}</span>
              </div>
            </div>
            <div class="opp-col-body" data-drop-stage="${s.id}">
              ${col.map(cardHtml).join('') || '<div class="opp-col-empty">No one here</div>'}
            </div>
          </div>`;
      }).join('')}
    </div>
    ${list.length ? '' : `<p class="rec-note" style="margin-top:18px;">Nobody on this team yet. A recruit appears here when someone sends the Join the Team form, applies through Indeed, or buys the certification. You can also add a contact by hand.</p>`}
  `;

  content.querySelectorAll('[data-track]').forEach((b) => b.addEventListener('click', () => {
    state.track = b.dataset.track;
    state.error = '';
    try { sessionStorage.setItem('1p_recruit_track', state.track); } catch (e) { /* private mode */ }
    render();
  }));
  $('btn-add-recruit').addEventListener('click', openAddModal);
  const place = $('btn-place-recruits');
  if (place) place.addEventListener('click', placeExisting);
  content.querySelectorAll('[data-move]').forEach((sel) => sel.addEventListener('change', () => move(sel.dataset.move, sel.value)));
  content.querySelectorAll('[data-sort]').forEach((sel) => sel.addEventListener('change', () => { if (sel.value) sort(sel.dataset.sort, sel.value); }));
  wireDragDrop(content);
}

async function move(id, toStage) {
  const r = state.recruits.find((x) => x.id === id);
  if (!r || r.recruitStage === toStage) return;
  const was = { stage: r.recruitStage, at: r.recruitStageAt };
  // Shown at once; the server's date replaces this one on the next load.
  r.recruitStage = toStage;
  r.recruitStageAt = { toMillis: () => Date.now() };
  state.error = '';
  render();
  try {
    await setRecruitStage(state.companyId, id, r.recruitTrack, toStage);
  } catch (err) {
    r.recruitStage = was.stage;
    r.recruitStageAt = was.at;
    state.error = 'That move did not save: ' + ((err && err.message) || err);
    render();
  }
}

// Recruits who were in the CRM before the board existed. Filed, not moved:
// nothing is sent and no stage follow-up starts.
async function placeExisting() {
  if (state.placing || !state.unplaced.length) return;
  const n = state.unplaced.length;
  // One press files every one of them, and there is no bulk way back.
  if (!window.confirm(`Place ${n} ${n === 1 ? 'recruit' : 'recruits'} on the board? Nothing is sent to them and no follow-up starts.`)) return;
  state.placing = true;
  state.error = '';
  render();
  try {
    await placeExistingRecruits(state.companyId, state.unplaced);
  } catch (err) {
    state.error = 'Some recruits were not placed: ' + ((err && err.message) || err);
  }
  state.placing = false;
  await reload();
}

async function sort(id, roleKey) {
  const r = state.recruits.find((x) => x.id === id);
  const role = RECRUIT_SORT_ROLES.find((x) => x.key === roleKey);
  if (!r || !role) return;
  state.error = '';
  try {
    await sortRecruit(state.companyId, id, roleKey, r.recruitStage);
    await reload();
  } catch (err) {
    state.error = 'That did not save: ' + ((err && err.message) || err);
    render();
  }
}

function wireDragDrop(root) {
  root.querySelectorAll('.rec-card').forEach((el) => {
    el.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', el.dataset.id);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
  });
  root.querySelectorAll('[data-drop-stage]').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('crm-col-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('crm-col-over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('crm-col-over');
      const id = e.dataTransfer.getData('text/plain');
      if (id) move(id, col.getAttribute('data-drop-stage'));
    });
  });
}

async function openAddModal() {
  const root = $('modal-root');
  if (!state.contacts) {
    try { state.contacts = await listContacts(state.companyId); } catch (e) { state.contacts = []; }
  }
  const taken = new Set(state.recruits.map((r) => r.id));
  const options = state.contacts.filter((c) => !taken.has(c.id));
  root.innerHTML = `
    <div class="crm-modal-backdrop" id="modal-bd">
      <div class="crm-modal auth-card">
        <h1>Add to <span>Recruiting</span></h1>
        <form id="rec-form" class="crm-form">
          <div class="crm-form-row">
            <label for="rec-contact">Contact</label>
            <select class="c-input crm-select" id="rec-contact" required>
              <option value="">Choose a contact</option>
              ${options.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name || c.email || 'Unnamed')}${c.email && c.name ? ' · ' + escapeHtml(c.email) : ''}</option>`).join('')}
            </select>
          </div>
          <div class="crm-form-row">
            <label for="rec-track">Team</label>
            <select class="c-input crm-select" id="rec-track">
              ${RECRUIT_TRACK_IDS.map((t) => `<option value="${t}" ${t === state.track ? 'selected' : ''}>${escapeHtml(RECRUIT_TRACKS[t].label)}</option>`).join('')}
            </select>
          </div>
          <p class="crm-section-sub">They start at Applied. No email goes out from adding them here.</p>
          <div id="rec-err" class="auth-error" style="display:none;"></div>
          <div class="crm-modal-actions">
            <button type="button" class="btn btn-ghost" id="rec-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Add</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { root.innerHTML = ''; };
  $('rec-cancel').addEventListener('click', close);
  $('modal-bd').addEventListener('click', (e) => { if (e.target.id === 'modal-bd') close(); });
  $('rec-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('rec-err');
    err.style.display = 'none';
    try {
      const track = $('rec-track').value;
      await addToRecruiting(state.companyId, $('rec-contact').value, track);
      state.track = track;
      close();
      await reload();
    } catch (ex) {
      err.textContent = (ex && ex.message) || String(ex);
      err.style.display = '';
    }
  });
}

async function reload() {
  try {
    state.recruits = await listRecruits(state.companyId);
  } catch (e) {
    state.recruits = [];
    state.error = 'The board could not be loaded: ' + ((e && e.message) || e);
  }
  try {
    state.unplaced = await listUnplacedRecruits(state.companyId);
  } catch (e) {
    state.unplaced = [];
  }
  // No choice yet: open on the first team that has anyone, so the board is
  // never an empty tab while recruits wait on another.
  if (!RECRUIT_TRACK_IDS.includes(state.track)) {
    state.track = RECRUIT_TRACK_IDS.find((t) => inTrack(t).length) || RECRUIT_TRACK_IDS[0];
  }
  render();
}

async function resolveCompanyId(uid, info) {
  let companyId = new URLSearchParams(location.search).get('companyId') || info.companyId || null;
  if (info.isAdmin) {
    try {
      const resolved = await resolveCrmCompany(uid, { own: info.companyId || null });
      if (resolved.companyId) companyId = resolved.companyId;
    } catch (e) { /* keep what we have */ }
  }
  if (companyId) mountCrmCompanySwitcher(uid, companyId);
  return companyId;
}

async function main() {
  if (!firebaseReady) return;
  const u = await onAuthReady();
  if (!u) { location.replace('/login.html?next=' + encodeURIComponent('/recruiting.html')); return; }
  const info = await getRoleInfo(true);
  if (!info.isAdmin) { location.replace('/index.html'); return; }
  state.uid = u.uid;

  const content = renderCrmShell({ active: 'recruiting', title: 'Recruiting', user: u, role: info.role });
  const companyId = await resolveCompanyId(u.uid, info);
  if (!companyId) {
    content.innerHTML = `<div class="card"><div class="auth-error">You are not an admin of any company yet. Use /owner.html.</div></div>`;
    return;
  }
  state.companyId = companyId;
  content.innerHTML = `<div class="crm-section-sub">Loading recruits…</div>`;

  let remembered = null;
  try { remembered = sessionStorage.getItem('1p_recruit_track'); } catch (e) { /* private mode */ }
  const asked = new URLSearchParams(location.search).get('team');
  state.track = [asked, remembered].find((t) => RECRUIT_TRACK_IDS.includes(t)) || null;
  await reload();
}

main();
