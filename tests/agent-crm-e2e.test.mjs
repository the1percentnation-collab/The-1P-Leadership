// Agent CRMs, end to end on the real emulators: turning one on and off, who
// the server lets in, what it refuses to send, and importing a phone list.
//
// Run: `npm run e2e:agent-crm` in tests/ (writes fake secrets and removes them).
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
const CO = 'co-academy';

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

// ── What the functions think is the email provider ────────────────────────
const emails = [];
const capture = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST' && req.url.endsWith('/email_messages')) {
      emails.push(JSON.parse(body));
      res.writeHead(200); res.end(JSON.stringify({ data: { id: `msg_${emails.length}` } }));
      return;
    }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));
const mailTo = (addr) => emails.filter((m) => JSON.stringify(m.to).includes(addr));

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
for (const n of ['ann', 'bob', 'cat', 'dan', 'boss']) {
  people[n] = await account(`${n}@agents.test`);
  await write(`users/${people[n].uid}`, { email: `${n}@agents.test`, role: 'user', companyId: null, displayName: `${n} Agent` });
}
const { ann, bob, cat, dan, boss } = people;
const on = (n) => call('setAgentCrm', { on: true, email: `${n}@agents.test` }, owner.token);
const ws = (p) => `companies/agent-${p.uid}`;

await t('only the owner can turn an agent CRM on or list them', async () => {
  refused(await call('setAgentCrm', { on: true, email: 'ann@agents.test' }, ann.token), 'PERMISSION_DENIED');
  refused(await call('setAgentCrm', { on: true, email: 'ann@agents.test' }), 'UNAUTHENTICATED');
  refused(await call('listAgentCrms', {}, ann.token), 'PERMISSION_DENIED');
});
await t('turning it on gives a member a private CRM and changes nothing else about them', async () => {
  const j = await on('ann');
  assert(j.result && j.result.ok, errOf(j));
  const c = await read(ws(ann));
  assert(c.kind === 'agent' && c.status === 'active' && c.adminUids.join() === ann.uid, JSON.stringify(c));
  const u = await read(`users/${ann.uid}`);
  assert(u.crmWorkspaceId === `agent-${ann.uid}` && u.role === 'user' && u.companyId === null, JSON.stringify(u));
  assert((await on('ann')).result.already === true);
});
await t('with only an agent CRM in the system, a website lead does not land in it', async () => {
  const j = await call('submitLeadForm', { formType: 'careers', name: 'Lee Lead', email: 'lee@leads.test', fields: { role_key: 'coach' } });
  await sleep(1500);
  assert((await list(`${ws(ann)}/contacts`)).length === 0, 'a platform lead went into a private CRM: ' + JSON.stringify(j));
});

await write(`users/${owner.uid}`, { companyId: CO });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid, boss.uid], seatCount: 10, seatsUsed: 0 });
await write(`users/${boss.uid}`, { role: 'admin', companyId: CO });

await t('the limit is three, the owner and existing admins are refused, and strangers must sign up', async () => {
  refused(await on('boss'), 'FAILED_PRECONDITION');
  refused(await call('setAgentCrm', { on: true, email: OWNER_ADDRESS }, owner.token), 'FAILED_PRECONDITION');
  refused(await on('nobody'), 'NOT_FOUND');
  assert((await on('bob')).result.ok && (await on('cat')).result.ok);
  refused(await on('dan'), 'RESOURCE_EXHAUSTED');
});
await t('the owner sees who has one and nothing from inside it', async () => {
  await write(`${ws(ann)}/contacts/secret`, { name: 'Private Client', email: 'client@private.test' });
  const j = await call('listAgentCrms', {}, owner.token);
  assert(j.result.max === 3 && j.result.workspaces.length === 3, errOf(j));
  assert(!JSON.stringify(j).includes('Private Client') && !JSON.stringify(j).includes('client@private.test'));
});

const rows = [
  { rowNum: 2, name: 'Pat Phone', phone: '(214) 555-0101', tags: [] },
  { rowNum: 3, name: 'Sam Phone', phone: '214-555-0101', tags: [] },
  { rowNum: 4, name: 'Eve Email', email: 'eve@list.test', phone: '', tags: [] },
  { rowNum: 5, name: 'No Way', tags: [] },
  { rowNum: 6, name: 'Bad Number', phone: '12', tags: [] }
];
const imp = (r, p, extra = {}) => call('importContacts', { companyId: `agent-${ann.uid}`, rows: r, ...extra }, p.token);
await t('an agent can import people who have only a phone number', async () => {
  const j = await imp(rows, ann);
  assert(j.result && j.result.created === 3 && j.result.errors.length === 2, errOf(j));
  const pat = (await list(`${ws(ann)}/contacts`)).find((c) => c.name === 'Pat Phone');
  assert(pat && pat.email === null && pat.phone === '(214) 555-0101', JSON.stringify(pat));
});
await t('importing the list again, retyped and with emails added, doubles nobody', async () => {
  const j = await imp([
    { rowNum: 2, name: 'pat phone', phone: '+12145550101', email: 'pat@list.test', tags: [] },
    { rowNum: 3, name: 'Sam Phone', phone: '2145550101', tags: [] },
    { rowNum: 4, name: 'Eve Email', email: 'eve@list.test', tags: [] }
  ], ann);
  assert(j.result && j.result.created === 0 && j.result.updated === 3, errOf(j));
  const all = await list(`${ws(ann)}/contacts`);
  assert(all.filter((c) => c.id !== 'secret').length === 3, JSON.stringify(all.map((c) => c.name)));
  assert(all.some((c) => c.name === 'pat phone' && c.email === 'pat@list.test'), 'the email was not filled in');
  assert((await imp(rows.slice(0, 2), ann, { duplicateMode: 'skip' })).result.skipped === 2);
});
await t('email-only imports into the main CRM still work as before', async () => {
  const send = (r) => call('importContacts', { companyId: CO, rows: r }, owner.token);
  assert((await send([{ name: 'Old Way', email: 'old@list.test' }])).result.created === 1);
  assert((await send([{ name: 'Old Way', email: 'OLD@list.test', phone: '2145550199' }])).result.updated === 1);
});

await t('the owner and other agents are refused by the server too', async () => {
  for (const p of [owner, bob, boss]) {
    refused(await imp(rows, p), 'PERMISSION_DENIED');
    refused(await call('deleteContact', { companyId: `agent-${ann.uid}`, contactId: 'secret' }, p.token), 'PERMISSION_DENIED');
    refused(await call('crmAssistantChat', { companyId: `agent-${ann.uid}`, message: 'who are the clients?' }, p.token), 'PERMISSION_DENIED');
  }
  assert(await read(`${ws(ann)}/contacts/secret`), 'the contact was deleted');
  await write(ws(cat), { adminUids: [cat.uid, owner.uid] });
  refused(await call('deleteContact', { companyId: `agent-${cat.uid}`, contactId: 'x' }, owner.token), 'PERMISSION_DENIED');
});
await t('texting, calling, the main campaigns and the assistant are closed to agents', async () => {
  const companyId = `agent-${ann.uid}`;
  const tries = {
    sendSms: { contactId: 'secret', body: 'x' },
    sendCampaign: { campaignId: 'x' }, sendCampaignTest: { campaignId: 'x' }, getVoiceToken: {}, authorizeCall: { contactId: 'secret' },
    crmAssistantChat: { message: 'hi' }, runAutomationNowForCompany: {}, googleOAuthStart: {}
  };
  for (const [name, data] of Object.entries(tries)) {
    const j = await call(name, { companyId, ...data }, ann.token);
    assert(j.error && /not available in agent CRMs/.test(j.error.message), `${name}: ${errOf(j)}`);
  }
});
await t('an email from a contact card waits for the agent to connect their own Gmail', async () => {
  const before = emails.length;
  const j = await call('sendContactEmail', { companyId: `agent-${ann.uid}`, contactId: 'secret', subject: 'x', bodyText: 'x' }, ann.token);
  assert(j.error && /Connect your Gmail/.test(j.error.message), errOf(j));
  assert(emails.length === before, 'it went out on the platform account');
});
await t('nothing is sent for an agent CRM even if the records to send exist', async () => {
  const past = new Date(Date.now() - 3600 * 1000);
  await write(`${ws(ann)}/campaigns/c1`, { status: 'approved', subject: 'Leak', bodyText: 'Leak', sendAt: past, recipientFilter: { mode: 'all_contacts' } });
  await write(`${ws(ann)}/sequences/s1`, { name: 'S', active: true, createdBy: ann.uid, trigger: { type: 'manual' }, steps: [{ order: 0, channel: 'email', delayHours: 0, subject: 'Leak', body: 'Leak' }] });
  await write(`${ws(ann)}/enrollments/e1`, { sequenceId: 's1', contactId: 'secret', status: 'active', currentStep: 0, nextRunAt: past });
  await write(`${ws(ann)}/tasks/t1`, { title: 'Leak task', status: 'open', dueAt: past, assigneeUid: ann.uid });
  await write(`companies/${CO}/tasks/t1`, { title: 'Academy task', status: 'open', dueAt: past, assigneeUid: boss.uid });
  await sleep(3000);
  await tick();
  await until(async () => mailTo('boss@agents.test').length > 0, { tries: 40 });
  assert(mailTo('boss@agents.test').some((m) => /Academy task/.test(m.subject)), 'the main CRM lost its own reminder');
  assert(!emails.some((m) => /Leak/.test(JSON.stringify(m))), 'an agent CRM sent mail on the platform account');
});
await t('an invite cannot seat anyone in an agent CRM', async () => {
  await write(`companies/${CO}/invites/AAA111`, { code: 'AAA111', status: 'pending', companyId: `agent-${ann.uid}` });
  await call('acceptInvite', { code: 'AAA111' }, dan.token);
  assert((await read(`users/${dan.uid}`)).companyId === CO, 'the invite was honoured for the company it named');
  assert((await list(`${ws(ann)}/members`)).length === 0);
  await write(`${ws(ann)}/invites/BBB222`, { code: 'BBB222', status: 'pending' });
  refused(await call('acceptInvite', { code: 'BBB222' }, bob.token), 'FAILED_PRECONDITION');
});

await t('off locks the CRM and frees a place; on again returns it unchanged', async () => {
  assert((await call('setAgentCrm', { on: false, id: `agent-${ann.uid}` }, owner.token)).result.ok);
  assert((await read(ws(ann))).adminUids.length === 0 && !(await read(`users/${ann.uid}`)).crmWorkspaceId);
  refused(await imp(rows, ann), 'PERMISSION_DENIED');
  refused(await imp(rows, owner), 'PERMISSION_DENIED');
  refused(await call('setAgentCrm', { on: false, id: CO }, owner.token), 'NOT_FOUND');
  assert((await on('ann')).result.restored === true);
  assert((await read(`${ws(ann)}/contacts/secret`)).name === 'Private Client');
});
await t('an account closed by the owner locks its CRM; one closed by the agent erases it', async () => {
  await write(`${ws(bob)}/contacts/b1`, { name: 'Bob Client' });
  const d = await call('deleteUser', { uid: bob.uid }, owner.token);
  assert(d.result && d.result.ok, errOf(d));
  const locked = await read(ws(bob));
  assert(locked && locked.kind === 'agent' && locked.adminUids.length === 0 && await read(`${ws(bob)}/contacts/b1`));
  const e = await call('deleteMyAccount', {}, ann.token);
  assert(e.result && e.result.ok, errOf(e));
  assert(await read(ws(ann)) === null && (await list(`${ws(ann)}/contacts`)).length === 0 && (await list(`${ws(ann)}/tasks`)).length === 0);
});

await t('an ordinary company at an agent address is never handed over as a private CRM', async () => {
  const eve = await account('eve@agents.test');
  await write(`users/${eve.uid}`, { email: 'eve@agents.test', role: 'user', companyId: null });
  await write(ws(eve), { name: 'Planted', adminUids: [owner.uid], seatCount: 1, seatsUsed: 0 });
  refused(await on('eve'), 'FAILED_PRECONDITION');
  assert(!(await read(`users/${eve.uid}`)).crmWorkspaceId);
});

await env.cleanup();
capture.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
failed.forEach((r) => console.log('❌', r[1], '—', r[2]));
process.exit(failed.length ? 1 : 0);
