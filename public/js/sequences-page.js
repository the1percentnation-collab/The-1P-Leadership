// Sequences — multi-step follow-up cadences. Build the steps, pick what
// enrolls a contact automatically, and watch who is in flight. Steps are
// sent by the automation tick (runAutomationTick), never from the browser,
// so a closed laptop does not pause anyone's follow-up.

import { firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { getRoleInfo } from './roles.js';
import { renderCrmShell } from './crm-shell.js';
import { resolveCrmCompany, mountCrmCompanySwitcher } from './company-resolver.js';
import {
  STAGES, CALL_DISPOSITIONS, SEQUENCE_TRIGGERS, PURCHASE_KINDS, QUIET_DAYS_DEFAULT, QUIET_WINDOW_DAYS, clampQuietDays,
  listSequences, createSequence, updateSequence, deleteSequence, previewQuietLeads,
  listEnrollments, stopEnrollment, enrollContact, runAutomationNow, getAutomationClock,
  getSequenceReadiness, sendSequenceTest,
  listTemplates, listContacts, listSmartLists, ensureDefaultSmartLists, applySmartList, listCalls, listAppointments,
  escapeHtml, fmtDateTime
} from './crm.js';
import { recruitStageOptions } from './recruiting-data.js';
import { sequenceResults, resultsLine, resultsDetail, readinessChecks, readinessHeadline } from './sequence-results-core.js';

const $ = (id) => document.getElementById(id);
const state = {
  uid: null, companyId: null,
  sequences: [], templates: [], contacts: [], smartLists: [],
  enrollments: [],
  editing: null,      // sequence id being edited, or 'new'
  draft: null         // { name, active, trigger, steps, stopOnReply, stopOnBooking, stopOnPurchase }
};

function blankDraft() {
  return {
    name: '', active: true, stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    smsPurpose: 'marketing',
    trigger: { type: 'manual', value: null },
    onlyIfTagged: [],
    steps: [{ channel: 'sms', delayHours: 0, templateId: null, subject: '', body: '' }]
  };
}

// ────────────────────────────────────────────────────────────────
function layoutHtml() {
  return `
    <div class="crm-section-sub" style="margin-top:0;">
      Follow-up cadences that run on their own. A reply, an inbound call, a booked appointment, a purchase,
      an SMS opt-out or a do-not-call flag stops a contact's sequence immediately.
      A step set to 0 hours goes out the moment someone is enrolled. Texts wait for your quiet hours to end.
    </div>
    <div class="crm-section-sub" id="seq-clock" style="margin-top:6px;"></div>
    <div id="seq-golive"></div>
    <div class="seq-wrap">
      <div>
        <div class="crm-toolbar" style="margin-bottom:12px;">
          <button class="btn btn-primary" id="seq-new">+ New sequence</button>
          <span class="crm-toolbar-spacer"></span>
          <button class="btn btn-ghost" id="seq-run-now" title="Send any steps that are due right now">Run due steps now</button>
        </div>
        <div id="seq-list"></div>
      </div>
      <div id="seq-editor"></div>
    </div>
    <div class="card" style="margin-top:16px;">
      <div class="crm-page-head"><h2 class="crm-field-label" style="margin:0;">Active enrollments</h2></div>
      <div id="seq-enrollments"></div>
    </div>`;
}

function triggerLabel(seq) {
  const t = SEQUENCE_TRIGGERS.find((x) => x.id === (seq.trigger && seq.trigger.type)) || SEQUENCE_TRIGGERS[0];
  const v = seq.trigger && seq.trigger.value;
  if (t.id === 'stage_change') { const st = STAGES.find((s) => s.id === v); return `Enters ${st ? st.label : (v || 'any stage')}`; }
  if (t.id === 'disposition') { const d = CALL_DISPOSITIONS.find((x) => x.id === v); return `Call: ${d ? d.label : (v || 'any outcome')}`; }
  if (t.id === 'tag_added') return `Tag #${v || 'any'}`;
  if (t.id === 'appointment_booked') return v ? `Books an appointment, tagged #${v}` : 'Books an appointment';
  if (t.id === 'purchase') { const k = PURCHASE_KINDS.find((x) => x.id === v); return `Buys: ${k ? k.label.toLowerCase() : 'anything'}`; }
  if (t.id === 'recruit_stage') { const o = recruitStageOptions().find((x) => x.value === v); return `Recruiting: ${o ? o.label : 'any stage'}`; }
  if (t.id === 'went_quiet') return `Quiet for ${clampQuietDays(v)} days`;
  return 'Manual';
}

function renderList() {
  const host = $('seq-list');
  // What each sequence did, from how its enrollments ended.
  const results = sequenceResults(state.enrollments);
  if (!state.sequences.length) {
    host.innerHTML = `<div class="card"><div class="crm-subpanel-empty">No sequences yet. Start with a 3-step "no answer" cadence: text now, text in 2 days, task in 5 days.</div></div>`;
    return;
  }
  host.innerHTML = state.sequences.map((s) => `
    <div class="card seq-item ${state.editing === s.id ? 'active' : ''}" data-seq="${escapeHtml(s.id)}">
      <div class="seq-item-head">
        <div>
          <div class="crm-mini-title">${escapeHtml(s.name)} ${s.active === false ? '<span class="tpl-chip">paused</span>' : ''}</div>
          <div class="crm-mini-sub">${escapeHtml(triggerLabel(s))} · ${(s.steps || []).length} step${(s.steps || []).length === 1 ? '' : 's'}</div>
          <div class="crm-mini-sub" data-seq-results="${escapeHtml(s.id)}">${escapeHtml(resultsLine(results[s.id]))}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="crm-chip" data-seq-enroll="${escapeHtml(s.id)}">Enroll…</button>
          <button class="crm-chip" data-seq-edit="${escapeHtml(s.id)}">Edit</button>
        </div>
      </div>
      <div class="seq-steps-mini">
        ${(s.steps || []).map((st, i) => `<span class="seq-step-pill">${i + 1}. ${st.channel}${st.delayHours ? ' +' + fmtDelay(st.delayHours) : ''}</span>`).join('')}
      </div>
    </div>`).join('');
  host.querySelectorAll('[data-seq-edit]').forEach((b) => b.addEventListener('click', () => openEditor(b.getAttribute('data-seq-edit'))));
  host.querySelectorAll('[data-seq-enroll]').forEach((b) => b.addEventListener('click', () => openEnrollModal(b.getAttribute('data-seq-enroll'))));
}

function fmtDelay(h) {
  h = Number(h) || 0;
  if (h % 24 === 0 && h >= 24) return `${h / 24}d`;
  return `${h}h`;
}

function openEditor(id) {
  state.editing = id;
  if (id === 'new') state.draft = blankDraft();
  else {
    const s = state.sequences.find((x) => x.id === id);
    if (!s) return;
    state.draft = {
      name: s.name || '', active: s.active !== false, stopOnReply: s.stopOnReply !== false,
      stopOnBooking: s.stopOnBooking !== false, stopOnPurchase: s.stopOnPurchase !== false,
      smsPurpose: s.smsPurpose === 'inquiry' ? 'inquiry' : 'marketing',
      trigger: { type: (s.trigger && s.trigger.type) || 'manual', value: (s.trigger && s.trigger.value) || null },
      onlyIfTagged: Array.isArray(s.onlyIfTagged) ? s.onlyIfTagged.slice() : [],
      steps: (s.steps || []).map((st) => ({ ...st }))
    };
  }
  renderList();
  renderEditor();
}

function triggerValueHtml(d) {
  const t = d.trigger.type;
  if (t === 'stage_change') return `<select class="c-input crm-select" id="seq-trigger-value"><option value="">Any stage</option>${STAGES.map((s) => `<option value="${s.id}" ${d.trigger.value === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}</select>`;
  if (t === 'disposition') return `<select class="c-input crm-select" id="seq-trigger-value"><option value="">Any outcome</option>${CALL_DISPOSITIONS.map((x) => `<option value="${x.id}" ${d.trigger.value === x.id ? 'selected' : ''}>${escapeHtml(x.label)}</option>`).join('')}</select>`;
  if (t === 'tag_added') return `<input class="c-input" id="seq-trigger-value" placeholder="tag name (without #)" value="${escapeHtml(d.trigger.value || '')}" />`;
  if (t === 'appointment_booked') return `<input class="c-input" id="seq-trigger-value" placeholder="any contact, or a tag name (without #)" value="${escapeHtml(d.trigger.value || '')}" />`;
  if (t === 'purchase') return `<select class="c-input crm-select" id="seq-trigger-value"><option value="">Any purchase</option>${PURCHASE_KINDS.map((x) => `<option value="${x.id}" ${d.trigger.value === x.id ? 'selected' : ''}>${escapeHtml(x.label)}</option>`).join('')}</select>`;
  if (t === 'went_quiet') return `<input class="c-input" id="seq-trigger-value" type="number" min="7" max="365" step="1" style="max-width:120px;" value="${clampQuietDays(d.trigger.value)}" />`;
  if (t === 'recruit_stage') return `<select class="c-input crm-select" id="seq-trigger-value"><option value="">Any recruiting stage</option>${recruitStageOptions().map((x) => `<option value="${x.value}" ${d.trigger.value === x.value ? 'selected' : ''}>${escapeHtml(x.label)}</option>`).join('')}</select>`;
  return '';
}

/** A "Lead goes quiet" sequence that has not been saved yet. */
function newQuiet(d) {
  return state.editing === 'new' && !!d && !!d.trigger && d.trigger.type === 'went_quiet';
}

// "Lead goes quiet" reads a date, so it can reach people nothing else would.
// The editor says who it takes, asks for the audience, and can count them
// before the switch is touched.
function quietHtml(d, isNew) {
  const days = clampQuietDays(d.trigger.value);
  return `
      <div class="crm-field" style="margin-top:10px;">
        <label>Only leads with any of these tags (separate with commas)</label>
        <input class="c-input" id="seq-only-tags" placeholder="Alignment Audit, Priority Lead, Speaking Request" value="${escapeHtml((d.onlyIfTagged || []).join(', '))}" />
      </div>
      <div class="crm-mini-sub" style="margin-top:6px;">
        Takes a lead between ${days} and ${days + QUIET_WINDOW_DAYS} days after the last contact. Anyone quiet for longer is left alone, so switching this on never sweeps your old list.
        Customers, closed leads, deals in Negotiating, recruits, unsubscribed contacts and anyone already in a sequence are never taken.
        It looks once a day, on weekdays between 9am and 5pm, and enrolls up to 20 leads a day. With no tags named, every other lead qualifies.
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;">
        <button class="btn btn-ghost" id="seq-quiet-preview" type="button" ${isNew ? 'disabled title="Save the sequence first"' : ''} style="white-space:nowrap;">Count who qualifies today</button>
        <span class="crm-mini-sub" id="seq-quiet-count">${isNew ? 'Save first, then count. A new one is saved paused, so nobody is enrolled before you have seen the number.' : 'Counts from the saved version. Nobody is enrolled by counting.'}</span>
      </div>`;
}

function stepHtml(st, i, total) {
  const tplOpts = state.templates.filter((t) => t.channel === (st.channel === 'email' ? 'email' : 'sms'));
  return `
    <div class="seq-step" data-step="${i}">
      <div class="seq-step-head">
        <span class="seq-step-num">${i + 1}</span>
        <select class="c-input crm-select seq-step-channel" data-i="${i}" style="max-width:130px;">
          <option value="sms" ${st.channel === 'sms' ? 'selected' : ''}>Text</option>
          <option value="email" ${st.channel === 'email' ? 'selected' : ''}>Email</option>
          <option value="task" ${st.channel === 'task' ? 'selected' : ''}>Task for me</option>
        </select>
        <span class="crm-mini-sub">after</span>
        <input class="c-input seq-step-delay" data-i="${i}" type="number" min="0" step="1" value="${Number(st.delayHours) || 0}" style="max-width:80px;" />
        <span class="crm-mini-sub">hours${i === 0 ? ' from enrollment' : ' from the previous step'}</span>
        <span style="flex:1;"></span>
        <button class="task-del" data-step-up="${i}" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button>
        <button class="task-del" data-step-down="${i}" ${i === total - 1 ? 'disabled' : ''} title="Move down">↓</button>
        <button class="task-del" data-step-del="${i}" title="Remove step">×</button>
      </div>
      ${st.channel !== 'task' ? `
        <select class="c-input crm-select seq-step-template" data-i="${i}" style="margin-top:8px;">
          <option value="">Write it here…</option>
          ${tplOpts.map((t) => `<option value="${t.id}" ${st.templateId === t.id ? 'selected' : ''}>Template: ${escapeHtml(t.name)}</option>`).join('')}
        </select>` : ''}
      ${st.channel === 'email' && !st.templateId ? `<input class="c-input seq-step-subject" data-i="${i}" placeholder="Subject" value="${escapeHtml(st.subject || '')}" style="margin-top:8px;" />` : ''}
      ${!st.templateId ? `<textarea class="c-textarea seq-step-body" data-i="${i}" rows="3" placeholder="${st.channel === 'task' ? 'Task title, e.g. Call {{firstName}} back' : 'Hi {{firstName}}, this is {{ownerFirstName}}…'}" style="margin-top:8px;">${escapeHtml(st.body || '')}</textarea>` : ''}
    </div>`;
}

function renderEditor() {
  const host = $('seq-editor');
  const d = state.draft;
  if (!state.editing || !d) {
    host.innerHTML = `<div class="card"><div class="crm-subpanel-empty">Pick a sequence to edit, or create a new one.</div></div>`;
    return;
  }
  const isNew = state.editing === 'new';
  host.innerHTML = `
    <div class="card">
      <div class="crm-form-row-grid">
        <div class="crm-field"><label>Name</label><input class="c-input" id="seq-name" value="${escapeHtml(d.name)}" placeholder="No answer follow-up" /></div>
        <div class="crm-field"><label>Starts when</label>
          <select class="c-input crm-select" id="seq-trigger">
            ${SEQUENCE_TRIGGERS.map((t) => `<option value="${t.id}" ${d.trigger.type === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
          </select></div>
      </div>
      <div class="crm-field" id="seq-trigger-value-wrap" style="margin-top:10px;${d.trigger.type === 'manual' ? 'display:none;' : ''}">
        <label>${d.trigger.type === 'appointment_booked' ? 'Only contacts with this tag (leave empty for everyone who books)' : (d.trigger.type === 'went_quiet' ? 'Days with no email, text, call or meeting in either direction' : 'Which one')}</label>${triggerValueHtml(d)}
      </div>
      ${d.trigger.type === 'went_quiet' ? quietHtml(d, isNew) : ''}
      <div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:12px;">
        <label class="crm-consent-check"><input type="checkbox" id="seq-active" ${d.active && !newQuiet(d) ? 'checked' : ''} ${newQuiet(d) ? 'disabled title="Saved paused. Count who qualifies, then switch it on."' : ''} /> Active</label>
        <label class="crm-consent-check"><input type="checkbox" id="seq-stop" ${d.stopOnReply ? 'checked' : ''} /> Stop when the contact replies or calls</label>
        <label class="crm-consent-check"><input type="checkbox" id="seq-stop-booking" ${d.stopOnBooking ? 'checked' : ''} /> Stop when they book an appointment</label>
        <label class="crm-consent-check"><input type="checkbox" id="seq-stop-purchase" ${d.stopOnPurchase ? 'checked' : ''} /> Stop when they buy</label>
      </div>
      <div class="crm-mini-sub" style="margin-top:6px;">Leave the last two ticked for anything that sells or asks for a call. Untick them for a series that should keep going afterwards, such as course onboarding. A sequence that starts on a booking or a purchase is never stopped by the one that started it.</div>

      <label class="crm-field-label" style="display:block;margin:14px 0 6px;" for="seq-sms-purpose">Texts in this sequence are</label>
      <select id="seq-sms-purpose" class="c-input crm-select" style="max-width:640px;">
        <option value="marketing" ${d.smsPurpose !== 'inquiry' ? 'selected' : ''}>Marketing or promotional: sent only to contacts who ticked both text consent boxes</option>
        <option value="inquiry" ${d.smsPurpose === 'inquiry' ? 'selected' : ''}>About their own inquiry, booking or program: sent to contacts who ticked the first text consent box</option>
      </select>
      <div class="crm-mini-sub" style="margin-top:6px;">Only matters if a step is a text. A contact who only texted you first is never sent a sequence text, and anyone who replied STOP is never texted at all.</div>

      <label class="crm-field-label" style="display:block;margin:18px 0 8px;">Steps</label>
      <div id="seq-steps">${d.steps.map((st, i) => stepHtml(st, i, d.steps.length)).join('')}</div>
      <button class="btn btn-ghost" id="seq-add-step" style="margin-top:10px;">+ Add step</button>

      ${isNew ? '' : `
      <label class="crm-field-label" style="display:block;margin:18px 0 6px;">Results</label>
      <div class="crm-mini-sub" id="seq-results">${escapeHtml(resultsDetail(sequenceResults(state.enrollments)[state.editing]))}</div>`}

      <label class="crm-field-label" style="display:block;margin:18px 0 6px;">Read it in your inbox first</label>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <button class="btn btn-ghost" id="seq-test" type="button" ${isNew ? 'disabled title="Save the sequence first"' : ''} style="white-space:nowrap;">Send a test to me</button>
        <span class="crm-mini-sub" id="seq-test-msg" style="flex:1;min-width:220px;">${isNew ? 'Save first, then send a test.' : 'Sends every email and text in the saved version to your own address, each marked [TEST]. Nobody is enrolled and no task is created. It works while the sequence is paused.'}</span>
      </div>

      <div class="crm-save-row" style="margin-top:18px;">
        <span id="seq-status" class="crm-save-status"></span>
        ${isNew ? '' : '<button class="btn btn-ghost" id="seq-delete" style="margin-right:auto;">Delete</button>'}
        <button class="btn btn-ghost" id="seq-cancel">Cancel</button>
        <button class="btn btn-primary" id="seq-save">${isNew ? 'Create sequence' : 'Save sequence'}</button>
      </div>
    </div>`;
  wireEditor();
}

function syncDraft() {
  const d = state.draft;
  d.name = $('seq-name').value;
  d.trigger.type = $('seq-trigger').value;
  const tv = $('seq-trigger-value');
  d.trigger.value = tv ? (tv.value || null) : null;
  const only = $('seq-only-tags');
  // No field on screen means another trigger: the saved audience is kept.
  if (only) d.onlyIfTagged = only.value.split(',').map((t) => t.trim()).filter(Boolean);
  // A typed number the server would clamp is clamped here, so the page and
  // the server agree on who qualifies.
  if (d.trigger.type === 'went_quiet') d.trigger.value = String(clampQuietDays(d.trigger.value));
  // "Lead goes quiet" can only be counted once it is saved, so a new one is
  // always saved paused: the first tick must not enroll anyone unseen.
  d.active = newQuiet(d) ? false : $('seq-active').checked;
  d.stopOnReply = $('seq-stop').checked;
  d.stopOnBooking = $('seq-stop-booking').checked;
  d.stopOnPurchase = $('seq-stop-purchase').checked;
  if ($('seq-sms-purpose')) d.smsPurpose = $('seq-sms-purpose').value === 'inquiry' ? 'inquiry' : 'marketing';
  document.querySelectorAll('.seq-step-channel').forEach((el) => { d.steps[el.dataset.i].channel = el.value; });
  document.querySelectorAll('.seq-step-delay').forEach((el) => { d.steps[el.dataset.i].delayHours = Number(el.value) || 0; });
  document.querySelectorAll('.seq-step-template').forEach((el) => { d.steps[el.dataset.i].templateId = el.value || null; });
  document.querySelectorAll('.seq-step-subject').forEach((el) => { d.steps[el.dataset.i].subject = el.value; });
  document.querySelectorAll('.seq-step-body').forEach((el) => { d.steps[el.dataset.i].body = el.value; });
}

function wireEditor() {
  const d = state.draft;
  $('seq-trigger').addEventListener('change', () => {
    const was = d.trigger.type;
    syncDraft();
    d.trigger.value = null;
    // The audience box only shows for "Lead goes quiet". Left behind on
    // another trigger it would be a filter nobody can see.
    if (was === 'went_quiet' && d.trigger.type !== 'went_quiet') d.onlyIfTagged = [];
    renderEditor();
  });
  const quietDaysInput = d.trigger.type === 'went_quiet' ? $('seq-trigger-value') : null;
  if (quietDaysInput) quietDaysInput.addEventListener('change', () => { syncDraft(); renderEditor(); });
  $('seq-add-step').addEventListener('click', () => {
    syncDraft();
    d.steps.push({ channel: 'sms', delayHours: 48, templateId: null, subject: '', body: '' });
    renderEditor();
  });
  document.querySelectorAll('.seq-step-channel, .seq-step-template').forEach((el) =>
    el.addEventListener('change', () => { syncDraft(); renderEditor(); }));
  document.querySelectorAll('[data-step-del]').forEach((b) => b.addEventListener('click', () => {
    syncDraft(); d.steps.splice(Number(b.dataset.stepDel), 1); renderEditor();
  }));
  document.querySelectorAll('[data-step-up]').forEach((b) => b.addEventListener('click', () => {
    syncDraft(); const i = Number(b.dataset.stepUp); [d.steps[i - 1], d.steps[i]] = [d.steps[i], d.steps[i - 1]]; renderEditor();
  }));
  document.querySelectorAll('[data-step-down]').forEach((b) => b.addEventListener('click', () => {
    syncDraft(); const i = Number(b.dataset.stepDown); [d.steps[i + 1], d.steps[i]] = [d.steps[i], d.steps[i + 1]]; renderEditor();
  }));
  const count = $('seq-quiet-preview');
  if (count) count.addEventListener('click', async () => {
    const line = $('seq-quiet-count');
    count.disabled = true;
    line.textContent = 'Counting…';
    try {
      const r = await previewQuietLeads(state.companyId, state.editing);
      const n = Number(r.qualify) || 0;
      const names = (r.names || []).slice(0, 5).map((x) => escapeHtml(x)).join(', ');
      line.innerHTML = n === 0
        ? 'Nobody qualifies today.'
        : `<strong>${n}</strong> ${n === 1 ? 'lead qualifies' : 'leads qualify'} today${n > Number(r.today) ? `; ${Number(r.today)} would start today and the rest on the following days` : ''}${names ? `. First: ${names}${n > 5 ? ' and others' : ''}` : ''}.`;
    } catch (e) {
      line.textContent = 'Could not count: ' + (e.message || e);
    }
    count.disabled = false;
  });
  const test = $('seq-test');
  if (test) test.addEventListener('click', async () => {
    const line = $('seq-test-msg');
    test.disabled = true;
    line.style.color = '';
    line.textContent = 'Sending…';
    try {
      const r = await sendSequenceTest(state.companyId, state.editing);
      line.textContent = testResultText(r);
    } catch (e) {
      line.textContent = 'Test not sent: ' + (e.message || e);
      line.style.color = '#e60306';
    }
    test.disabled = false;
  });
  $('seq-cancel').addEventListener('click', () => { state.editing = null; state.draft = null; renderList(); renderEditor(); });
  const del = $('seq-delete');
  if (del) del.addEventListener('click', async () => {
    if (!confirm('Delete this sequence? Active enrollments in it will stop.')) return;
    try {
      await deleteSequence(state.companyId, state.editing);
      state.editing = null; state.draft = null;
      await reload();
    } catch (e) { alert('Could not delete: ' + (e.message || e)); }
  });
  $('seq-save').addEventListener('click', async () => {
    syncDraft();
    const st = $('seq-status');
    if (!d.name.trim()) { st.textContent = 'Give it a name.'; st.className = 'crm-save-status err'; return; }
    if (!d.steps.length) { st.textContent = 'Add at least one step.'; st.className = 'crm-save-status err'; return; }
    const empty = d.steps.findIndex((s) => !s.templateId && !(s.body || '').trim());
    if (empty !== -1) { st.textContent = `Step ${empty + 1} has no message.`; st.className = 'crm-save-status err'; return; }
    try {
      let savedPaused = false;
      if (state.editing === 'new') {
        savedPaused = newQuiet(d);
        const created = await createSequence(state.companyId, d);
        state.editing = created.id;
      } else {
        await updateSequence(state.companyId, state.editing, d);
      }
      await reload();
      openEditor(state.editing);
      const s2 = $('seq-status');
      if (s2) { s2.textContent = savedPaused ? 'Saved paused. Count who qualifies, then tick Active and save.' : 'Saved'; s2.className = 'crm-save-status ok'; }
    } catch (e) {
      st.textContent = 'Error: ' + (e.message || e); st.className = 'crm-save-status err';
    }
  });
}

// What the test did, in a sentence the owner can act on.
function testResultText(r) {
  if (!r || !r.ok) return 'Test not sent.';
  const parts = [`${r.sent} test email${r.sent === 1 ? '' : 's'} sent to ${r.to}. Check your inbox, and Promotions.`];
  const tasks = Array.isArray(r.tasks) ? r.tasks : [];
  if (tasks.length) parts.push(`${tasks.length} task step${tasks.length === 1 ? ' is' : 's are'} not sent: ${tasks.length === 1 ? 'it lands' : 'they land'} on your task list when the sequence runs.`);
  const skipped = Array.isArray(r.skipped) ? r.skipped : [];
  if (skipped.length) parts.push(`Left out: ${skipped.map((x) => `step ${x.n} (${x.reason})`).join(', ')}.`);
  return parts.join(' ');
}

// ── Go-live check ────────────────────────────────────────────────────────
// A sequence switched on while the clock is down, or while replies go where
// the CRM cannot see them, looks fine and does the wrong thing. This says so
// before the switch is touched. Open when something needs fixing.
const GOLIVE_MARK = { ok: '✓', fix: '!', note: '·' };
const GOLIVE_COLOR = { ok: '#1a7f4b', fix: '#e60306', note: '#888' };

async function renderGoLive() {
  const host = $('seq-golive');
  if (!host) return;
  const result = readinessChecks(await getSequenceReadiness(state.companyId), state.sequences);
  host.innerHTML = `
    <details class="card" id="seq-golive-card" style="margin:12px 0 16px;" ${result.fixes ? 'open' : ''}>
      <summary style="cursor:pointer;font-weight:600;${result.fixes ? 'color:#e60306;' : ''}">${escapeHtml(readinessHeadline(result))}</summary>
      <div style="margin-top:10px;">
        ${result.items.map((i) => `
          <div class="crm-mini-row" data-golive="${escapeHtml(i.id)}" data-state="${escapeHtml(i.state)}" style="align-items:flex-start;">
            <span aria-hidden="true" style="width:18px;flex:none;font-weight:700;color:${GOLIVE_COLOR[i.state] || '#888'};">${GOLIVE_MARK[i.state] || '·'}</span>
            <div class="crm-mini-main">
              <div class="crm-mini-title">${escapeHtml(i.title)}${i.state === 'fix' ? ' <span class="tpl-chip">fix first</span>' : ''}</div>
              <div class="crm-mini-sub">${escapeHtml(i.detail)}</div>
            </div>
          </div>`).join('')}
        <div class="crm-mini-sub" style="margin-top:10px;">To read a sequence before it goes on, open it and press "Send a test to me".</div>
      </div>
    </details>`;
}

function renderEnrollments() {
  const host = $('seq-enrollments');
  const active = state.enrollments.filter((e) => e.status === 'active');
  if (!active.length) { host.innerHTML = `<div class="crm-subpanel-empty">Nobody is in a sequence right now.</div>`; return; }
  host.innerHTML = active.slice(0, 100).map((e) => {
    const seq = state.sequences.find((s) => s.id === e.sequenceId);
    const total = seq ? (seq.steps || []).length : '?';
    return `
      <div class="crm-mini-row">
        <div class="crm-mini-main">
          <div class="crm-mini-title"><a href="/contact?id=${encodeURIComponent(e.contactId)}" style="color:inherit;text-decoration:none;">${escapeHtml(e.contactName || e.contactId)}</a>
            <span class="crm-mini-sub">${escapeHtml(e.sequenceName || (seq && seq.name) || '')}</span></div>
          <div class="crm-mini-sub">Step ${(Number(e.currentStep) || 0) + 1} of ${total} · next ${fmtDateTime(e.nextRunAt)}${e.lastOutcome ? ' · last: ' + escapeHtml(e.lastOutcome) : ''}${Number(e.skippedCount) ? ` · <strong>${Number(e.skippedCount)} not sent</strong>` : ''}</div>
        </div>
        <button class="crm-chip" data-stop="${escapeHtml(e.id)}" data-contact="${escapeHtml(e.contactId)}" data-seqname="${escapeHtml(e.sequenceName || '')}">Stop</button>
      </div>`;
  }).join('');
  host.querySelectorAll('[data-stop]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await stopEnrollment(state.companyId, b.dataset.stop, { reason: 'manual', contactId: b.dataset.contact, sequenceName: b.dataset.seqname });
      await reload();
    } catch (e) { alert('Could not stop: ' + (e.message || e)); }
  }));
}

// ── Enroll modal: pick a smart list or individual contacts ──────────────
async function openEnrollModal(sequenceId) {
  const seq = state.sequences.find((s) => s.id === sequenceId);
  if (!seq) return;
  const root = $('modal-root');
  // Both lookups, because a smart list filter that needs data it was not
  // given is skipped, not failed: without appointments, "Booked this week"
  // matched every contact and this modal offered to enroll all of them.
  const [calls, appointments] = await Promise.all([
    listCalls(state.companyId, { max: 500 }),
    listAppointments(state.companyId)
  ]);
  root.innerHTML = `
    <div class="crm-modal-backdrop" id="modal-bd">
      <div class="crm-modal auth-card">
        <h1>Enroll in <span>${escapeHtml(seq.name)}</span></h1>
        <div class="crm-form">
          <div class="crm-form-row"><label>Smart list</label>
            <select class="c-input crm-select" id="en-list">
              <option value="">— pick a list —</option>
              ${state.smartLists.map((l) => `<option value="${l.id}">${escapeHtml(l.name)} (${applySmartList(l, state.contacts, { calls, appointments }).length})</option>`).join('')}
            </select></div>
          <div class="crm-form-row"><label>Or one contact</label>
            <select class="c-input crm-select" id="en-contact">
              <option value="">— pick a contact —</option>
              ${state.contacts.map((c) => `<option value="${c.id}">${escapeHtml(c.name || 'Unnamed')}${c.phone ? '' : ' (no phone)'}</option>`).join('')}
            </select></div>
          <div id="en-err" class="auth-error" style="display:none;"></div>
          <div id="en-note" class="crm-mini-sub"></div>
          <div class="crm-modal-actions">
            <button type="button" class="btn btn-ghost" id="en-cancel">Cancel</button>
            <button type="button" class="btn btn-primary" id="en-go">Enroll</button>
          </div>
        </div>
      </div>
    </div>`;
  const close = () => { root.innerHTML = ''; };
  $('en-cancel').addEventListener('click', close);
  $('modal-bd').addEventListener('click', (e) => { if (e.target.id === 'modal-bd') close(); });
  $('en-go').addEventListener('click', async () => {
    const listId = $('en-list').value;
    const contactId = $('en-contact').value;
    const btn = $('en-go'); btn.disabled = true;
    const err = $('en-err'); err.style.display = 'none';
    try {
      let targets = [];
      if (listId) targets = applySmartList(state.smartLists.find((l) => l.id === listId), state.contacts, { calls, appointments });
      else if (contactId) targets = state.contacts.filter((c) => c.id === contactId);
      if (!targets.length) throw new Error('Pick a list or a contact.');
      if (targets.length > 1 && !confirm(`Enroll ${targets.length} contacts in "${seq.name}"?`)) { btn.disabled = false; return; }
      let ok = 0, skipped = 0;
      for (const c of targets) {
        try { await enrollContact(state.companyId, sequenceId, c, { source: listId ? 'smart list' : 'manual' }); ok++; }
        catch (e) { skipped++; }
      }
      $('en-note').textContent = `${ok} enrolled${skipped ? `, ${skipped} skipped (already enrolled)` : ''}.`;
      await reload();
      setTimeout(close, 900);
    } catch (e) {
      err.textContent = e.message || String(e); err.style.display = '';
      btn.disabled = false;
    }
  });
}

async function reload() {
  [state.sequences, state.enrollments] = await Promise.all([
    listSequences(state.companyId), listEnrollments(state.companyId)
  ]);
  renderList();
  renderEnrollments();
  renderClock();
  renderGoLive();
}

// The clock runs every five minutes. Half an hour of silence means it has
// stopped, and delayed steps are waiting on it.
const CLOCK_STALE_MINUTES = 30;

function clockLine(clock) {
  if (!clock || clock.lastFinishedAt == null) return { text: '', warn: false };
  const m = Number(clock.minutesAgo) || 0;
  const ago = m < 1 ? 'under a minute ago' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  if (m >= CLOCK_STALE_MINUTES) {
    return { text: `The automation clock last ran ${ago}. Delayed steps and reminders are waiting on it. Press Run due steps now, then check the clock setup in docs/crm-clock.md.`, warn: true };
  }
  if (clock.lastOk === false) return { text: `The automation clock ran ${ago}, and part of that run failed.`, warn: true };
  return { text: `Automation clock: last ran ${ago}.`, warn: false };
}

async function renderClock() {
  const host = $('seq-clock');
  if (!host) return;
  const line = clockLine(await getAutomationClock(state.companyId));
  host.textContent = line.text;
  host.style.color = line.warn ? '#e60306' : '';
  host.style.fontWeight = line.warn ? '600' : '';
}

async function main() {
  if (!firebaseReady) return;
  const u = await onAuthReady();
  if (!u) { location.replace('/login.html?next=' + encodeURIComponent('/sequences.html')); return; }
  const info = await getRoleInfo(true);
  if (!info.isAdmin) { location.replace('/index.html'); return; }
  state.uid = u.uid;

  const content = renderCrmShell({ active: 'sequences', title: 'Sequences', user: u, role: info.role });
  let companyId = new URLSearchParams(location.search).get('companyId') || info.companyId || null;
  {
    try { const r = await resolveCrmCompany(u.uid, { own: info.companyId || null }); if (r.companyId) companyId = r.companyId; } catch (e) {}
  }
  if (companyId) mountCrmCompanySwitcher(u.uid, companyId);
  if (!companyId) {
    content.innerHTML = `<div class="card"><div class="auth-error">You are not an admin of any company yet. Use /owner.html.</div></div>`;
    return;
  }
  state.companyId = companyId;
  content.innerHTML = `<div class="crm-section-sub">Loading sequences…</div>`;

  [state.templates, state.contacts, state.smartLists] = await Promise.all([
    listTemplates(companyId), listContacts(companyId), ensureDefaultSmartLists(companyId)
  ]);
  content.innerHTML = layoutHtml();
  await reload();
  renderEditor();

  $('seq-new').addEventListener('click', () => openEditor('new'));
  $('seq-run-now').addEventListener('click', async () => {
    const b = $('seq-run-now'); b.disabled = true; b.textContent = 'Running…';
    const r = await runAutomationNow(companyId);
    b.disabled = false; b.textContent = 'Run due steps now';
    alert(r && r.sequences ? `Processed ${r.sequences.processed || 0} due step${r.sequences.processed === 1 ? '' : 's'}.` : 'Could not reach the automation service.');
    await reload();
  });
}

main();
