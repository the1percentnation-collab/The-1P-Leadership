// Indeed applicants → CRM, end to end on the real emulators. Posts what the
// Gmail Apps Script posts to the shipped indeedApplicantIntake function and
// checks the contact card: one contact per applicant, tagged, the application
// logged once even when the script retries, a phone filled from a later
// message without overwriting one already there, and every bad request
// refused without touching the CRM.
//
// Run: `npm run e2e:indeed` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDocs, collection } from 'firebase/firestore';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1/indeedApplicantIntake`;
const SECRET = 'e2e-indeed-secret';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')]); console.log('❌', name, ':', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(body, { secret = SECRET, method = 'POST' } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (secret) headers['X-Intake-Secret'] = secret;
  const r = await fetch(FN, { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch (e) {}
  return { status: r.status, json };
}

for (let i = 0; i < 60; i++) {
  try { const r = await fetch(FN, { method: 'POST', body: '{}' }); if (r.status) break; }
  catch (e) { /* not yet */ }
  await sleep(1000);
}

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const admin = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
const write = (p, d) => admin((db) => setDoc(doc(db, p), d, { merge: true }));
const contacts = () => admin(async (db) =>
  (await getDocs(collection(db, 'companies/academy/contacts'))).docs.map((d) => ({ id: d.id, ...d.data() })));
const activities = (id) => admin(async (db) =>
  (await getDocs(collection(db, `companies/academy/contacts/${id}/activities`))).docs.map((d) => ({ id: d.id, ...d.data() })));

await write('companies/academy', { name: 'Academy', adminUids: ['owner1'], ownerUid: 'owner1' });
await write('users/owner1', { role: 'owner', companyId: 'academy', email: 'the1percentnation@gmail.com' });

const RELAY = 'conversation-janedoe-financialservicesprofe-abc@indeedemail.com';
const application = {
  kind: 'application', name: 'Jane Doe', email: RELAY,
  jobTitle: 'Financial Services Professional',
  applicationUrl: 'https://employers.indeed.com/candidates/view?id=e71d019e114c',
  receivedAt: '2026-12-01T15:00:52Z', messageId: 'gm-app-1'
};
const byRelay = async (email) => (await contacts()).filter((c) => c.email === email);

await t('no secret, a wrong secret or a GET is refused and creates nothing', async () => {
  assert((await post(application, { secret: null })).status === 403, 'no secret');
  assert((await post(application, { secret: 'wrong' })).status === 403, 'wrong secret');
  assert((await post(null, { method: 'GET' })).status === 403, 'GET');
  assert((await byRelay(RELAY)).length === 0, 'a contact was created');
});

await t('a non-Indeed address is refused', async () => {
  const r = await post({ ...application, email: 'someone@gmail.com', messageId: 'gm-x' });
  assert(r.status === 400, `got ${r.status}`);
  assert((await byRelay('someone@gmail.com')).length === 0, 'a contact was created');
});

let janeId;
await t('a new application creates one tagged contact with the job and link', async () => {
  const r = await post(application);
  assert(r.status === 200 && r.json.created === true, JSON.stringify(r));
  const [c, ...rest] = await byRelay(RELAY);
  assert(c && rest.length === 0, 'expected exactly one contact');
  janeId = c.id;
  assert(c.name === 'Jane Doe' && c.source === 'Indeed' && c.stage === 'new', JSON.stringify(c));
  assert(c.tags.includes('Indeed applicant') && c.tags.includes('Recruiting'), JSON.stringify(c.tags));
  assert(c.indeedJobTitle === 'Financial Services Professional', c.indeedJobTitle);
  assert(c.indeedApplicationUrl === application.applicationUrl, c.indeedApplicationUrl);
  const acts = await activities(janeId);
  assert(acts.length === 1 && acts[0].type === 'indeed_application', JSON.stringify(acts));
});

await t('the script retrying the same email changes nothing', async () => {
  const r = await post(application);
  assert(r.status === 200 && r.json.created === false && r.json.duplicate === true, JSON.stringify(r.json));
  assert((await byRelay(RELAY)).length === 1, 'duplicate contact');
  assert((await activities(janeId)).length === 1, 'application logged twice');
});

await t('a renamed contact keeps the owner\'s name on a later application', async () => {
  await write(`companies/academy/contacts/${janeId}`, { name: 'Jane Q. Doe' });
  const r = await post({ ...application, name: 'Jane Doe', jobTitle: 'Financial Representative Trainee', messageId: 'gm-app-2' });
  assert(r.status === 200 && r.json.contactId === janeId, JSON.stringify(r.json));
  const [c] = await byRelay(RELAY);
  assert(c.name === 'Jane Q. Doe', c.name);
  assert(c.indeedJobTitle === 'Financial Representative Trainee', c.indeedJobTitle);
  assert((await activities(janeId)).length === 2, 'second application not logged');
});

await t('a phone in a later message fills a blank phone', async () => {
  const r = await post({ kind: 'message', email: RELAY, phone: '(405) 555-0123', messageId: 'gm-msg-1' });
  assert(r.status === 200 && r.json.phoneAdded === true, JSON.stringify(r.json));
  const [c] = await byRelay(RELAY);
  assert(c.phone === '+14055550123', c.phone);
});

await t('a second number never overwrites the first', async () => {
  const r = await post({ kind: 'message', email: RELAY, phone: '405-555-0199', messageId: 'gm-msg-2' });
  assert(r.status === 200 && r.json.phoneAdded === false, JSON.stringify(r.json));
  const [c] = await byRelay(RELAY);
  assert(c.phone === '+14055550123', c.phone);
});

await t('a message from someone not in the CRM creates nothing', async () => {
  const other = 'conversation-nobody-xyz@indeedemail.com';
  const r = await post({ kind: 'message', email: other, phone: '405-555-0100', messageId: 'gm-msg-3' });
  assert(r.status === 200 && r.json.contactId === null, JSON.stringify(r.json));
  assert((await byRelay(other)).length === 0, 'a contact was created from a message');
});

await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
