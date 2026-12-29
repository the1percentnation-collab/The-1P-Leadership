// Email page of an agent's private CRM: connect Gmail, set the name and
// address on their emails, and send campaigns from the emails the owner
// approved. Everything goes through the agentEmail callable; this page reads
// nothing about sending from the database itself.

import { functions, firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { getRoleInfo } from './roles.js';
import { renderCrmShell } from './crm-shell.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { STAGES, listContacts, escapeHtml, fmtDateTime } from './crm.js';

const $ = (id) => document.getElementById(id);
const state = { cid: null, data: null, tags: [], count: null, requestId: null, asked: 0 };

const api = async (action, payload = {}) =>
  (await httpsCallable(functions, 'agentEmail')({ companyId: state.cid, action, ...payload })).data;

function say(cls, text) {
  const el = $('ae-msg');
  el.innerHTML = text ? `<div class="${cls}">${escapeHtml(text)}</div>` : '';
  if (text) el.scrollIntoView({ block: 'nearest' });
}

/** Run something from a button: one at a time, with any failure shown. */
async function busy(btn, label, fn) {
  const was = btn.textContent;
  btn.disabled = true; btn.textContent = label; say('', '');
  try { await fn(); }
  catch (e) { say('auth-error', e.message || String(e)); }
  finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = was; } }
}

const STATUS = { preparing: 'Preparing', sending: 'Sending', done: 'Finished', stopped: 'Stopped' };

function gmailCard({ settings: s, usage: u, available }) {
  if (!s.connected) {
    return `<div class="card"><h2>Your Gmail</h2>
      ${s.error ? `<div class="auth-error">${escapeHtml(s.error)}</div>` : ''}
      <p class="crm-section-sub">Emails you send here go out from your own Gmail, and replies land in your inbox. The CRM can send for you. It cannot read your mail.</p>
      ${available
        ? '<button class="btn btn-primary" id="ae-connect" style="margin-top:14px;">Connect Gmail</button>'
        : '<p class="crm-section-sub" style="margin-top:10px;">Gmail sending is not set up on this site yet.</p>'}
    </div>`;
  }
  return `<div class="card"><h2>Your Gmail</h2>
    <p>Connected as <strong>${escapeHtml(s.email)}</strong></p>
    <p class="crm-section-sub" style="margin:4px 0 0;">${u.sent} of ${u.limit} emails sent today. Campaigns can use up to ${u.campaignLimit} of them.</p>
    <button class="btn btn-ghost" id="ae-disconnect" style="margin-top:14px;">Disconnect</button>
  </div>`;
}

function settingsCard({ settings: s }) {
  return `<div class="card"><h2>On your emails</h2>
    <div class="crm-field"><label for="ae-name">Your name</label><input class="c-input" id="ae-name" maxlength="80" value="${escapeHtml(s.fromName)}"></div>
    <div class="crm-field" style="margin-top:12px;"><label for="ae-postal">Mailing address</label>
      <input class="c-input" id="ae-postal" maxlength="200" value="${escapeHtml(s.postalAddress)}" placeholder="Street or PO box, city, state, ZIP">
      <span class="crm-section-sub">Shown at the bottom of campaigns. US law requires one on marketing email.</span></div>
    <div class="crm-field" style="margin-top:12px;"><label for="ae-sig">Signature</label><textarea class="c-textarea" id="ae-sig" rows="3" maxlength="1000">${escapeHtml(s.signature)}</textarea></div>
    <button class="btn btn-primary" id="ae-save" style="margin-top:14px;">Save</button>
  </div>`;
}

function campaignCard({ settings: s, templates }) {
  const head = '<div class="card"><h2>New campaign</h2>';
  if (!s.connected) return `${head}<p class="crm-section-sub">Connect your Gmail to send campaigns.</p></div>`;
  if (!s.postalAddress) return `${head}<p class="crm-section-sub">Save your mailing address above to send campaigns.</p></div>`;
  if (!templates.length) return `${head}<p class="crm-section-sub">No approved emails yet. They appear here once The One Percent adds them.</p></div>`;
  const box = (group, value, label) =>
    `<label style="display:inline-flex;gap:6px;align-items:center;margin:0 14px 8px 0;"><input type="checkbox" name="${group}" value="${escapeHtml(value)}"> ${escapeHtml(label)}</label>`;
  return `${head}
    <div class="crm-field"><label for="ae-tpl">Email</label><select class="c-input" id="ae-tpl">
      ${templates.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}</select></div>
    <div id="ae-preview" style="margin-top:12px;padding:14px;border:1px solid var(--border);border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.6;"></div>
    <button class="btn btn-ghost" id="ae-test" style="margin-top:10px;">Send me a test</button>
    <div class="crm-field" style="margin-top:18px;"><label for="ae-mode">Send to</label><select class="c-input" id="ae-mode">
      <option value="">Choose who gets it</option><option value="tags">Contacts with a tag</option>
      <option value="stages">Contacts in a stage</option><option value="all">All my contacts</option></select></div>
    <div id="ae-tags" hidden style="margin-top:12px;">${state.tags.length ? state.tags.map((t) => box('tag', t, t)).join('') : '<span class="crm-section-sub">None of your contacts have tags yet.</span>'}</div>
    <div id="ae-stages" hidden style="margin-top:12px;">${STAGES.map((x) => box('stage', x.id, x.label)).join('')}</div>
    <p id="ae-count" role="status" class="crm-section-sub" style="margin:14px 0;"></p>
    <button class="btn btn-primary" id="ae-send" disabled>Send campaign</button>
  </div>`;
}

function historyCard({ campaigns }) {
  if (!campaigns.length) return '';
  const line = (c) => {
    const n = c.counts;
    return [`${n.sent || 0} of ${c.total} sent`, n.failed && `${n.failed} failed`, n.skipped && `${n.skipped} skipped`,
      n.unknown && `${n.unknown} not confirmed (check your Sent folder)`].filter(Boolean).join(', ');
  };
  return `<div class="card"><h2>Your campaigns</h2>${campaigns.map((c) => `
    <div style="padding:12px 0;border-top:1px solid var(--border);display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;">
      <div><strong>${escapeHtml(c.name)}</strong> · ${STATUS[c.status] || escapeHtml(c.status)}
        <div class="crm-section-sub" style="margin:4px 0 0;">${escapeHtml(c.createdAt ? fmtDateTime(new Date(c.createdAt)) + ' · ' : '')}${escapeHtml(line(c))}</div>
        ${c.note ? `<div class="crm-section-sub" style="margin:4px 0 0;">${escapeHtml(c.note)}</div>` : ''}</div>
      ${['preparing', 'sending'].includes(c.status) ? `<button class="btn btn-ghost" data-stop="${escapeHtml(c.id)}">Stop</button>` : ''}
    </div>`).join('')}</div>`;
}

const template = () => state.data.templates.find((t) => t.id === $('ae-tpl').value);

function paintPreview() {
  const t = template();
  const name = state.data.settings.fromName;
  const fill = (x) => x.replace(/\{\{\s*firstName\s*\}\}/g, '[first name]').replace(/\{\{\s*agentName\s*\}\}/g, () => name);
  $('ae-preview').textContent = `${fill(t.subject)}\n\n${fill(t.body)}`;
}

function currentFilter() {
  const mode = $('ae-mode').value;
  const picked = (g) => [...document.querySelectorAll(`input[name="${g}"]:checked`)].map((i) => i.value);
  if (mode === 'tags') return { mode, tags: picked('tag') };
  if (mode === 'stages') return { mode, stages: picked('stage') };
  return mode ? { mode } : null;
}

async function recount() {
  const mode = $('ae-mode').value;
  $('ae-tags').hidden = mode !== 'tags';
  $('ae-stages').hidden = mode !== 'stages';
  const ask = ++state.asked;
  const f = currentFilter();
  state.count = null;
  state.requestId = null;
  $('ae-send').disabled = true;
  $('ae-send').textContent = 'Send campaign';
  if (!f || (f.tags && !f.tags.length) || (f.stages && !f.stages.length)) { $('ae-count').textContent = ''; return; }
  $('ae-count').textContent = 'Counting…';
  try {
    const r = await api('audience', { filter: f });
    if (ask !== state.asked) return; // the choice changed while this was counting
    state.count = r.count;
    const left = [r.noEmail && `${r.noEmail} without an email`, r.unsubscribed && `${r.unsubscribed} unsubscribed`].filter(Boolean);
    const days = Math.ceil(r.count / state.data.usage.campaignLimit);
    $('ae-count').textContent = `${r.count} ${r.count === 1 ? 'person' : 'people'} will get this.`
      + (left.length ? ` Left out: ${left.join(', ')}.` : '')
      + (days > 1 ? ` It will take about ${days} days, because of the daily limit.` : '');
    $('ae-send').disabled = !r.count;
    if (r.count) $('ae-send').textContent = `Send to ${r.count}`;
  } catch (e) { if (ask === state.asked) $('ae-count').textContent = e.message || String(e); }
}

function wire() {
  const on = (id, ev, fn) => { if ($(id)) $(id).addEventListener(ev, fn); };
  on('ae-connect', 'click', (e) => busy(e.target, 'Opening Google…', async () => { location.assign((await api('connect')).url); }));
  on('ae-disconnect', 'click', (e) => {
    if (!confirm('Disconnect your Gmail? A campaign that is still sending will stop.')) return;
    busy(e.target, 'Disconnecting…', async () => { await api('disconnect'); await reload(); say('auth-ok', 'Gmail disconnected.'); });
  });
  on('ae-save', 'click', (e) => busy(e.target, 'Saving…', async () => {
    await api('settings', { fromName: $('ae-name').value, postalAddress: $('ae-postal').value, signature: $('ae-sig').value });
    await reload();
    say('auth-ok', 'Saved.');
  }));
  on('ae-test', 'click', (e) => busy(e.target, 'Sending…', async () => {
    say('auth-ok', `Test sent to ${(await api('test', { templateId: template().id })).to}.`);
  }));
  on('ae-send', 'click', (e) => {
    const t = template();
    if (!state.count || !confirm(`Send "${t.name}" to ${state.count} ${state.count === 1 ? 'person' : 'people'} from ${state.data.settings.email}?`)) return;
    // Kept for a retry, so sending again after a lost connection is the same
    // campaign and not a second one.
    state.requestId = state.requestId || crypto.randomUUID();
    busy(e.target, 'Starting…', async () => {
      await api('start', { requestId: state.requestId, templateId: t.id, filter: currentFilter(), expected: state.count });
      await reload();
      say('auth-ok', 'Campaign started. You can close this page and it will keep going.');
    });
  });
  document.querySelectorAll('[data-stop]').forEach((b) => b.addEventListener('click', () =>
    busy(b, 'Stopping…', async () => { await api('stop', { id: b.dataset.stop }); await reload(); say('auth-ok', 'Campaign stopped.'); })));
  if ($('ae-tpl')) {
    paintPreview();
    $('ae-tpl').addEventListener('change', () => { state.requestId = null; paintPreview(); });
    $('ae-mode').addEventListener('change', recount);
    document.querySelectorAll('input[name="tag"], input[name="stage"]').forEach((i) => i.addEventListener('change', recount));
  }
}

async function reload() {
  state.data = await api('overview');
  state.requestId = null;
  state.asked += 1;
  $('ae-body').innerHTML = gmailCard(state.data) + settingsCard(state.data) + campaignCard(state.data) + historyCard(state.data);
  wire();
}

async function main() {
  if (!firebaseReady) return;
  const u = await onAuthReady();
  if (!u) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); return; }
  const info = await getRoleInfo(true);
  // Only agents have this page. Everyone else emails from the main CRM.
  if (!info.agentCrm) { location.replace(info.hasCrm ? '/crm.html' : '/index.html'); return; }
  state.cid = info.crmHome;

  const content = renderCrmShell({ active: 'agent-email', title: 'Email', user: u, role: info.role });
  content.innerHTML = '<div id="ae-msg" role="status"></div><div id="ae-body" style="max-width:760px;"><div class="crm-section-sub">Loading…</div></div>';

  const q = new URLSearchParams(location.search);
  if ([...q.keys()].length) history.replaceState(null, '', location.pathname);
  let note = null;
  try {
    if (q.get('finish')) note = ['auth-ok', `Connected ${(await api('finish', { finish: q.get('finish') })).email}.`];
    else if (q.get('gmail') === 'noscope') note = ['auth-error', 'Google did not get permission to send. Connect again and leave "Send email on your behalf" ticked.'];
    else if (q.get('gmail') || q.get('google')) note = ['auth-error', 'Gmail was not connected. Try again.'];
  } catch (e) { note = ['auth-error', e.message || String(e)]; }

  state.tags = [...new Set((await listContacts(state.cid)).flatMap((c) => c.tags || []))]
    .filter((t) => t !== 'Unsubscribed').sort((a, b) => a.localeCompare(b));
  try { await reload(); if (note) say(...note); }
  catch (e) { $('ae-body').innerHTML = ''; say('auth-error', e.message || String(e)); }
}

main();
