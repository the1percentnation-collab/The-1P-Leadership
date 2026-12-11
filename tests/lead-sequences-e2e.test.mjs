// The lead and recruit sequences, end to end on the real emulators.
//
// The shipped seed script writes the seven sequences into Firestore, the
// shipped lead form and triggers run in the Functions emulator, and email
// goes to a local capture server. Nothing here is a copy of the sequences:
// what is sent is what scripts/seed-lead-sequences.js holds.
//
//   - Seeded paused: a lead who arrives then is enrolled in nothing.
//   - Switched on: an Audit request is answered at once, a booking ends the
//     chase and starts the prep email and the owner's task, and a second
//     booking later does not send the prep again.
//   - A recruit who books an intro call never receives the Audit prep.
//   - A Priority Lead puts a task on the owner's list at once and waits a day
//     to write; asking for an Audit replaces it; a leader who has already
//     asked is not invited.
//   - A financial recruit gets one track, with the disclosure.
//   - An Indeed applicant given a role tag moves onto that role's track.
//   - Running the seed again keeps the switch and the owner's edits.
//
// Run: `npm run e2e:lead-sequences` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const seed = require(path.join(ROOT, 'scripts', 'seed-lead-sequences.js'));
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
  for (let i = 0; i < tries; i++) { if (await check()) return true; await sleep(gap); }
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
const seqMail = (addr) => emails.filter((m) => m.metadata && m.metadata.type === 'sequence'
  && m.metadata.companyId === CO && JSON.stringify(m.to).includes(addr));
const subjects = (addr) => seqMail(addr).map((m) => m.subject);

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
const read = (p) => admin(async (db) => { const s = await getDoc(doc(db, p)); return s.exists() ? s.data() : null; });
const list = (p) => admin(async (db) => (await getDocs(collection(db, p))).docs.map((d) => ({ id: d.id, ...d.data() })));
async function call(name, data) {
  const r = await fetch(`${FN}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) });
  return r.json();
}
async function account(email, claims) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  const j = await r.json();
  await fetch(`${AUTH}/accounts:update?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: j.localId, customAttributes: JSON.stringify(claims) })
  });
  return { uid: j.localId };
}

const owner = await account(OWNER_ADDRESS, { role: 'owner' });
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'Anthony Brown Sr.' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], email: { replyTo: 'reply@reply.e2e.test' } });

// The real seed, through the Admin SDK, into the emulator.
const app = adminSdk.initializeApp({ projectId: PROJECT }, 'lead-sequences-e2e');
const adminDb = adminSdk.firestore(app);
const runSeed = () => seed.seedInto(adminDb, {
  companyId: CO, ownerUid: owner.uid, serverTimestamp: () => adminSdk.firestore.FieldValue.serverTimestamp()
});
const byId = (id) => seed.SEQUENCES.find((s) => s.id === id);
const firstSubject = (id) => byId(id).steps.find((s) => s.channel === 'email').subject;

const DAY = 24 * 3600 * 1000;
const contactByEmail = async (addr) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === addr) || null;
const enrollmentsOf = async (contactId) => (await list(`companies/${CO}/enrollments`)).filter((e) => e.contactId === contactId);
const one = (rows, sequenceId) => rows.find((e) => e.sequenceId === sequenceId);
const tasksFor = async (contactId) => (await list(`companies/${CO}/tasks`)).filter((x) => x.contactId === contactId);
const auditForm = (name, email, extra = {}) => call('submitLeadForm', {
  formType: 'alignment-audit', name, email,
  fields: { organization: 'Northwind Sales', role: 'VP of Sales', team_size: '24', situation: 'Two teams, two sets of priorities.', ...extra }
});
const joinForm = (name, email, roleKey) => call('submitLeadForm', { formType: 'careers', name, email, fields: { role_key: roleKey } });
const appointment = (contactId, extra = {}) => ({
  title: 'Alignment Audit', contactId, contactName: contactId, startAt: new Date(Date.now() + 2 * DAY),
  durationMin: 45, location: null, status: 'scheduled', ownerUid: owner.uid, notes: null,
  inviteContact: false, remindedAt: null, createdAt: new Date(), updatedAt: new Date(), createdBy: owner.uid, ...extra
});

// ── Seeded paused ─────────────────────────────────────────────────────────
await t('the seed writes all seven, paused, with the owner as creator', async () => {
  const report = await runSeed();
  assert(report.length === 7 && report.every((r) => r.action === 'created'), JSON.stringify(report));
  const live = await list(`companies/${CO}/sequences`);
  assert(live.length === 7, 'found ' + live.length);
  assert(live.every((s) => s.active === false), 'a sequence was created switched on');
  assert(live.every((s) => s.createdBy === owner.uid), 'tasks would have no assignee');
});

await t('while they are paused, a new Audit request is enrolled in nothing and sent nothing', async () => {
  const j = await auditForm('Early Erin', 'erin@lead.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(await contactByEmail('erin@lead.test'))), 'the lead was not saved');
  await sleep(4000);
  const c = await contactByEmail('erin@lead.test');
  assert((await enrollmentsOf(c.id)).length === 0, 'a paused sequence enrolled someone');
  assert(seqMail('erin@lead.test').length === 0, 'a paused sequence sent mail');
});

// ── Switched on ───────────────────────────────────────────────────────────
for (const s of seed.SEQUENCES) await write(`companies/${CO}/sequences/${s.id}`, { active: true });

let ava;
await t('an Audit request is answered at once, with the link to pick a time', async () => {
  const j = await auditForm('Ava Stone', 'ava@lead.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('ava@lead.test').length > 0), 'no reply was sent');
  const m = seqMail('ava@lead.test');
  assert(m.length === 1 && m[0].subject === firstSubject('lead-audit-request'), JSON.stringify(subjects('ava@lead.test')));
  const sent = JSON.stringify(m[0]);
  assert(sent.includes('Ava,'), 'the first name was not merged');
  assert(!sent.includes('{{'), 'a merge field was sent as typed');
  assert(sent.includes('book-a-call?for=audit'), 'the booking link is missing');
  assert(sent.includes('Anthony Brown Sr.'), 'unsigned, or not from the owner');
  ava = await contactByEmail('ava@lead.test');
  assert(ava.companyName === 'Northwind Sales', 'the organization was not saved as the company');
  const rows = await enrollmentsOf(ava.id);
  assert(rows.length === 1 && one(rows, 'lead-audit-request').status === 'active', JSON.stringify(rows.map((e) => [e.sequenceId, e.status])));
});

await t('booking ends the chase, sends the prep email, and puts the scorecard on the owner\'s list', async () => {
  await write(`companies/${CO}/appointments/ava-audit`, appointment(ava.id, { contactName: 'Ava Stone' }));
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(ava.id); return one(rows, 'lead-audit-request').status === 'stopped'; }),
    'the chase kept running after the booking');
  assert(one(rows, 'lead-audit-request').stoppedReason === 'booked an appointment', one(rows, 'lead-audit-request').stoppedReason);
  assert(await until(() => subjects('ava@lead.test').includes(firstSubject('lead-audit-booked'))), 'no prep email: ' + JSON.stringify(subjects('ava@lead.test')));
  let tasks;
  assert(await until(async () => { tasks = await tasksFor(ava.id); return tasks.length > 0; }), 'no task was created');
  assert(tasks.length === 1, 'expected one task, found ' + tasks.length);
  assert(tasks[0].assigneeUid === owner.uid, 'the task is assigned to ' + tasks[0].assigneeUid);
  assert(/^Audit booked with Ava: choose the module, send the scorecard within 48 hours/.test(tasks[0].title), tasks[0].title);
  // The call task from the chase never fires: the chase stopped on day 0.
  assert(!tasks.some((x) => /has not booked a time/.test(x.title)), 'the day 1 call task fired for someone who booked');
  assert(seqMail('ava@lead.test').length === 2, JSON.stringify(subjects('ava@lead.test')));
});

await t('a second meeting later does not send the Audit prep again', async () => {
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(ava.id); return one(rows, 'lead-audit-booked').status !== 'active'; }),
    'the prep sequence never finished');
  await write(`companies/${CO}/appointments/ava-proposal`, appointment(ava.id, { title: 'Proposal review', startAt: new Date(Date.now() + 9 * DAY) }));
  await sleep(5000);
  rows = await enrollmentsOf(ava.id);
  assert(rows.filter((e) => e.sequenceId === 'lead-audit-booked').length === 1, 'enrolled in the prep sequence twice');
  assert(subjects('ava@lead.test').filter((s) => s === firstSubject('lead-audit-booked')).length === 1, 'the prep email went out twice');
  assert((await tasksFor(ava.id)).length === 1, 'a second prep task was created');
});

// ── Recruits ──────────────────────────────────────────────────────────────
let cole;
await t('a coach inquiry is answered at once, on the coach track only', async () => {
  const j = await joinForm('Cole Rivers', 'cole@recruit.test', 'coach');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('cole@recruit.test').length > 0), 'no reply was sent');
  assert(subjects('cole@recruit.test')[0] === firstSubject('recruit-coach'), JSON.stringify(subjects('cole@recruit.test')));
  const sent = JSON.stringify(seqMail('cole@recruit.test')[0]);
  assert(sent.includes('the1pnation.com/clc') && sent.includes('the1pnation.com/book-a-call'), 'the two doors are missing');
  cole = await contactByEmail('cole@recruit.test');
  const rows = await enrollmentsOf(cole.id);
  assert(rows.length === 1 && rows[0].sequenceId === 'recruit-coach', JSON.stringify(rows.map((e) => e.sequenceId)));
});

await t('a recruit who books an intro call leaves the chase and is not sent the Audit prep', async () => {
  await write(`companies/${CO}/appointments/cole-intro`, appointment(cole.id, { title: 'Intro call', contactName: 'Cole Rivers' }));
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(cole.id); return one(rows, 'recruit-coach').status === 'stopped'; }), 'the recruit chase kept running');
  await sleep(4000);
  rows = await enrollmentsOf(cole.id);
  assert(!one(rows, 'lead-audit-booked'), 'a recruit was enrolled in the Audit prep');
  assert(seqMail('cole@recruit.test').length === 1, JSON.stringify(subjects('cole@recruit.test')));
  assert((await tasksFor(cole.id)).length === 0, 'an Audit prep task was created for a recruit');
});

await t('a financial recruit gets one track, and its email carries the disclosure', async () => {
  const j = await joinForm('Faye Lin', 'faye@recruit.test', 'life-insurance');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('faye@recruit.test').length > 0), 'no reply was sent');
  await sleep(3000);
  const faye = await contactByEmail('faye@recruit.test');
  const rows = await enrollmentsOf(faye.id);
  assert(rows.length === 1 && rows[0].sequenceId === 'recruit-financial', JSON.stringify(rows.map((e) => e.sequenceId)));
  const m = seqMail('faye@recruit.test');
  assert(m.length === 1 && m[0].subject === firstSubject('recruit-financial'), JSON.stringify(subjects('faye@recruit.test')));
  const sent = JSON.stringify(m[0]);
  assert(sent.includes('Aligned Wealth is a separate company from The One Percent Nation'), 'the disclosure is missing');
  assert(sent.includes('no salary and no guaranteed income'), 'the disclosure is cut short');
});

await t('an Indeed applicant is answered, and a role tag moves them onto that role\'s track', async () => {
  await write(`companies/${CO}/contacts/indy`, {
    name: 'Indy Park', email: 'conversation-abc123@indeedemail.com', stage: 'new', source: 'Indeed',
    tags: ['Indeed applicant', 'Recruiting'], ownerUid: null
  });
  assert(await until(() => seqMail('conversation-abc123@indeedemail.com').length > 0), 'no reply was sent');
  assert(subjects('conversation-abc123@indeedemail.com')[0] === firstSubject('recruit-indeed'));
  let rows = await enrollmentsOf('indy');
  assert(rows.length === 1 && rows[0].sequenceId === 'recruit-indeed', JSON.stringify(rows.map((e) => e.sequenceId)));
  await write(`companies/${CO}/contacts/indy`, { tags: ['Indeed applicant', 'Recruiting', 'Recruit: 1P Coach'] });
  assert(await until(async () => { rows = await enrollmentsOf('indy'); return one(rows, 'recruit-coach') && one(rows, 'recruit-indeed').status === 'stopped'; }),
    'the role tag did not move them: ' + JSON.stringify(rows.map((e) => [e.sequenceId, e.status])));
  // The tag sorts them onto the coaching team, and that move is what ends the
  // general notes (it runs before the role's sequence starts).
  assert(one(rows, 'recruit-indeed').stoppedReason === 'recruiting: Coaching Team: Applied', one(rows, 'recruit-indeed').stoppedReason);
  assert(one(rows, 'recruit-coach').status === 'active');
});

// ── Priority Leads ────────────────────────────────────────────────────────
await t('a Priority Lead puts a task on the owner\'s list at once and is not written to for a day', async () => {
  await write(`companies/${CO}/contacts/pria`, {
    name: 'Pria Shah', email: 'pria@lead.test', stage: 'new', source: 'Assessment',
    tags: ['Assessment Taker', 'Segment: Leader', 'Priority Lead'], ownerUid: null
  });
  let tasks;
  assert(await until(async () => { tasks = await tasksFor('pria'); return tasks.length > 0; }), 'no task was created');
  assert(tasks[0].assigneeUid === owner.uid && /^Priority lead: Pria leads a team/.test(tasks[0].title), JSON.stringify(tasks[0]));
  await sleep(3000);
  assert(seqMail('pria@lead.test').length === 0, 'the first email did not wait: ' + JSON.stringify(subjects('pria@lead.test')));
  const en = one(await enrollmentsOf('pria'), 'lead-priority');
  assert(en.status === 'active' && en.currentStep === 1, JSON.stringify([en.status, en.currentStep]));
  const wait = en.nextRunAt.toMillis() - Date.now();
  assert(wait > 23 * 3600 * 1000 && wait < 25 * 3600 * 1000, 'the first email is due in ' + Math.round(wait / 3600000) + ' hours');
});

await t('asking for an Audit replaces the Priority Lead emails with the Audit reply', async () => {
  const j = await auditForm('Pria Shah', 'pria@lead.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf('pria'); return one(rows, 'lead-audit-request') && one(rows, 'lead-priority').status === 'stopped'; }),
    'the Priority Lead emails kept going: ' + JSON.stringify(rows.map((e) => [e.sequenceId, e.status])));
  assert(/superseded by Alignment Audit: Request to Booked/.test(one(rows, 'lead-priority').stoppedReason), one(rows, 'lead-priority').stoppedReason);
  assert(await until(() => subjects('pria@lead.test').includes(firstSubject('lead-audit-request'))), JSON.stringify(subjects('pria@lead.test')));
});

await t('a leader who has already asked for an Audit is not invited to one', async () => {
  // Ava asked for an Audit and has had hers. Now she takes an assessment.
  await write(`companies/${CO}/contacts/${ava.id}`, { tags: [...(await read(`companies/${CO}/contacts/${ava.id}`)).tags, 'Priority Lead'] });
  await sleep(5000);
  const rows = await enrollmentsOf(ava.id);
  assert(!one(rows, 'lead-priority'), 'she was enrolled in the invitation');
  assert(!(await tasksFor(ava.id)).some((x) => /^Priority lead/.test(x.title)), 'a Priority Lead task was created');
});

// ── Seeding again ─────────────────────────────────────────────────────────
await t('running the seed again keeps every switch on and keeps the owner\'s edits', async () => {
  const before = await read(`companies/${CO}/sequences/recruit-indeed`);
  const edited = before.steps.map((s, i) => (i === 0 ? { ...s, subject: 'Thanks for applying' } : s));
  await write(`companies/${CO}/sequences/recruit-indeed`, { steps: edited, stopOnReply: false });
  const report = await runSeed();
  const after = await read(`companies/${CO}/sequences/recruit-indeed`);
  assert(after.steps[0].subject === 'Thanks for applying', 'the edit was overwritten');
  assert(after.stopOnReply === false, 'a stop box the owner changed was reset');
  assert(report.find((r) => r.id === 'recruit-indeed').action === 'kept your edits', JSON.stringify(report));
  assert(report.filter((r) => r.id !== 'recruit-indeed').every((r) => r.action === 'updated'), JSON.stringify(report));
  const live = await list(`companies/${CO}/sequences`);
  assert(live.length === 7 && live.every((s) => s.active === true), 'a switch was flipped');
  assert(live.every((s) => s.createdBy === owner.uid));
});

capture.close();
await adminSdk.app('lead-sequences-e2e').delete();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
