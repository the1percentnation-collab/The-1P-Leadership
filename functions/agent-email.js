// Email for agent CRMs: each agent sends from their own Gmail.
//
// Nothing here touches the platform's email account. A message leaves through
// the Gmail API with a token the agent granted, so it comes from their address
// and replies go to their inbox. The permission asked for is gmail.send: this
// code can send as them and cannot read their mail.
//
// Where things live, all of it closed to every browser by firestore.rules
// except the status mirror, which only the agent can read:
//   companies/{cid}/private/gmail        refresh + access token
//   companies/{cid}/private/gmailUsage   today's send count
//   companies/{cid}/integrations/gmail   connected?, address, name, signature
//   companies/{cid}/agentCampaigns/{id}  one campaign, and its queue/{contactId}
//   companies/{cid}/suppressed/{hash}    addresses that unsubscribed for good
//   agentEmailTemplates/{id}             the owner's approved campaign emails
//   oauthFinish/{id}                     a grant waiting for its agent, minutes
//
// Campaigns only use templates the owner approved. Each recipient is a queue
// row that is claimed before its email is sent, and a claimed row is never
// sent again. A crash can therefore miss one person, but not email them twice.

const crypto = require('crypto');
const { isAgentWorkspace, AGENT_KIND } = require('./agent-workspaces.js');

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
// A regular Gmail account is cut off for a day at about 500 messages. Stopping
// short leaves room for mail the agent sends outside the CRM, and the campaign
// share leaves room for one-to-one replies on the day of a campaign.
const DAILY_LIMIT = 400;
const DAILY_CAMPAIGN_LIMIT = 250;
const MAX_RECIPIENTS = 2000;
const CLAIM_STALE_MS = 10 * 60 * 1000;
const CAMPAIGN_MAX_AGE_MS = 14 * 24 * 3600 * 1000;
const OPEN_STATUSES = ['preparing', 'sending'];
const STAGES = ['new', 'contacted', 'qualified', 'negotiating', 'customer', 'lost'];
const MERGE_FIELDS = ['firstName', 'agentName'];

// ── Pure helpers ──────────────────────────────────────────────────────────

/** One plain address. Refuses anything that could add a second recipient. */
const ADDRESS_RE = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/;
function cleanAddress(v) {
  const s = String(v || '').trim().toLowerCase();
  return s.length <= 254 && ADDRESS_RE.test(s) ? s : null;
}

/** A header value on one line, so typed text cannot start a new header. */
function oneLine(v) {
  // eslint-disable-next-line no-control-regex
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

/** RFC 2047, split so each encoded word stays inside the 75-character limit. */
function encodeHeader(v) {
  const s = oneLine(v);
  if (/^[\x20-\x7e]*$/.test(s) && !s.includes('=?')) return s;
  const words = [];
  let cur = '';
  for (const ch of s) {
    if (Buffer.byteLength(cur + ch, 'utf8') > 45) { words.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

function encodeName(name) {
  const s = oneLine(name);
  const enc = encodeHeader(s);
  return enc === s ? `"${s.replace(/[\\"]/g, '\\$&')}"` : enc;
}

function base64Lines(text) {
  return (Buffer.from(String(text || ''), 'utf8').toString('base64').match(/.{1,76}/g) || []).join('\r\n');
}

/** A complete message, ready for the Gmail API's `raw` field once encoded. */
function buildMime({ from, to, subject, text, html, headers }) {
  const toAddr = cleanAddress(to);
  const fromAddr = cleanAddress(from && from.email);
  if (!toAddr || !fromAddr) throw new Error('That is not a valid email address.');
  const boundary = 'b_' + crypto.randomBytes(16).toString('hex');
  const head = [
    `From: ${from.name ? `${encodeName(from.name)} <${fromAddr}>` : fromAddr}`,
    `To: ${toAddr}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    ...Object.entries(headers || {}).map(([k, v]) => `${k}: ${oneLine(v)}`),
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ];
  const part = (type, body) => [
    `--${boundary}`, `Content-Type: ${type}; charset="UTF-8"`, 'Content-Transfer-Encoding: base64', '', base64Lines(body)
  ].join('\r\n');
  return `${head.join('\r\n')}\r\n\r\n${part('text/plain', text)}\r\n${part('text/html', html)}\r\n--${boundary}--\r\n`;
}

/** Escaped text with line breaks and working links. */
function toHtml(text) {
  const esc = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const linked = esc.replace(/https?:\/\/[^\s<]+/g, (m) => {
    const url = m.replace(/(?:&quot;|&gt;|[.,;:!?)])+$/, '');
    return `<a href="${url}">${url}</a>${m.slice(url.length)}`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;">${linked.replace(/\r?\n/g, '<br>')}</div>`;
}

function mergeTemplate(text, { firstName, agentName }) {
  const values = { firstName: oneLine(firstName) || 'there', agentName: oneLine(agentName) };
  // One pass, so a contact named "{{agentName}}" stays literal.
  return String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in values ? values[k] : m));
}

/** Merge fields a template uses that do not exist. */
function unknownFields(text) {
  return [...new Set([...String(text || '').matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]))]
    .filter((k) => !MERGE_FIELDS.includes(k));
}

/** A campaign email as one recipient gets it. */
function renderCampaign({ subject, body, firstName, settings, unsubscribe }) {
  const who = { firstName, agentName: settings.fromName };
  const text = [
    mergeTemplate(body, who),
    ...(settings.signature ? ['', settings.signature] : []),
    '', '--', settings.fromName, settings.postalAddress, '',
    `You are receiving this because you are a contact of ${settings.fromName}.`,
    `Unsubscribe: ${unsubscribe}`
  ].join('\n');
  return { subject: mergeTemplate(subject, who), text, html: toHtml(text) };
}

function firstNameOf(name) {
  const n = String(name || '').trim();
  // A contact imported with no name is named after its email or phone.
  return !n || n.includes('@') || /^[\d+(]/.test(n) ? '' : n.split(/\s+/)[0];
}

function dayKey(ms = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(ms));
}

/** What is left today, from the stored counter. */
function usageToday(u, day = dayKey()) {
  const cur = u && u.day === day ? u : {};
  const sent = Number(cur.sent) || 0;
  const campaign = Number(cur.campaign) || 0;
  return {
    sent, campaign, limit: DAILY_LIMIT, campaignLimit: DAILY_CAMPAIGN_LIMIT,
    left: Math.max(0, DAILY_LIMIT - sent),
    campaignLeft: Math.max(0, Math.min(DAILY_LIMIT - sent, DAILY_CAMPAIGN_LIMIT - campaign))
  };
}

/**
 * Who a campaign goes to. One entry per address, opt-outs left out. A filter
 * with nothing ticked means nobody, never everybody.
 */
function pickRecipients(rows, filter, isSuppressed) {
  const f = filter || {};
  const wanted = (c) => {
    if (f.mode === 'all') return true;
    if (f.mode === 'stages') return (f.stages || []).includes(c.stage || 'new');
    if (f.mode === 'tags') return (c.tags || []).some((t) => (f.tags || []).includes(t));
    return false;
  };
  const out = { recipients: [], noEmail: 0, unsubscribed: 0 };
  const seen = new Set();
  for (const c of rows) {
    if (!wanted(c)) continue;
    const email = cleanAddress(c.email);
    if (!email) { out.noEmail += 1; continue; }
    if (isSuppressed(c, email)) { out.unsubscribed += 1; continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    out.recipients.push({ id: c.id, email });
  }
  return out;
}

const suppressionKey = (email) => crypto.createHash('sha256').update(String(email || '').trim().toLowerCase()).digest('hex');

// ── The service ───────────────────────────────────────────────────────────

function createAgentEmail({
  admin, HttpsError, googleConfig, isEmailSuppressed, ensureUnsubToken, lastContactedFields, appBaseUrl
}) {
  const FV = () => admin.firestore.FieldValue;
  const emulated = () => process.env.FUNCTIONS_EMULATOR === 'true';
  // Only inside the emulator can Google be a local stand-in, so no stray
  // setting can ever send a live token anywhere else.
  const google = (host, path) => {
    const base = emulated() ? (process.env.GOOGLE_API_TEST_BASE || '').trim() : '';
    return (base || `https://${host}`) + path;
  };
  const co = (db, cid) => db.collection('companies').doc(cid);
  const tokenRef = (db, cid) => co(db, cid).collection('private').doc('gmail');
  const usageRef = (db, cid) => co(db, cid).collection('private').doc('gmailUsage');
  const statusRef = (db, cid) => co(db, cid).collection('integrations').doc('gmail');
  const campaignsCol = (db, cid) => co(db, cid).collection('agentCampaigns');
  const suppressedRef = (db, cid, email) => co(db, cid).collection('suppressed').doc(suppressionKey(email));
  const templatesCol = (db) => db.collection('agentEmailTemplates');
  const fail = (code, msg) => { throw new HttpsError(code, msg); };

  // ── Connecting ──────────────────────────────────────────────────────────

  async function connectStart(db, cid, uid) {
    const cfg = googleConfig();
    if (!cfg.ok) fail('failed-precondition', 'Gmail sending is not set up on this site yet. Ask the owner to finish the Google setup.');
    const state = crypto.randomBytes(24).toString('base64url');
    await db.collection('oauthStates').doc(state).set({
      purpose: 'agent-gmail', companyId: cid, uid, returnTo: '/agent-email.html', createdAt: FV().serverTimestamp()
    });
    return {
      url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code',
        scope: `openid email ${GMAIL_SCOPE}`, access_type: 'offline', prompt: 'consent select_account', state
      })
    };
  }

  async function revoke(token) {
    if (!token) return;
    try {
      await fetch(google('oauth2.googleapis.com', '/revoke'), {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString()
      });
    } catch (e) { /* the agent can also remove it in their Google account */ }
  }

  /**
   * Google sent the browser back with a code. The grant is only parked here:
   * whoever holds this browser may not be the agent who started, and a link
   * passed to someone else must not hand that person's Gmail to the sender.
   * connectFinish attaches it, for the signed-in agent who asked.
   */
  async function connectCallback(db, st, code, back) {
    const cfg = googleConfig();
    const res = await fetch(google('oauth2.googleapis.com', '/token'), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: 'authorization_code'
      }).toString()
    });
    const tok = await res.json().catch(() => ({}));
    if (!res.ok || !tok.access_token || !tok.refresh_token) return back(st.returnTo, { gmail: 'error' });
    // Google lets people untick a permission and still continue.
    if (!String(tok.scope || '').split(/\s+/).includes(GMAIL_SCOPE)) {
      await revoke(tok.refresh_token);
      return back(st.returnTo, { gmail: 'noscope' });
    }
    const me = await fetch(google('openidconnect.googleapis.com', '/v1/userinfo'), { headers: { Authorization: `Bearer ${tok.access_token}` } })
      .then((r) => r.json()).catch(() => ({}));
    const email = cleanAddress(me && me.email);
    if (!email) { await revoke(tok.refresh_token); return back(st.returnTo, { gmail: 'error' }); }
    const id = crypto.randomBytes(24).toString('base64url');
    await db.collection('oauthFinish').doc(id).set({
      uid: st.uid, companyId: st.companyId, email,
      refreshToken: tok.refresh_token, accessToken: tok.access_token,
      accessTokenExpiry: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
      createdAtMs: Date.now()
    });
    return back(st.returnTo, { finish: id });
  }

  async function connectFinish(db, cid, uid, finishId, displayName) {
    if (!/^[\w-]{20,64}$/.test(String(finishId || ''))) fail('invalid-argument', 'That connection link is not valid. Connect Gmail again.');
    const ref = db.collection('oauthFinish').doc(finishId);
    // Read and deleted together, so it works once, and only for the agent who
    // started. Anyone else's attempt leaves it alone and gets nothing.
    const g = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const d = s.exists ? s.data() : null;
      if (!d || d.uid !== uid || d.companyId !== cid) return null;
      tx.delete(ref);
      return d;
    });
    if (!g) fail('failed-precondition', 'That connection link was already used or belongs to another login. Connect Gmail again.');
    if (Date.now() - g.createdAtMs > 10 * 60 * 1000) { await revoke(g.refreshToken); fail('failed-precondition', 'That took too long. Connect Gmail again.'); }
    const cur = (await statusRef(db, cid).get()).data() || {};
    await tokenRef(db, cid).set({ refreshToken: g.refreshToken, accessToken: g.accessToken, accessTokenExpiry: g.accessTokenExpiry, email: g.email, connectedAt: FV().serverTimestamp() });
    await statusRef(db, cid).set({
      connected: true, email: g.email, error: null, updatedAt: FV().serverTimestamp(),
      ...(cur.fromName ? {} : { fromName: oneLine(displayName).slice(0, 80) || g.email })
    }, { merge: true });
    return { ok: true, email: g.email };
  }

  /** Forget the Gmail grant, here and at Google. */
  async function disconnect(db, cid) {
    const snap = await tokenRef(db, cid).get();
    if (snap.exists) {
      await tokenRef(db, cid).delete();
      await revoke(snap.data().refreshToken);
    }
    await statusRef(db, cid).set({ connected: false, email: null, error: null, updatedAt: FV().serverTimestamp() }, { merge: true });
    // Otherwise a half-sent campaign would start again by itself on the day
    // they reconnect.
    const open = await campaignsCol(db, cid).where('status', 'in', OPEN_STATUSES).get();
    for (const d of open.docs) await close(d.ref, 'stopped', 'Gmail was disconnected.');
    return { ok: true };
  }

  async function accessToken(db, cid, { fresh = false } = {}) {
    const snap = await tokenRef(db, cid).get();
    const d = snap.exists ? snap.data() : null;
    if (!d || !d.refreshToken) return null;
    if (!fresh && d.accessToken && d.accessTokenExpiry - Date.now() > 60 * 1000) return d.accessToken;
    const cfg = googleConfig();
    const res = await fetch(google('oauth2.googleapis.com', '/token'), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: d.refreshToken, grant_type: 'refresh_token' }).toString()
    }).catch(() => ({ ok: false, json: async () => ({}) }));
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.access_token) {
      await tokenRef(db, cid).set({ accessToken: json.access_token, accessTokenExpiry: Date.now() + (Number(json.expires_in) || 3600) * 1000 }, { merge: true });
      return json.access_token;
    }
    if (json.error === 'invalid_grant') {
      await tokenRef(db, cid).delete();
      await statusRef(db, cid).set({ connected: false, error: 'Google ended the connection. Connect Gmail again.', updatedAt: FV().serverTimestamp() }, { merge: true });
      return null;
    }
    throw Object.assign(new Error('Google did not answer. Try again in a few minutes.'), { kind: 'later' });
  }

  // ── Sending one message ─────────────────────────────────────────────────

  /**
   * Send through the agent's Gmail. A failure carries `kind`:
   *   'disconnected' or 'later'  nothing was sent, and trying again is safe
   *   'rejected'                 Gmail refused this message
   *   'unknown'                  no answer, so it may have gone out
   */
  async function gmailSend(db, cid, msg) {
    const boom = (kind, text) => Object.assign(new Error(text), { kind });
    const status = (await statusRef(db, cid).get()).data() || {};
    let raw;
    try {
      raw = Buffer.from(buildMime({ ...msg, from: { email: status.email, name: status.fromName } }), 'utf8').toString('base64url');
    } catch (e) { throw boom(status.email ? 'rejected' : 'disconnected', status.email ? e.message : 'Connect your Gmail first.'); }
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(db, cid, { fresh: attempt > 0 });
      if (!token) throw boom('disconnected', 'Your Gmail is not connected. Connect it on the Email page.');
      let res;
      try {
        res = await fetch(google('gmail.googleapis.com', '/gmail/v1/users/me/messages/send'), {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw, ...(msg.threadId ? { threadId: msg.threadId } : {}) }),
          signal: AbortSignal.timeout(20000)
        });
      } catch (e) { throw boom('unknown', 'Gmail did not confirm the send. Check your Sent folder before trying again.'); }
      const json = await res.json().catch(() => ({}));
      if (res.ok) return { id: json.id || null, threadId: json.threadId || null, from: status.email, fromName: status.fromName };
      if (res.status === 401 && attempt === 0) continue;
      const err = json.error || {};
      const reason = (err.errors && err.errors[0] && err.errors[0].reason) || err.status || '';
      if (res.status === 429 || (res.status === 403 && /limit|quota/i.test(reason))) throw boom('later', 'Gmail has paused sending on your account for now. Try again later.');
      if (res.status === 401) throw boom('disconnected', 'Your Gmail connection has expired. Connect it again.');
      // Not switched on in the Google project, or the permission is missing.
      // That is about the setup, so it must not burn through a campaign.
      if (res.status === 403) throw boom('later', 'Google refused the send. The site owner may need to turn on the Gmail API.');
      if (res.status >= 500) throw boom('unknown', 'Gmail had a problem and did not confirm the send. Check your Sent folder before trying again.');
      throw boom('rejected', 'Gmail rejected the message: ' + oneLine(err.message || res.status).slice(0, 200));
    }
  }

  async function suppressed(db, cid, contact) {
    return isEmailSuppressed(contact) || (await suppressedRef(db, cid, contact.email).get()).exists;
  }

  /** Count one send against today. False when the day is used up. */
  async function reserve(db, cid) {
    return db.runTransaction(async (tx) => {
      const u = usageToday((await tx.get(usageRef(db, cid))).data());
      if (u.left < 1) return false;
      tx.set(usageRef(db, cid), { day: dayKey(), sent: u.sent + 1, campaign: u.campaign });
      return true;
    });
  }

  async function recordSent(db, cid, contactRef, { sent, to, subject, text, html, threadKey, uid, actorName, campaignId = null }) {
    const emailRef = contactRef.collection('emails').doc();
    const key = threadKey || emailRef.id;
    const snippet = text.slice(0, 200);
    const now = FV().serverTimestamp();
    const batch = db.batch();
    batch.set(emailRef, {
      direction: 'out', threadKey: key, subject, bodyText: text, bodyHtml: html, snippet,
      fromEmail: sent.from, fromName: sent.fromName || null, toEmail: to, replyTo: sent.from,
      messageId: sent.id, gmailThreadId: sent.threadId, inReplyTo: null, status: 'sent', read: true, via: 'gmail', campaignId,
      sentByUid: uid, sentByName: actorName, createdAt: now
    });
    batch.set(contactRef.collection('activities').doc(), {
      type: 'email_sent', description: subject.slice(0, 80), actorUid: uid, actorName, createdAt: now,
      meta: { subject, bodyPreview: snippet, messageId: sent.id, emailId: emailRef.id, threadKey: key, campaignId }
    });
    batch.update(contactRef, { lastActivityAt: now, lastEmailAt: now, ...lastContactedFields('email', 'out'), updatedAt: now });
    await batch.commit();
    return { emailId: emailRef.id, threadKey: key };
  }

  /** A one-to-one email from a contact card. The caller has checked access. */
  async function sendToContact(db, { companyId: cid, contactId, uid, subject, bodyText, threadKey }) {
    if (!bodyText.trim()) fail('invalid-argument', 'Body is required.');
    if (subject.length > 300 || bodyText.length > 50000) fail('invalid-argument', 'That email is too long to send.');
    const contactRef = co(db, cid).collection('contacts').doc(contactId);
    const snap = await contactRef.get();
    if (!snap.exists) fail('not-found', 'Contact not found.');
    const contact = snap.data();
    const to = cleanAddress(contact.email);
    if (!to) fail('failed-precondition', 'This contact has no valid email address.');
    if (await suppressed(db, cid, contact)) fail('failed-precondition', 'This contact has unsubscribed from email and cannot be emailed.');
    const status = (await statusRef(db, cid).get()).data() || {};
    if (!status.connected) fail('failed-precondition', 'Connect your Gmail on the Email page first.');
    let threadId = null;
    if (threadKey) {
      const prev = await contactRef.collection('emails').where('threadKey', '==', threadKey).limit(20).get();
      threadId = prev.docs.map((d) => d.data().gmailThreadId).find(Boolean) || null;
    }
    if (!(await reserve(db, cid))) fail('resource-exhausted', `You have reached today's limit of ${DAILY_LIMIT} emails. It resets at midnight Central.`);
    const text = status.signature ? `${bodyText}\n\n--\n${status.signature}` : bodyText;
    const html = toHtml(text);
    let sent;
    try { sent = await gmailSend(db, cid, { to, subject, text, html, threadId }); }
    catch (e) { fail(e.kind === 'unknown' ? 'internal' : 'failed-precondition', e.kind ? e.message : 'The email could not be sent. Try again.'); }
    // It has left. A failure to log it must not read as a failure to send.
    let logged = {};
    try { logged = await recordSent(db, cid, contactRef, { sent, to, subject, text, html, threadKey, uid, actorName: status.fromName || 'You' }); }
    catch (e) { console.warn('[agentEmail] sent but not logged:', e && e.message); }
    return { ok: true, messageId: sent.id, ...logged };
  }

  // ── Settings and overview ───────────────────────────────────────────────

  async function saveSettings(db, cid, d) {
    const fromName = oneLine(d.fromName).slice(0, 80);
    const postalAddress = oneLine(d.postalAddress).slice(0, 200);
    const signature = String(d.signature || '').replace(/\r/g, '').trim().slice(0, 1000);
    if (!fromName) fail('invalid-argument', 'Enter the name your emails should come from.');
    await statusRef(db, cid).set({ fromName, postalAddress, signature, updatedAt: FV().serverTimestamp() }, { merge: true });
    return { ok: true };
  }

  const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : null);

  async function overview(db, cid) {
    const [status, usage, templates, campaigns] = await Promise.all([
      statusRef(db, cid).get(), usageRef(db, cid).get(),
      templatesCol(db).where('active', '==', true).get(),
      campaignsCol(db, cid).orderBy('createdAt', 'desc').limit(20).get()
    ]);
    const s = status.data() || {};
    return {
      available: googleConfig().ok,
      settings: { connected: !!s.connected, email: s.email || null, error: s.error || null, fromName: s.fromName || '', postalAddress: s.postalAddress || '', signature: s.signature || '' },
      usage: usageToday(usage.data()),
      templates: templates.docs.map((d) => ({ id: d.id, name: d.data().name, subject: d.data().subject, body: d.data().body }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      campaigns: campaigns.docs.map((d) => {
        const c = d.data();
        return { id: d.id, name: c.templateName, status: c.status, note: c.note || null, total: c.total || 0, counts: c.counts || {}, createdAt: ms(c.createdAt) };
      })
    };
  }

  // ── Campaigns ───────────────────────────────────────────────────────────

  function cleanFilter(f) {
    const strings = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').slice(0, 100);
    const mode = f && f.mode;
    if (mode === 'all') return { mode };
    if (mode === 'stages') return { mode, stages: strings(f.stages).filter((s) => STAGES.includes(s)) };
    if (mode === 'tags') return { mode, tags: strings(f.tags) };
    return fail('invalid-argument', 'Choose who the campaign goes to.');
  }

  async function audience(db, cid, filter) {
    const [contacts, blocked] = await Promise.all([
      co(db, cid).collection('contacts').select('name', 'email', 'stage', 'tags', 'emailOptOut').get(),
      co(db, cid).collection('suppressed').select().get()
    ]);
    const gone = new Set(blocked.docs.map((d) => d.id));
    return pickRecipients(contacts.docs.map((d) => ({ id: d.id, ...d.data() })), cleanFilter(filter),
      (c, email) => isEmailSuppressed(c) || gone.has(suppressionKey(email)));
  }

  async function activeTemplate(db, id) {
    const snap = await templatesCol(db).doc(String(id || '-').replace(/\//g, '_')).get();
    if (!snap.exists || snap.data().active !== true) fail('failed-precondition', 'That email is no longer available. Pick another one.');
    return { id: snap.id, ...snap.data() };
  }

  /** What has to be true before any campaign email leaves. */
  async function readySettings(db, cid) {
    const s = (await statusRef(db, cid).get()).data() || {};
    if (!s.connected) fail('failed-precondition', 'Connect your Gmail first.');
    if (!s.fromName || !s.postalAddress) fail('failed-precondition', 'Add your name and mailing address first. US law requires a mailing address on marketing email.');
    return s;
  }

  async function sendTest(db, cid, d) {
    const [settings, tpl] = [await readySettings(db, cid), await activeTemplate(db, d.templateId)];
    if (!(await reserve(db, cid))) fail('resource-exhausted', "You have reached today's email limit.");
    const m = renderCampaign({ ...tpl, firstName: firstNameOf(settings.fromName), settings, unsubscribe: '(each person gets their own link here)' });
    try { await gmailSend(db, cid, { to: settings.email, subject: '[TEST] ' + m.subject, text: m.text, html: m.html }); }
    catch (e) { fail('failed-precondition', e.kind ? e.message : 'The test could not be sent. Try again.'); }
    return { ok: true, to: settings.email };
  }

  async function startCampaign(db, cid, uid, d) {
    const id = String(d.requestId || '');
    if (!/^[A-Za-z0-9-]{16,64}$/.test(id)) fail('invalid-argument', 'Reload the page and try again.');
    await readySettings(db, cid);
    const tpl = await activeTemplate(db, d.templateId);
    const filter = cleanFilter(d.filter);
    const { recipients } = await audience(db, cid, filter);
    if (!recipients.length) fail('failed-precondition', 'Nobody in that group can be emailed.');
    if (recipients.length > MAX_RECIPIENTS) fail('failed-precondition', `A campaign can go to ${MAX_RECIPIENTS} people at most. Pick a smaller group.`);
    // The agent agreed to a number. If the list has moved since, ask again.
    if (Number(d.expected) !== recipients.length) fail('aborted', `This group now has ${recipients.length} people. Check the number and send again.`);

    const ref = campaignsCol(db, cid).doc(id);
    // The id comes from the page, so a double click or a retry is the same
    // campaign and not a second one.
    const created = await db.runTransaction(async (tx) => {
      const [mine, open] = [await tx.get(ref), await tx.get(campaignsCol(db, cid).where('status', 'in', OPEN_STATUSES))];
      if (mine.exists) return false;
      if (!open.empty) fail('failed-precondition', 'A campaign is still sending. Wait for it to finish, or stop it first.');
      tx.create(ref, {
        status: 'preparing', templateId: tpl.id, templateName: tpl.name, subject: tpl.subject, body: tpl.body,
        filter, total: recipients.length, counts: {}, note: null, startedBy: uid, createdAt: FV().serverTimestamp()
      });
      return true;
    });
    if (!created) return { ok: true, id, already: true };
    try {
      for (let i = 0; i < recipients.length; i += 400) {
        const batch = db.batch();
        recipients.slice(i, i + 400).forEach((r) => batch.set(ref.collection('queue').doc(r.id), { email: r.email, status: 'waiting' }));
        await batch.commit();
      }
      // Stopped while the list was being written? Then it stays stopped.
      await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).data().status === 'preparing') tx.update(ref, { status: 'sending' });
      });
    } catch (e) {
      await close(ref, 'stopped', 'The list could not be prepared. Nothing was sent.');
      fail('internal', 'The campaign could not be prepared. Nothing was sent. Try again.');
    }
    await processCampaign(db, cid, ref, { untilMs: Date.now() + 20000 });
    return { ok: true, id };
  }

  async function tally(ref) {
    const names = ['waiting', 'sending', 'sent', 'failed', 'skipped', 'unknown'];
    const n = await Promise.all(names.map((s) => ref.collection('queue').where('status', '==', s).count().get()));
    return Object.fromEntries(names.map((s, i) => [s, n[i].data().count]));
  }

  /** End a campaign, unless it has already ended. */
  async function close(ref, status, note = null) {
    const counts = await tally(ref);
    return ref.firestore.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists || !OPEN_STATUSES.includes(s.data().status)) return false;
      tx.update(ref, { status, note, counts, finishedAt: FV().serverTimestamp() });
      return true;
    });
  }

  async function stopCampaign(db, cid, id) {
    const ref = campaignsCol(db, cid).doc(String(id || '-').replace(/\//g, '_'));
    if (!(await ref.get()).exists) fail('not-found', 'Campaign not found.');
    await close(ref, 'stopped', 'You stopped it.');
    return { ok: true };
  }

  /**
   * Take one row, if the campaign is still running and today has room. The
   * checks and the claim are one transaction, so the page and the clock
   * working at the same moment can neither send a row twice nor pass the limit.
   */
  async function claim(db, cid, ref, rowRef) {
    return db.runTransaction(async (tx) => {
      const [c, row, usage, ws] = await Promise.all([tx.get(ref), tx.get(rowRef), tx.get(usageRef(db, cid)), tx.get(co(db, cid))]);
      if (!c.exists || c.data().status !== 'sending') return 'ended';
      // The owner turned this CRM off while it was sending.
      if (!ws.exists || ws.data().status !== 'active') return 'ended';
      if (!row.exists || row.data().status !== 'waiting') return 'taken';
      const u = usageToday(usage.data());
      if (u.campaignLeft < 1) return 'full';
      tx.update(rowRef, { status: 'sending', claimedAtMs: Date.now() });
      tx.set(usageRef(db, cid), { day: dayKey(), sent: u.sent + 1, campaign: u.campaign + 1 });
      return 'ok';
    });
  }

  async function processCampaign(db, cid, ref, { untilMs }) {
    const c = (await ref.get()).data();
    if (!c || c.status !== 'sending') return;
    if (c.resumeAtMs && c.resumeAtMs > Date.now()) return;
    if (Date.now() - (ms(c.createdAt) || Date.now()) > CAMPAIGN_MAX_AGE_MS) { await close(ref, 'stopped', 'It had not finished after 14 days.'); return; }
    // The owner withdrew this email, so nobody else gets it.
    const tpl = await templatesCol(db).doc(c.templateId).get();
    if (!tpl.exists || tpl.data().active !== true) { await close(ref, 'stopped', 'This email was withdrawn.'); return; }
    const settings = (await statusRef(db, cid).get()).data() || {};
    if (!settings.connected || !settings.postalAddress) {
      await ref.update({ note: settings.connected ? 'Add your mailing address to continue.' : 'Waiting for you to connect Gmail again.' });
      return;
    }

    let note = null;
    let resumeAtMs = null;
    let halted = false;
    while (!halted && Date.now() < untilMs) {
      const rows = await ref.collection('queue').where('status', '==', 'waiting').limit(25).get();
      if (rows.empty) break;
      for (const row of rows.docs) {
        if (Date.now() >= untilMs) { halted = true; break; }
        const contactRef = co(db, cid).collection('contacts').doc(row.id);
        const snap = await contactRef.get();
        const contact = snap.exists ? snap.data() : null;
        const to = contact && cleanAddress(contact.email);
        // Checked again now: they may have unsubscribed since the start.
        const skip = !to ? 'no email' : (await suppressed(db, cid, contact) ? 'unsubscribed' : null);
        if (skip) { await row.ref.update({ status: 'skipped', reason: skip }); continue; }

        const unsubToken = await ensureUnsubToken(contactRef, contact.unsubToken);
        const got = await claim(db, cid, ref, row.ref);
        if (got === 'taken') continue;
        if (got !== 'ok') {
          if (got === 'full') note = "Today's limit is reached. The rest go out tomorrow.";
          halted = true;
          break;
        }
        const q = new URLSearchParams({ c: cid, id: row.id, t: unsubToken });
        const m = renderCampaign({ subject: c.subject, body: c.body, firstName: firstNameOf(contact.name), settings, unsubscribe: `${appBaseUrl}/unsubscribe.html?${q}` });
        try {
          const sent = await gmailSend(db, cid, {
            to, ...m,
            headers: { 'List-Unsubscribe': `<${appBaseUrl}/api/unsubscribe?${q}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
          });
          await row.ref.update({ status: 'sent' });
          await recordSent(db, cid, contactRef, { sent, to, ...m, uid: c.startedBy, actorName: settings.fromName, campaignId: ref.id })
            .catch((e) => console.warn('[agentEmail] sent but not logged:', e && e.message));
        } catch (e) {
          if (e.kind === 'later' || e.kind === 'disconnected') {
            // Nothing left, so this person goes back in the queue.
            await row.ref.update({ status: 'waiting' });
            note = e.message;
            if (e.kind === 'later') resumeAtMs = Date.now() + 60 * 60 * 1000;
            halted = true;
            break;
          }
          await row.ref.update({ status: e.kind === 'rejected' ? 'failed' : 'unknown', reason: String((e && e.message) || e).slice(0, 200) });
          if (e.kind !== 'rejected') {
            // Gmail is not answering. Wait, or every person left would be
            // written off as "not confirmed" one after another.
            note = 'Gmail stopped answering. The rest will be tried again shortly.';
            resumeAtMs = Date.now() + 15 * 60 * 1000;
            halted = true;
            break;
          }
        }
        // Gmail allows about two sends a second per account.
        if (!emulated()) await new Promise((r) => setTimeout(r, 700));
      }
    }

    // A claim nobody finished: the run that held it was cut off mid-send.
    const held = await ref.collection('queue').where('status', '==', 'sending').get();
    for (const d of held.docs) {
      if (Date.now() - (d.data().claimedAtMs || 0) > CLAIM_STALE_MS) await d.ref.update({ status: 'unknown', reason: 'The send was cut off.' });
    }
    const counts = await tally(ref);
    if (!counts.waiting && !counts.sending) await close(ref, 'done');
    else {
      await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).data().status === 'sending') tx.update(ref, { counts, note, resumeAtMs });
      });
    }
  }

  /** The clock's step: move every running campaign forward. */
  async function runDue(db, { budgetMs = 60000 } = {}) {
    const all = await db.collection('companies').where('kind', '==', AGENT_KIND).get();
    const untilMs = Date.now() + budgetMs;
    const errors = [];
    let ran = 0;
    await Promise.all(all.docs.filter((d) => d.data().status === 'active').map(async (d) => {
      try {
        const open = await campaignsCol(db, d.id).where('status', '==', 'sending').get();
        for (const c of open.docs) { ran += 1; await processCampaign(db, d.id, c.ref, { untilMs }); }
      } catch (e) { errors.push((e && e.message) || String(e)); }
    }));
    return errors.length ? { ran, error: errors.join('; ') } : { ran };
  }

  // ── Entry points ────────────────────────────────────────────────────────

  /** Everything the agent's Email page does. The caller has checked access. */
  async function handle(db, { cid, uid, company, displayName, data }) {
    if (!isAgentWorkspace(company)) fail('failed-precondition', 'This is only for agent CRMs.');
    switch (data.action) {
      case 'overview': return overview(db, cid);
      case 'connect': return connectStart(db, cid, uid);
      case 'finish': return connectFinish(db, cid, uid, data.finish, displayName);
      case 'disconnect': return disconnect(db, cid);
      case 'settings': return saveSettings(db, cid, data);
      case 'audience': {
        const a = await audience(db, cid, data.filter);
        return { count: a.recipients.length, noEmail: a.noEmail, unsubscribed: a.unsubscribed };
      }
      case 'test': return sendTest(db, cid, data);
      case 'start': return startCampaign(db, cid, uid, data);
      case 'stop': return stopCampaign(db, cid, data.id);
      default: return fail('invalid-argument', 'Unknown action.');
    }
  }

  /** The owner's approved emails. Says nothing about who uses them. */
  async function templates(db, uid, d) {
    if (d.action === 'list') {
      const snap = await templatesCol(db).get();
      return { templates: snap.docs.map((x) => ({ id: x.id, name: x.data().name, subject: x.data().subject, body: x.data().body, active: x.data().active === true })).sort((a, b) => a.name.localeCompare(b.name)) };
    }
    const id = d.id ? String(d.id) : null;
    if (id && !/^[\w-]{1,64}$/.test(id)) fail('invalid-argument', 'That email was not found.');
    const ref = id ? templatesCol(db).doc(id) : templatesCol(db).doc();
    if (id && !(await ref.get()).exists) fail('not-found', 'That email was not found.');
    if (d.action === 'active' && id) {
      await ref.update({ active: d.active === true, updatedBy: uid, updatedAt: FV().serverTimestamp() });
      return { ok: true };
    }
    if (d.action !== 'save') fail('invalid-argument', 'Unknown action.');
    const name = oneLine(d.name).slice(0, 80);
    const subject = oneLine(d.subject).slice(0, 200);
    const body = String(d.body || '').replace(/\r/g, '').trim();
    if (!name || !subject || !body) fail('invalid-argument', 'Add a name, a subject and the email text.');
    if (body.length > 20000) fail('invalid-argument', 'That email is too long.');
    const bad = unknownFields(`${subject} ${body}`);
    if (bad.length) fail('invalid-argument', `Unknown field {{${bad[0]}}}. You can use {{firstName}} and {{agentName}}.`);
    await ref.set({ name, subject, body, updatedBy: uid, updatedAt: FV().serverTimestamp(), ...(id ? {} : { active: true }) }, { merge: true });
    return { ok: true, id: ref.id };
  }

  /**
   * Someone used an unsubscribe link. Kept apart from the contact, so deleting
   * and re-importing them, or editing the card, cannot undo it.
   */
  async function noteUnsubscribe(db, cid, email) {
    if (!email || !isAgentWorkspace((await co(db, cid).get()).data())) return;
    await suppressedRef(db, cid, email).set({ at: FV().serverTimestamp() });
  }

  return { handle, templates, connectCallback, sendToContact, disconnect, noteUnsubscribe, runDue };
}

module.exports = {
  GMAIL_SCOPE, DAILY_LIMIT, DAILY_CAMPAIGN_LIMIT,
  cleanAddress, encodeHeader, buildMime, toHtml, mergeTemplate, unknownFields, renderCampaign,
  firstNameOf, usageToday, dayKey, pickRecipients,
  createAgentEmail
};
