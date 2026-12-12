// Certification review console — admin/owner only.
//
// Works the three queues behind the 1P Certified Life Coach credential:
//   1. practice hour approvals (reviewCoachingHours)
//   2. recorded-session rubric reviews (reviewCapstone)
//   3. status lookups + issuance (getCertificationStatus / issueCertification)
// All decisions run through callables; nothing here writes Firestore directly.

import { functions, firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { getRoleInfo } from './roles.js';
import { renderTopbar } from './topbar.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

const $ = (id) => document.getElementById(id);

// Recording links are typed in by candidates. Only a plain web link may
// become an href; anything else (a javascript: URL) opens nothing.
function safeUrl(u) {
  const v = String(u || '').trim();
  return /^https?:\/\//i.test(v) ? v : '#';
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function gate(msg) {
  $('gate-msg').innerHTML = `<div class="card"><div class="auth-error">${msg}</div></div>`;
}

const RUBRIC = [
  { key: 'presence', label: 'Presence & Listening' },
  { key: 'questions', label: 'Question Quality' },
  { key: 'structure', label: 'Session Structure' },
  { key: 'nonAdvising', label: 'Non-Advising' }
];

let _queue = { hours: [], capstones: [], ceCredits: [], practice: [] };

async function refreshQueue() {
  try {
    const res = await httpsCallable(functions, 'listCertificationQueue')({});
    _queue = res.data || { hours: [], capstones: [] };
  } catch (e) {
    console.warn('[cert-admin] queue load failed', e);
    _queue = { hours: [], capstones: [], ceCredits: [], practice: [] };
  }
  renderHours();
  renderCapstones();
  renderPractice();
  renderCe();
}

function renderCe() {
  const body = $('ce-body');
  const rows = _queue.ceCredits || [];
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="4" style="color:var(--gray-mid);">Nothing waiting.</td></tr>';
    return;
  }
  body.innerHTML = rows.map((c, i) => `
    <tr>
      <td><b>${escapeHtml(c.userName)}</b><br><span style="font-size:11px;color:var(--gray-mid);">${escapeHtml(c.uid)}</span></td>
      <td>${escapeHtml(c.title || '')}</td>
      <td class="num">${Number(c.credits) || 0}</td>
      <td style="white-space:nowrap;">
        <button class="btn btn-primary" data-ce-approve="${i}" style="padding:3px 10px;font-size:11px;">Approve</button>
        <button class="btn btn-ghost" data-ce-reject="${i}" style="padding:3px 10px;font-size:11px;">Reject</button>
      </td>
    </tr>`).join('');
  body.querySelectorAll('[data-ce-approve]').forEach((b) =>
    b.addEventListener('click', () => decideCe(Number(b.dataset.ceApprove), 'approved')));
  body.querySelectorAll('[data-ce-reject]').forEach((b) =>
    b.addEventListener('click', () => decideCe(Number(b.dataset.ceReject), 'rejected')));
}

async function decideCe(i, decision) {
  const c = (_queue.ceCredits || [])[i];
  if (!c) return;
  try {
    await httpsCallable(functions, 'reviewCeCredits')({ uid: c.uid, entryId: c.entryId, decision });
    await refreshQueue();
  } catch (e) {
    alert('Review failed: ' + ((e && e.message) || 'unknown error'));
  }
}

function renderHours() {
  const body = $('hours-body');
  if (!_queue.hours.length) {
    body.innerHTML = '<tr><td colspan="6" style="color:var(--gray-mid);">Nothing waiting. Every submitted session has been reviewed.</td></tr>';
    return;
  }
  body.innerHTML = _queue.hours.map((h, i) => `
    <tr>
      <td><b>${escapeHtml(h.userName)}</b><br><span style="font-size:11px;color:var(--gray-mid);">${escapeHtml(h.uid)}</span></td>
      <td>${escapeHtml(h.date || '')}</td>
      <td>${escapeHtml(h.clientLabel || '')}</td>
      <td class="num">${Math.round(((Number(h.minutes) || 0) / 60) * 10) / 10}h</td>
      <td style="font-size:12px;color:var(--gray-light);">${escapeHtml(h.notes || '')}</td>
      <td style="white-space:nowrap;">
        <button class="btn btn-primary" data-hour-approve="${i}" style="padding:3px 10px;font-size:11px;">Approve</button>
        <button class="btn btn-ghost" data-hour-reject="${i}" style="padding:3px 10px;font-size:11px;">Reject</button>
      </td>
    </tr>`).join('');

  body.querySelectorAll('[data-hour-approve]').forEach((b) =>
    b.addEventListener('click', () => decideHours(Number(b.dataset.hourApprove), 'approved')));
  body.querySelectorAll('[data-hour-reject]').forEach((b) =>
    b.addEventListener('click', () => decideHours(Number(b.dataset.hourReject), 'rejected')));
}

async function decideHours(i, decision) {
  const h = _queue.hours[i];
  if (!h) return;
  let note = '';
  if (decision === 'rejected') {
    note = prompt('Why is this entry rejected? The member sees this note.') || '';
    if (!note) return;
  }
  try {
    await httpsCallable(functions, 'reviewCoachingHours')({
      uid: h.uid, entryId: h.entryId, decision, note
    });
    await refreshQueue();
  } catch (e) {
    alert('Review failed: ' + ((e && e.message) || 'unknown error'));
  }
}

function renderCapstones() {
  const body = $('capstones-body');
  if (!_queue.capstones.length) {
    body.innerHTML = '<p style="color:var(--gray-mid);font-size:13px;">Nothing waiting. Every submitted recording has been reviewed.</p>';
    return;
  }
  body.innerHTML = _queue.capstones.map((c, i) => `
    <div class="card" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div>
          <b>${escapeHtml(c.userName)}</b>
          <span style="font-size:11px;color:var(--gray-mid);"> · ${escapeHtml(c.uid)}</span>
          <span style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;border:1px solid var(--line,#333);border-radius:999px;padding:2px 8px;margin-left:6px;">${c.courseSlug === '1p-clc-leader' ? 'Leader Coach' : 'Life Coach'}</span><br>
          <a href="${escapeHtml(safeUrl(c.sessionUrl))}" target="_blank" rel="noopener" style="font-size:13px;">Open the recording ↗</a>
          ${c.notes ? (String(c.notes).length > 280
            ? `<details style="font-size:12px;color:var(--gray-light);margin-top:4px;"><summary style="cursor:pointer;">Read the written reflection</summary><div style="white-space:pre-wrap;margin-top:6px;">${escapeHtml(c.notes)}</div></details>`
            : `<div style="font-size:12px;color:var(--gray-light);margin-top:4px;">${escapeHtml(c.notes)}</div>`) : ''}
          <div style="font-size:12px;margin-top:6px;color:${c.clientConsent === true ? 'var(--gray-light)' : 'var(--red,#E60306)'};">
            ${c.clientConsent === true
              ? '✓ The coach confirmed written client consent for this recording.'
              : 'No client-consent confirmation on this submission. Check consent before you score it.'}
          </div>
        </div>
        <div style="font-size:11px;color:var(--gray-mid);">${escapeHtml(c.submittedAt || '')}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:10px;">
        ${RUBRIC.map((r) => `
          <label style="font-size:12px;color:var(--gray-light);">${escapeHtml(r.label)} (0-5)
            <input type="number" min="0" max="5" step="1" placeholder="Score" data-cap="${i}" data-crit="${r.key}"
              style="display:block;width:100%;margin-top:4px;">
          </label>`).join('')}
      </div>
      <label style="font-size:12px;color:var(--gray-light);display:block;margin-bottom:10px;">Feedback to the member
        <textarea data-cap-feedback="${i}" rows="2" style="display:block;width:100%;margin-top:4px;"></textarea>
      </label>
      <div data-cap-verdict="${i}" role="status" style="font-size:12px;color:var(--gray-light);margin-bottom:10px;"></div>
      <button class="btn btn-primary" data-cap-approve="${i}" style="font-size:12px;" disabled>Approve</button>
      <button class="btn btn-ghost" data-cap-revise="${i}" style="font-size:12px;">Return for another take</button>
    </div>`).join('');

  body.querySelectorAll('[data-cap]').forEach((inp) =>
    inp.addEventListener('input', () => showVerdict(Number(inp.dataset.cap))));
  _queue.capstones.forEach((c, i) => showVerdict(i));
  body.querySelectorAll('[data-cap-approve]').forEach((b) =>
    b.addEventListener('click', () => decideCapstone(Number(b.dataset.capApprove), 'approved')));
  body.querySelectorAll('[data-cap-revise]').forEach((b) =>
    b.addEventListener('click', () => decideCapstone(Number(b.dataset.capRevise), 'revise')));
}

// The scores typed so far for submission `i`; blank boxes are left out.
function readScores(i) {
  const scores = {};
  document.querySelectorAll(`[data-cap="${i}"]`).forEach((inp) => {
    if (inp.value === '') return;
    const v = Number(inp.value);
    if (Number.isFinite(v)) scores[inp.dataset.crit] = Math.max(0, Math.min(5, v));
  });
  return scores;
}

// Mirrors capstoneVerdict in functions/cert-core.js, which is what actually
// decides. This only tells the reviewer, as they score, where the numbers
// stand, and keeps Approve off until they make a pass. The boxes used to
// start at 3, so approving without touching them recorded 12 of 20.
function showVerdict(i) {
  const rule = (_queue && _queue.passRule) || { minEach: 3, minTotal: 14 };
  const scores = readScores(i);
  const missing = RUBRIC.filter((r) => !(r.key in scores));
  const total = RUBRIC.reduce((n, r) => n + (scores[r.key] || 0), 0);
  const low = RUBRIC.filter((r) => r.key in scores && scores[r.key] < rule.minEach);
  const passes = !missing.length && !low.length && total >= rule.minTotal;
  const el = document.querySelector(`[data-cap-verdict="${i}"]`);
  const btn = document.querySelector(`[data-cap-approve="${i}"]`);
  if (btn) btn.disabled = !passes;
  if (!el) return;
  const bar = `A pass needs at least ${rule.minEach} on every criterion and ${rule.minTotal} or more in total.`;
  if (missing.length) {
    el.textContent = `${missing.length === RUBRIC.length ? 'Score all four criteria.' : `Still to score: ${missing.map((r) => r.label).join(', ')}.`} ${bar}`;
  } else if (passes) {
    el.textContent = `Total ${total} of 20. This meets the pass rule.`;
  } else {
    const why = low.length
      ? `${low.map((r) => r.label).join(', ')} ${low.length === 1 ? 'is' : 'are'} below ${rule.minEach}.`
      : `The total is below ${rule.minTotal}.`;
    el.textContent = `Total ${total} of 20. ${why} This is a "return for another take". ${bar}`;
  }
}

async function decideCapstone(i, decision) {
  const c = _queue.capstones[i];
  if (!c) return;
  const scores = readScores(i);
  const fb = document.querySelector(`[data-cap-feedback="${i}"]`);
  const feedback = fb ? fb.value.trim() : '';
  if (decision === 'revise' && !feedback) {
    alert('Give the member feedback before returning a recording.');
    return;
  }
  try {
    await httpsCallable(functions, 'reviewCapstone')({
      uid: c.uid, docId: c.docId, decision, scores, feedback
    });
    await refreshQueue();
  } catch (e) {
    alert('Review failed: ' + ((e && e.message) || 'unknown error'));
  }
}

function renderPractice() {
  const body = $('practice-body');
  if (!body) return;
  const rows = _queue.practice || [];
  if (!rows.length) {
    body.innerHTML = '<p style="color:var(--gray-mid);font-size:13px;">Nothing waiting. Every practice recording has feedback.</p>';
    return;
  }
  body.innerHTML = rows.map((p, i) => `
    <div class="card" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div>
          <b>${escapeHtml(p.userName)}</b>
          <span style="font-size:11px;color:var(--gray-mid);"> · after Module ${escapeHtml(String(p.module || '?'))}</span><br>
          <a href="${escapeHtml(safeUrl(p.sessionUrl))}" target="_blank" rel="noopener" style="font-size:13px;">Open the recording ↗</a>
          ${p.notes ? `<div style="font-size:12px;color:var(--gray-light);margin-top:4px;">${escapeHtml(p.notes)}</div>` : ''}
        </div>
        <div style="font-size:11px;color:var(--gray-mid);">${escapeHtml(p.submittedAt || '')}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-bottom:10px;">
        ${RUBRIC.map((r) => `
          <div style="font-size:12px;color:var(--gray-light);">
            <b>${escapeHtml(r.label)}</b>
            <input type="text" maxlength="600" placeholder="One strength" data-pr="${i}" data-crit="${r.key}" data-part="strength" style="display:block;width:100%;margin-top:4px;">
            <input type="text" maxlength="600" placeholder="One specific change" data-pr="${i}" data-crit="${r.key}" data-part="change" style="display:block;width:100%;margin-top:4px;">
          </div>`).join('')}
      </div>
      <label style="font-size:12px;color:var(--gray-light);display:block;margin-bottom:10px;">Overall note (optional)
        <textarea data-pr-overall="${i}" rows="2" maxlength="2000" style="display:block;width:100%;margin-top:4px;"></textarea>
      </label>
      <button class="btn btn-primary" data-pr-send="${i}" style="font-size:12px;">Send feedback</button>
    </div>`).join('');
  body.querySelectorAll('[data-pr-send]').forEach((b) =>
    b.addEventListener('click', () => sendPracticeFeedback(Number(b.dataset.prSend))));
}

async function sendPracticeFeedback(i) {
  const p = (_queue.practice || [])[i];
  if (!p) return;
  const feedback = {};
  document.querySelectorAll(`[data-pr="${i}"]`).forEach((inp) => {
    feedback[inp.dataset.crit] = feedback[inp.dataset.crit] || {};
    feedback[inp.dataset.crit][inp.dataset.part] = inp.value.trim();
  });
  const ov = document.querySelector(`[data-pr-overall="${i}"]`);
  feedback.overall = ov ? ov.value.trim() : '';
  const any = feedback.overall || Object.keys(feedback).some((k) => k !== 'overall' && (feedback[k].strength || feedback[k].change));
  if (!any) { alert('Write some feedback before sending it.'); return; }
  try {
    await httpsCallable(functions, 'reviewPracticeRecording')({ uid: p.uid, docId: p.docId, feedback });
    await refreshQueue();
  } catch (e) {
    alert('Feedback failed: ' + ((e && e.message) || 'unknown error'));
  }
}

// ── License renewal reminders ────────────────────────────────────────────
// The switch for the tick step that emails coaches ahead of their expiry
// date (sendLicenseReminders). It ships off: nothing is sent until someone
// has read the wording and turned it on here.
const MARK_LABEL = { 60: '60-day reminder', 30: '30-day reminder', 7: '7-day reminder', expired: 'expiry notice', lapsed: 'lapsed notice' };

function renderReminders(data, note) {
  const body = $('reminders-body');
  if (!body) return;
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric' });
  const rows = (data.licenses || []).map((l) => `
    <tr>
      <td>${escapeHtml(l.name || 'A coach')}</td>
      <td>${escapeHtml(day(l.expiresAtMs))}</td>
      <td>${l.standing === 'lapsed' ? 'Lapsed' : (l.standing === 'grace' ? 'Expired, in the renewal window' : 'Current')}</td>
      <td>${l.dueNow ? escapeHtml(MARK_LABEL[l.dueNow] || l.dueNow) : 'Nothing'}</td>
    </tr>`).join('');
  const due = (data.dueNow || []).length;
  body.innerHTML = `
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px;">
      <span class="${data.on ? 'auth-ok' : ''}" style="font-size:13px;${data.on ? '' : 'color:var(--gray-mid);'}">Reminders are <b>${data.on ? 'on' : 'off'}</b>.</span>
      <button class="btn ${data.on ? 'btn-ghost' : 'btn-primary'}" id="reminders-toggle" type="button">${data.on ? 'Turn reminders off' : 'Turn reminders on'}</button>
      <span id="reminders-msg" style="font-size:12px;color:var(--gray-mid);">${escapeHtml(note || '')}</span>
    </div>
    <p style="font-size:13px;color:var(--gray-light);margin-bottom:10px;">
      ${due
        ? `${due} coach${due === 1 ? ' is' : 'es are'} due a reminder right now. ${data.on ? (due === 1 ? 'It goes' : 'They go') + ' out on the next run of the clock, inside business hours.' : 'Turning reminders on sends ' + (due === 1 ? 'it' : 'them') + ' on the next run of the clock, inside business hours.'}`
        : 'Nobody is due a reminder right now.'}
    </p>
    ${rows
      ? `<table class="data-table"><thead><tr><th>Coach</th><th>License expires</th><th>Standing</th><th>Due now</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p style="font-size:13px;color:var(--gray-mid);">No licensed coaches yet.</p>'}`;
  $('reminders-toggle').addEventListener('click', async () => {
    const turnOn = !data.on;
    if (turnOn && due && !window.confirm(`${due} coach${due === 1 ? '' : 'es'} will be emailed on the next run of the clock. Turn reminders on?`)) return;
    $('reminders-msg').textContent = 'Saving…';
    try {
      const res = await httpsCallable(functions, 'licenseReminderSettings')({ on: turnOn });
      renderReminders(res.data || {}, 'Saved.');
    } catch (e) {
      $('reminders-msg').textContent = (e && e.message) || 'That did not save.';
    }
  });
}

async function loadReminders() {
  const body = $('reminders-body');
  if (!body) return;
  try {
    const res = await httpsCallable(functions, 'licenseReminderSettings')({});
    renderReminders(res.data || {});
  } catch (e) {
    body.innerHTML = `<div class="auth-error">${escapeHtml((e && e.message) || 'The reminder settings could not be loaded.')}</div>`;
  }
}

function reqRow(met, label, detail) {
  return `
    <div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--gray-dark,#222);">
      <span style="color:${met ? 'var(--green,#2e7d32)' : 'var(--gray-mid)'};font-size:15px;">${met ? '✓' : '○'}</span>
      <span style="font-size:13px;">${escapeHtml(label)}</span>
      <span style="flex:1;"></span>
      <span style="font-size:12px;color:var(--gray-mid);">${escapeHtml(detail)}</span>
    </div>`;
}

async function lookupStatus(ev) {
  ev.preventDefault();
  const uid = $('lookup-uid').value.trim();
  const slot = $('status-result');
  if (!uid) return;
  slot.innerHTML = '<p style="color:var(--gray-mid);font-size:13px;">Loading…</p>';
  try {
    const res = await httpsCallable(functions, 'getCertificationStatus')({ uid, slug: '1p-clc' });
    const s = res.data;
    slot.innerHTML = `
      ${reqRow(true, 'Enrolled + module completion', 'Verified at issuance')}
      ${reqRow(s.examPassed, 'Written exam passed', `${s.attemptsUsed}/${s.attemptsAllowed} attempts used`)}
      ${reqRow(s.capstoneApproved, 'Recorded session approved', s.capstoneSubmitted && !s.capstoneApproved ? 'Submitted, in queue above' : '')}
      ${reqRow(s.hoursMet, `${s.requiredHours} approved practice hours`, `${s.approvedHours}h approved, ${s.pendingHours}h pending`)}
      <div style="margin-top:14px;">
        ${s.certified
          ? `<span class="auth-ok">Certified — ${escapeHtml(s.certification.certNumber)}, license valid through ${escapeHtml((s.certification.licenseExpiresAt || '').slice(0, 10))}</span>`
          : `<button class="btn btn-primary" id="issue-btn">Issue 1P Certified Life Coach</button>
             <span id="issue-msg" style="font-size:12px;color:var(--gray-mid);margin-left:10px;"></span>`}
      </div>`;
    const btn = $('issue-btn');
    if (btn) {
      btn.addEventListener('click', async () => {
        const msg = $('issue-msg');
        msg.textContent = 'Issuing…';
        try {
          const r = await httpsCallable(functions, 'issueCertification')({ uid, slug: '1p-clc' });
          msg.textContent = `Issued: ${r.data.certNumber}`;
          $('lookup-form').requestSubmit();
        } catch (e) {
          msg.textContent = (e && e.message) || 'Issuance failed.';
        }
      });
    }
  } catch (e) {
    slot.innerHTML = `<div class="auth-error">${escapeHtml((e && e.message) || 'Lookup failed.')}</div>`;
  }
}

async function main() {
  if (!firebaseReady) { gate('Firebase is unavailable.'); return; }
  const u = await onAuthReady();
  if (!u) { location.replace('/login.html?next=' + encodeURIComponent('/certification-admin.html')); return; }

  const info = await getRoleInfo(true);
  renderTopbar({ user: u, role: info.role, currentPage: null });
  if (!info.isStaff) {
    gate(`You are signed in as <b>${escapeHtml(u.email || '')}</b> but this page requires an admin or owner account.`);
    return;
  }
  $('panel').style.display = 'block';
  $('lookup-form').addEventListener('submit', lookupStatus);
  loadReminders();
  await refreshQueue();
}

main();
