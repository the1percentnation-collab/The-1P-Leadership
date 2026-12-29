// Agent email, end to end on the real emulators, with Google as a local
// stand-in: connecting Gmail, one-to-one email, campaigns, limits, opt-outs.
//
// Run: `npm run e2e:agent-email` in tests/.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, updateDoc } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const adminSdk = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
// The academy company is whichever one the owner's account belongs to, and
// the owner is named in the functions source. Read from there, not repeated.
const OWNER_ADDRESS = /const OWNER_EMAIL = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'functions', 'index.js'), 'utf8'))[1];

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')]); console.log('❌', name, ':', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, { tries = 80, gap = 250 } = {}) {
  for (let i = 0; i < tries; i++) {
    // A read that comes back momentarily empty makes a check throw on a
    // missing row. That is "not yet", not a failure: ask again.
    try { if (await check()) return true; } catch (e) { /* not yet */ }
    await sleep(gap);
  }
  return false;
}

// ── Google, as far as the functions can tell ─────────────────────────────
// `mode` decides how Gmail answers the next sends.
const g = { sent: [], platform: [], revoked: [], mode: 'ok', email: 'ann.sends@gmail.test', scope: 'openid email https://www.googleapis.com/auth/gmail.send', refresh: 'ok' };
const decode = (raw) => {
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  const cut = mime.indexOf('\r\n\r\n');
  const text = Buffer.from(mime.split('base64\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString('utf8');
  const head = mime.slice(0, cut);
  return { head, text, to: /^To: (.*)$/m.exec(head)[1].trim() };
};
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const out = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.url === '/google/token') {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'refresh_token') return g.refresh === 'ok' ? out(200, { access_token: 'at-2', expires_in: 3600 }) : out(400, { error: 'invalid_grant' });
      return out(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, scope: g.scope });
    }
    if (req.url === '/google/v1/userinfo') return out(200, { email: g.email });
    if (req.url === '/google/revoke') { g.revoked.push(new URLSearchParams(body).get('token')); return out(200, {}); }
    if (req.url === '/google/gmail/v1/users/me/messages/send') {
      const msg = { ...decode(JSON.parse(body).raw), threadId: JSON.parse(body).threadId, token: req.headers.authorization };
      if (g.mode === 'expired' && msg.token === 'Bearer at-1') return out(401, { error: { message: 'expired' } });
      if (g.mode === 'limit') return out(429, { error: { message: 'slow down' } });
      if (g.mode === 'drop') { g.sent.push(msg); return req.socket.destroy(); }
      if (g.mode === 'reject') return out(400, { error: { message: 'Recipient address rejected' } });
      g.sent.push(msg);
      return out(200, { id: `gm_${g.sent.length}`, threadId: msg.threadId || `th_${g.sent.length}` });
    }
    if (req.url.startsWith('/v2/email_messages')) g.platform.push(body);
    return out(200, { data: { id: 'x' } });
  });
});
await new Promise((r) => fake.listen(8766, '127.0.0.1', r));

for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`${FN}/submitLeadForm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}' });
    if (r.status === 400) break; // up: rejects an unknown form
  } catch (e) { /* not yet */ }
  await sleep(1000);
}

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const admin = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
const write = (p, d) => admin((db) => setDoc(doc(db, p), d, { merge: true }));
const patch = (p, d) => admin((db) => updateDoc(doc(db, p), d));
const read = (p) => admin(async (db) => { const s = await getDoc(doc(db, p)); return s.exists() ? s.data() : null; });
const list = (p) => admin(async (db) => (await getDocs(collection(db, p))).docs.map((d) => ({ id: d.id, ...d.data() })));
async function call(name, data, token) {
  const r = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data })
  });
  return r.json();
}
async function account(email, claims) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  const j = await r.json();
  if (claims) {
    await fetch(`${AUTH}/accounts:update?key=fake`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ localId: j.localId, customAttributes: JSON.stringify(claims) })
    });
  }
  const s = await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  return { token: (await s.json()).idToken, uid: j.localId };
}
const tick = async (dry) => (await fetch(`${FN}/runAutomationTick${dry ? '?dryRun=1' : ''}`, { method: 'POST', headers: { 'X-Tick-Secret': 'e2e-tick-secret' } })).json();


const errOf = (j) => (j.error ? `${j.error.status}: ${j.error.message}` : 'no error: ' + JSON.stringify(j.result));
const refused = (j, status) => assert(j.error && (!status || j.error.status === status), errOf(j));


const owner = await account(OWNER_ADDRESS, { role: 'owner' });
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: null });
const people = {};
for (const n of ['ann', 'bob', 'max']) {
  people[n] = await account(`${n}@agents.test`);
  await write(`users/${people[n].uid}`, { email: `${n}@agents.test`, role: 'user', companyId: null, displayName: `${n} Agent` });
}
const { ann, bob, max } = people;
for (const n of ['ann', 'bob']) await call('setAgentCrm', { on: true, email: `${n}@agents.test` }, owner.token);
const cidOf = (p) => `agent-${p.uid}`;
const WS = `companies/${cidOf(ann)}`;
const ae = (p, action, data = {}, cid = cidOf(p)) => call('agentEmail', { companyId: cid, action, ...data }, p.token);
const okd = (j) => { assert(j.result, errOf(j)); return j.result; };
// The site's own mail (welcomes) uses the platform account. An agent's never may.
const leaked = () => g.platform.filter((b) => /list\.test|ann\.sends|Line one|this is Ann/.test(b));
const rid = () => 'req-' + Math.random().toString(36).slice(2).padEnd(20, '0');
const campaign = (id) => read(`${WS}/agentCampaigns/${id}`);
const queue = (id) => list(`${WS}/agentCampaigns/${id}/queue`);
async function consent(p) {
  const { url } = okd(await ae(p, 'connect'));
  const r = await fetch(`${FN}/googleOAuthCallback?code=abc&state=${new URL(url).searchParams.get('state')}`, { redirect: 'manual' });
  return { url, back: new URL(r.headers.get('location')) };
}

await t('only the agent can use their email page', async () => {
  for (const p of [owner, bob, max]) {
    for (const a of ['overview', 'connect', 'start', 'disconnect']) refused(await ae(p, a, {}, cidOf(ann)), 'PERMISSION_DENIED');
  }
  refused(await call('agentEmail', { companyId: cidOf(ann), action: 'overview' }), 'UNAUTHENTICATED');
});
await t('Google is asked for permission to send and nothing more', async () => {
  const { url, back } = await consent(ann);
  const scopes = new URL(url).searchParams.get('scope').split(' ');
  assert(scopes.join() === 'openid,email,https://www.googleapis.com/auth/gmail.send', scopes.join());
  assert(back.pathname === '/agent-email.html' && back.searchParams.get('finish'), back.href);
  assert(!(await read(`${WS}/private/gmail`)), 'attached before the agent came back');
});
await t('a grant only attaches for the agent who asked, and only once', async () => {
  const { back } = await consent(ann);
  const finish = back.searchParams.get('finish');
  refused(await ae(bob, 'finish', { finish }), 'FAILED_PRECONDITION');
  assert(okd(await ae(ann, 'finish', { finish })).email === 'ann.sends@gmail.test');
  refused(await ae(ann, 'finish', { finish }), 'FAILED_PRECONDITION');
  assert(!(await read(`companies/${cidOf(bob)}/private/gmail`)));
  const o = okd(await ae(ann, 'overview'));
  assert(o.settings.connected && !JSON.stringify(o).includes('rt-1') && !JSON.stringify(o).includes('at-1'), 'a token reached the page');
});
await t('leaving out the send permission does not connect', async () => {
  const was = g.scope; g.scope = 'openid email';
  const { back } = await consent(bob);
  g.scope = was;
  assert(back.searchParams.get('gmail') === 'noscope' && !back.searchParams.get('finish'), back.href);
});

for (const [id, d] of Object.entries({
  pat: { name: 'Pat Client', email: 'pat@list.test', tags: ['VIP'] }, sam: { name: 'Sam Client', email: 'sam@list.test', tags: ['VIP'] },
  una: { name: 'Una Gone', email: 'una@list.test', tags: ['VIP', 'Unsubscribed'] }, phil: { name: 'Phil Phone', phone: '2145550101', email: null, tags: ['VIP'] }
})) await write(`${WS}/contacts/${id}`, { stage: 'new', ...d });
const mail = (p, contactId, extra = {}) => call('sendContactEmail', { companyId: cidOf(ann), contactId, subject: 'Hello', bodyText: 'Line one', ...extra }, p.token);

await t('a contact email leaves from the agent, on their Gmail, and is logged', async () => {
  const r = okd(await mail(ann, 'pat'));
  const m = g.sent.at(-1);
  assert(m.to === 'pat@list.test' && /^From: .*<?ann\.sends@gmail\.test>?\r?$/m.test(m.head), m.head);
  assert(m.text === 'Line one' && !/One Percent/.test(m.text + m.head), m.text);
  const [e] = await list(`${WS}/contacts/pat/emails`);
  assert(e.status === 'sent' && e.fromEmail === 'ann.sends@gmail.test' && e.id === r.emailId);
  okd(await mail(ann, 'pat', { threadKey: r.threadKey }));
  assert(g.sent.at(-1).threadId === e.gmailThreadId, 'the reply left its thread');
  assert(!leaked().length, 'it used the platform account');
});
await t('others cannot send as the agent, and an opt-out is respected', async () => {
  for (const p of [owner, bob, max]) refused(await mail(p, 'pat'), 'PERMISSION_DENIED');
  refused(await mail(ann, 'una'), 'FAILED_PRECONDITION');
  refused(await mail(ann, 'phil'), 'FAILED_PRECONDITION');
});
await t('an expired token is renewed without the agent noticing', async () => {
  g.mode = 'expired'; okd(await mail(ann, 'sam')); g.mode = 'ok';
  assert(g.sent.at(-1).token === 'Bearer at-2');
});

let tpl;
const tplCall = (p, d) => call('agentEmailTemplates', d, p.token);
await t('only the owner approves the emails agents can send', async () => {
  const draft = { action: 'save', name: 'Check-in', subject: 'Hi {{firstName}}', body: 'Hello {{firstName}}, this is {{agentName}}.' };
  for (const p of [ann, max]) { refused(await tplCall(p, draft), 'PERMISSION_DENIED'); refused(await tplCall(p, { action: 'list' }), 'PERMISSION_DENIED'); }
  refused(await tplCall(owner, { ...draft, body: '{{lastName}}' }), 'INVALID_ARGUMENT');
  tpl = okd(await tplCall(owner, draft)).id;
  assert(okd(await ae(ann, 'overview')).templates.map((x) => x.id).join() === tpl);
});
const VIP = { mode: 'tags', tags: ['VIP'] };
const start = (extra = {}) => ae(ann, 'start', { requestId: rid(), templateId: tpl, filter: VIP, expected: 2, ...extra });
await t('no campaign without a mailing address, an approved email, a group and the right number', async () => {
  refused(await start(), 'FAILED_PRECONDITION');
  okd(await ae(ann, 'settings', { fromName: 'Ann Agent', postalAddress: '1 Main St, Dallas, TX 75201', signature: '' }));
  refused(await start({ templateId: 'nope' }), 'FAILED_PRECONDITION');
  refused(await start({ filter: { mode: 'tags', tags: [] } }), 'FAILED_PRECONDITION');
  refused(await start({ expected: 5 }), 'ABORTED');
  const a = okd(await ae(ann, 'audience', { filter: VIP }));
  assert(a.count === 2 && a.noEmail === 1 && a.unsubscribed === 1, JSON.stringify(a));
  assert(okd(await ae(ann, 'test', { templateId: tpl })).to === 'ann.sends@gmail.test');
});
await t('a campaign reaches each person once, with their name, the address and a way out', async () => {
  const before = g.sent.length;
  const requestId = rid();
  const both = await Promise.all([start({ requestId }), start({ requestId })]);
  both.forEach(okd);
  await until(async () => (await campaign(requestId)).status === 'done');
  const out = g.sent.slice(before);
  assert(out.map((m) => m.to).sort().join() === 'pat@list.test,sam@list.test', out.map((m) => m.to).join());
  const pat = out.find((m) => m.to.startsWith('pat'));
  assert(/Hello Pat, this is Ann Agent\./.test(pat.text) && /1 Main St/.test(pat.text) && /unsubscribe\.html\?/.test(pat.text), pat.text);
  assert(/^List-Unsubscribe: </m.test(pat.head) && /^List-Unsubscribe-Post:/m.test(pat.head));
  assert((await campaign(requestId)).counts.sent === 2, 'count'); assert(!leaked().length, 'it used the platform account');
});
await t('unsubscribing sticks, even if the contact is deleted and imported again', async () => {
  const { unsubToken } = await read(`${WS}/contacts/sam`);
  const u = await (await fetch(`${FN}/unsubscribe?c=${cidOf(ann)}&id=sam&t=${unsubToken}`, { method: 'POST' })).json();
  assert(u.ok);
  okd(await call('deleteContact', { companyId: cidOf(ann), contactId: 'sam' }, ann.token));
  okd(await call('importContacts', { companyId: cidOf(ann), rows: [{ name: 'Sam Client', email: 'sam@list.test', tags: ['VIP'] }] }, ann.token));
  assert(okd(await ae(ann, 'audience', { filter: VIP })).count === 1);
  const again = (await list(`${WS}/contacts`)).find((c) => c.email === 'sam@list.test');
  refused(await mail(ann, again.id), 'FAILED_PRECONDITION');
});
for (const n of ['kim', 'lee', 'moe']) await write(`${WS}/contacts/${n}`, { name: `${n} Client`, email: `${n}@list.test`, stage: 'new', tags: ['Batch'] });
const BATCH = { filter: { mode: 'tags', tags: ['Batch'] }, expected: 3 };
await t('when Gmail pauses the account, the rest wait and nobody is lost', async () => {
  const requestId = rid();
  g.mode = 'limit';
  okd(await start({ requestId, ...BATCH }));
  g.mode = 'ok';
  let c = await campaign(requestId);
  assert(c.status === 'sending' && c.counts.waiting === 3 && c.resumeAtMs > Date.now(), JSON.stringify(c));
  refused(await start(BATCH), 'FAILED_PRECONDITION');
  const before = g.sent.length;
  await tick();
  assert(g.sent.length === before, 'it did not wait');
  await patch(`${WS}/agentCampaigns/${requestId}`, { resumeAtMs: 0 });
  await tick();
  c = await campaign(requestId);
  assert(c.status === 'done' && c.counts.sent === 3 && g.sent.length === before + 3, JSON.stringify(c.counts));
});
await t('a send Gmail never confirmed is not repeated', async () => {
  const requestId = rid();
  const before = g.sent.length;
  g.mode = 'drop';
  okd(await start({ requestId, ...BATCH }));
  g.mode = 'ok';
  await patch(`${WS}/agentCampaigns/${requestId}`, { resumeAtMs: 0 });
  await tick();
  const to = g.sent.slice(before).map((m) => m.to);
  const c = await campaign(requestId);
  assert(new Set(to).size === to.length && to.length === 3, 'someone got it twice: ' + to.join());
  assert(c.status === 'done' && c.counts.unknown === 1 && c.counts.sent === 2, JSON.stringify(c.counts));
});
await t('the daily limit holds, and the rest go the next day', async () => {
  const requestId = rid();
  const day = (await read(`${WS}/private/gmailUsage`)).day;
  await write(`${WS}/private/gmailUsage`, { day, sent: 249, campaign: 249 });
  const before = g.sent.length;
  okd(await start({ requestId, ...BATCH }));
  await tick();
  assert(g.sent.length === before + 1, `${g.sent.length - before} sent`);
  assert(/tomorrow/.test((await campaign(requestId)).note));
  await write(`${WS}/private/gmailUsage`, { day: '2020-01-01' });
  await tick();
  assert((await campaign(requestId)).status === 'done' && g.sent.length === before + 3);
});
const half = async () => { const requestId = rid(); g.mode = 'limit'; okd(await start({ requestId, ...BATCH })); g.mode = 'ok'; await patch(`${WS}/agentCampaigns/${requestId}`, { resumeAtMs: 0 }); return requestId; };
await t('stop, a withdrawn email and a CRM turned off each end the sending', async () => {
  const before = g.sent.length;
  let id = await half();
  okd(await ae(ann, 'stop', { id })); await tick();
  assert((await campaign(id)).status === 'stopped');
  id = await half();
  okd(await tplCall(owner, { action: 'active', id: tpl, active: false })); await tick();
  assert((await campaign(id)).status === 'stopped' && /withdrawn/.test((await campaign(id)).note));
  refused(await start(BATCH), 'FAILED_PRECONDITION');
  okd(await tplCall(owner, { action: 'active', id: tpl, active: true }));
  id = await half();
  okd(await call('setAgentCrm', { on: false, id: cidOf(ann) }, owner.token)); await tick();
  assert((await campaign(id)).counts.waiting === 3);
  okd(await call('setAgentCrm', { on: true, email: 'ann@agents.test' }, owner.token));
  okd(await ae(ann, 'stop', { id }));
  assert(g.sent.length === before, 'something was sent');
});
await t('when Google ends the connection the page says so and sending stops', async () => {
  const id = await half();
  await patch(`${WS}/private/gmail`, { accessTokenExpiry: 0 });
  g.refresh = 'gone'; await tick(); g.refresh = 'ok';
  const o = okd(await ae(ann, 'overview'));
  assert(!o.settings.connected && /Connect Gmail again/.test(o.settings.error), JSON.stringify(o.settings));
  assert((await campaign(id)).counts.waiting === 3, 'people were dropped from the queue');
  okd(await ae(ann, 'stop', { id }));
});
await t('disconnecting, and deleting the account, hand the permission back to Google', async () => {
  okd(await ae(ann, 'finish', { finish: (await consent(ann)).back.searchParams.get('finish') }));
  const n = g.revoked.length;
  okd(await ae(ann, 'disconnect'));
  assert(g.revoked.length === n + 1 && !(await read(`${WS}/private/gmail`)));
  okd(await ae(ann, 'finish', { finish: (await consent(ann)).back.searchParams.get('finish') }));
  okd(await call('deleteMyAccount', {}, ann.token));
  assert(g.revoked.length === n + 2 && await read(WS) === null && (await list(`${WS}/agentCampaigns`)).length === 0 && !(await read(`${WS}/private/gmail`)));
  assert(g.platform.length && !leaked().length, 'an agent email used the platform account');
});

await env.cleanup();
fake.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
failed.forEach((r) => console.log('❌', r[1], '—', r[2]));
process.exit(failed.length ? 1 : 0);
