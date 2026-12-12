// The five follow-up sequences, end to end on the real emulators.
//
// The shipped seed script writes them into Firestore, the shipped forms,
// triggers and clock run in the Functions emulator, and email goes to a local
// capture server. Nothing here is a copy of the sequences: what is sent is
// what scripts/seed-followup-sequences.js holds.
//
//   - Seeded paused: a request that arrives then is enrolled in nothing.
//   - A delivered scorecard tags the contact whether or not anything is on.
//   - "Lead goes quiet": counted before it is switched on, nobody taken on a
//     weekend or before 9am, only leads inside the window and the audience,
//     once a day, up to the cap, never twice.
//   - A speaking request and an insurance inquiry are answered at once, the
//     second only with consent and never for the investments waitlist.
//   - A first purchase starts the welcome a day later; a recruit is skipped.
//   - Delivering a scorecard ends the Audit chase and starts the follow-up.
//   - Running the seed again keeps the switches and what the owner changed.
//
// Run: `npm run e2e:followup` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const seed = require(path.join(ROOT, 'scripts', 'seed-followup-sequences.js'));
const leadSeed = require(path.join(ROOT, 'scripts', 'seed-lead-sequences.js'));
const adminSdk = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
// The academy company is whichever one the owner's account belongs to, and
// the owner is named in the functions source. Read from there, not repeated.
const OWNER_ADDRESS = /const OWNER_EMAIL = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'functions', 'index.js'), 'utf8'))[1];
const CO = 'co-academy';
const TICK_SECRET = 'e2e-tick-secret';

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
  if (!claims) return { uid: j.localId, token: j.idToken };
  await fetch(`${AUTH}/accounts:update?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: j.localId, customAttributes: JSON.stringify(claims) })
  });
  // A fresh token, so it carries the claims.
  const again = await (await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  })).json();
  return { uid: j.localId, token: again.idToken };
}
/** One turn of the clock, judged as if it were `now`. */
async function tick(now, { dry = false } = {}) {
  const qs = new URLSearchParams({ ...(now ? { now } : {}), ...(dry ? { dryRun: '1' } : {}) }).toString();
  const r = await fetch(`${FN}/runAutomationTick${qs ? '?' + qs : ''}`, { method: 'POST', headers: { 'X-Tick-Secret': TICK_SECRET } });
  return r.json();
}

const owner = await account(OWNER_ADDRESS, { role: 'owner' });
const outsider = await account('outsider@elsewhere.test');
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'Anthony Brown Sr.' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], email: { replyTo: 'reply@reply.e2e.test' } });

// The real seeds, through the Admin SDK, into the emulator.
const app = adminSdk.initializeApp({ projectId: PROJECT }, 'followup-e2e');
const adminDb = adminSdk.firestore(app);
const stamp = () => adminSdk.firestore.FieldValue.serverTimestamp();
const runSeed = () => leadSeed.seedInto(adminDb, {
  companyId: CO, ownerUid: owner.uid, serverTimestamp: stamp, sequences: seed.SEQUENCES, seededBy: 'seed-followup-sequences'
});
const byId = (id) => seed.SEQUENCES.find((s) => s.id === id);
const firstSubject = (id) => byId(id).steps.find((s) => s.channel === 'email').subject;
const turnOn = (id) => write(`companies/${CO}/sequences/${id}`, { active: true });

const DAY = 24 * 3600 * 1000;
const contactByEmail = async (addr) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === addr) || null;
const enrollmentsOf = async (contactId) => (await list(`companies/${CO}/enrollments`)).filter((e) => e.contactId === contactId);
const one = (rows, sequenceId) => rows.find((e) => e.sequenceId === sequenceId);
const tasksFor = async (contactId) => (await list(`companies/${CO}/tasks`)).filter((x) => x.contactId === contactId);
const speakingForm = (name, email) => call('submitLeadForm', {
  formType: 'speaking', name, email,
  fields: { organization: 'Northwind Sales', event_date: 'March 2027', audience: '200 sales leaders', format: 'Keynote' }
});
const insuranceForm = (name, email, consent, service = 'insurance') => call('registerServiceInterest', {
  service, name, email, notes: 'My family and my income.', consent
});

// The clock the quiet-lead step is shown. Real time cannot be used: the step
// only runs on weekdays in working hours, and a test must pass on a Sunday.
const WED_10AM = '2026-12-09T16:00:00Z'; // 10am Central
const WED_7AM = '2026-12-09T13:00:00Z';
const SATURDAY = '2026-12-12T16:00:00Z';
const THU_10AM = '2026-12-10T16:00:00Z';
const FRI_10AM = '2026-12-11T16:00:00Z';
const NOW = Date.parse(WED_10AM);
const ago = (days, from = NOW) => new Date(from - days * DAY);
const QUIET = 'lead-went-quiet';
const quietContact = (id, extra = {}) => write(`companies/${CO}/contacts/${id}`, {
  name: `${id[0].toUpperCase()}${id.slice(1)} Quiet`, email: `${id}@quiet.test`, stage: 'contacted', tags: ['Alignment Audit', 'Corporate'],
  createdAt: ago(120), lastContactedAt: ago(35), ...extra
});

// ── Seeded paused ─────────────────────────────────────────────────────────
await t('the seed writes all five, paused, with the owner as creator', async () => {
  const report = await runSeed();
  assert(report.length === 5 && report.every((r) => r.action === 'created'), JSON.stringify(report));
  const live = await list(`companies/${CO}/sequences`);
  assert(live.length === 5, 'found ' + live.length);
  assert(live.every((s) => s.active === false), 'a sequence was created switched on');
  assert(live.every((s) => s.createdBy === owner.uid), 'tasks would have no assignee');
  assert(JSON.stringify((await read(`companies/${CO}/sequences/${QUIET}`)).onlyIfTagged) === JSON.stringify(seed.QUIET_AUDIENCE));
});

let early;
await t('while they are paused, a speaking request is enrolled in nothing and sent nothing', async () => {
  const j = await speakingForm('Early Erin', 'erin@lead.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(await contactByEmail('erin@lead.test'))), 'the lead was not saved');
  await sleep(4000);
  early = await contactByEmail('erin@lead.test');
  assert((await enrollmentsOf(early.id)).length === 0, 'a paused sequence enrolled someone');
  assert(seqMail('erin@lead.test').length === 0, 'a paused sequence sent mail');
});

await t('a delivered scorecard tags the contact and counts as contact, even with everything paused', async () => {
  // Found by the address alone: this scorecard was typed in by hand.
  await write('auditScorecards/sc-early', { orgName: 'Northwind Sales', contactId: null, contactEmail: 'Erin@Lead.test', status: 'draft' });
  await sleep(1500);
  assert(!((await contactByEmail('erin@lead.test')).tags || []).includes(seed.TAGS.scorecard), 'a draft tagged the contact');
  await write('auditScorecards/sc-early', { status: 'delivered', deliveredAt: new Date() });
  let c;
  assert(await until(async () => { c = await contactByEmail('erin@lead.test'); return (c.tags || []).includes(seed.TAGS.scorecard); }), 'the tag was not added');
  assert(c.lastContactedAt && c.lastContactChannel === 'email' && c.lastContactDirection === 'out', 'last contacted did not move');
  await sleep(3000);
  assert((await enrollmentsOf(c.id)).length === 0, 'a paused sequence enrolled someone');
});

await t('a scorecard for someone the CRM does not know is delivered without harm', async () => {
  await write('auditScorecards/sc-stranger', { orgName: 'Unknown Co', contactId: 'no-such-contact', contactEmail: 'nobody@nowhere.test', status: 'delivered' });
  await sleep(2500);
  assert(!(await contactByEmail('nobody@nowhere.test')), 'a contact was invented');
});

// ── A lead that went quiet ────────────────────────────────────────────────
await write(`companies/${CO}/sequences/manual-nurture`, {
  name: 'Manual nurture', active: true, trigger: { type: 'manual', value: null },
  steps: [{ order: 0, channel: 'task', delayHours: 100, templateId: null, subject: null, body: 'Check in' }], createdBy: owner.uid
});
await quietContact('ava');                                                             // qualifies
await quietContact('finn', { tags: ['Speaking Request'], lastContactedAt: null, createdAt: ago(40) }); // never written to
await quietContact('bea', { tags: ['Priority Lead'], lastContactedAt: ago(200) });     // the back book
await quietContact('cal', { lastContactedAt: ago(10) });                               // spoken to last week
await quietContact('dee', { stage: 'customer' });
await quietContact('eli', { tags: ['Newsletter'] });                                   // not the audience
await quietContact('gus', { tags: ['Alignment Audit', 'Recruiting', 'Recruit: 1P Coach'] });
await quietContact('hal', { tags: ['Alignment Audit', 'Unsubscribed'] });
await quietContact('ivy');
await quietContact('lou', { stage: 'lost' });
await quietContact('max', { lastContactedAt: null, createdAt: ago(300) });             // old, never written to
await write(`companies/${CO}/enrollments/ivy-nurture`, {
  sequenceId: 'manual-nurture', sequenceName: 'Manual nurture', contactId: 'ivy', contactName: 'Ivy Quiet',
  status: 'active', currentStep: 0, nextRunAt: new Date(Date.now() + 100 * 3600 * 1000), source: 'manual',
  startedAt: new Date(), stoppedAt: null, stoppedReason: null, enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date()
});
await sleep(4000); // the contact triggers settle (the recruit is placed on the board)
const quietEnrolled = async () => (await list(`companies/${CO}/enrollments`)).filter((e) => e.sequenceId === QUIET).map((e) => e.contactId).sort();

await t('before it is switched on, a dry run counts who it would take, and takes nobody', async () => {
  const dry = await tick(WED_10AM, { dry: true });
  assert(dry.ok && dry.quietLeads && Array.isArray(dry.quietLeads.would), JSON.stringify(dry.quietLeads));
  const row = dry.quietLeads.would.find((w) => w.sequenceId === QUIET);
  assert(row && row.active === false && row.today === 2 && row.waiting === 0, JSON.stringify(row));
  assert((await quietEnrolled()).length === 0, 'a dry run enrolled someone');
});

await t('the count button shows the same number and names, to the owner only', async () => {
  const anon = await call('previewQuietLeads', { companyId: CO, sequenceId: QUIET });
  assert(anon.error, 'anyone can count');
  const out = await call('previewQuietLeads', { companyId: CO, sequenceId: QUIET }, outsider.token);
  assert(out.error, 'a stranger can count: ' + JSON.stringify(out));
  const j = await call('previewQuietLeads', { companyId: CO, sequenceId: QUIET }, owner.token);
  // Judged by the real clock, so only the counts that do not depend on the
  // day are checked: everyone here was placed relative to the test's Wednesday.
  assert(j.result && j.result.ok && j.result.days === 30 && j.result.windowDays === 14 && j.result.dailyCap === 20, JSON.stringify(j));
  const wrong = await call('previewQuietLeads', { companyId: CO, sequenceId: 'manual-nurture' }, owner.token);
  assert(wrong.error && /Lead goes quiet/.test(wrong.error.message), JSON.stringify(wrong));
  assert((await quietEnrolled()).length === 0, 'counting enrolled someone');
});

await t('while it is paused, the clock takes nobody', async () => {
  const r = await tick(WED_10AM);
  assert(r.ok, JSON.stringify(r));
  await sleep(2500);
  assert((await quietEnrolled()).length === 0, JSON.stringify(await quietEnrolled()));
});

await turnOn(QUIET);

await t('switched on: nobody is written to on a weekend or before 9am', async () => {
  const sat = await tick(SATURDAY);
  const early7 = await tick(WED_7AM);
  assert(sat.ok && early7.ok, JSON.stringify([sat.failedSteps, early7.failedSteps]));
  assert(sat.quietLeads.ran === 0 && early7.quietLeads.ran === 0, JSON.stringify([sat.quietLeads, early7.quietLeads]));
  await sleep(2000);
  assert((await quietEnrolled()).length === 0, JSON.stringify(await quietEnrolled()));
  assert(!(await read(`companies/${CO}/sequences/${QUIET}`)).quietRun, 'a day was claimed without running');
});

await t('on a weekday morning it takes the two leads inside the window, and only them', async () => {
  const r = await tick(WED_10AM);
  assert(r.ok && r.quietLeads.ran === 1 && r.quietLeads.enrolled === 2, JSON.stringify(r.quietLeads));
  assert(JSON.stringify(await quietEnrolled()) === JSON.stringify(['ava', 'finn']), JSON.stringify(await quietEnrolled()));
  assert(await until(() => seqMail('ava@quiet.test').length === 1 && seqMail('finn@quiet.test').length === 1), 'the first note was not sent');
  const m = seqMail('ava@quiet.test')[0];
  assert(m.subject === firstSubject(QUIET), m.subject);
  const sent = JSON.stringify(m);
  assert(sent.includes('Ava,') && !sent.includes('{{'), 'the first name was not merged');
  assert(sent.includes('book-a-call'), 'the link is missing');
  for (const id of ['bea', 'cal', 'dee', 'eli', 'gus', 'hal', 'ivy', 'lou', 'max']) {
    assert(seqMail(`${id}@quiet.test`).length === 0, id + ' was written to');
  }
  const seq = await read(`companies/${CO}/sequences/${QUIET}`);
  assert(seq.quietRun && seq.quietRun.day === '2026-12-09' && seq.quietRun.enrolled === 2, JSON.stringify(seq.quietRun));
});

await t('the closing note waits 30 days, and the note counts as contact', async () => {
  let row;
  assert(await until(async () => { row = one(await enrollmentsOf('ava'), QUIET); return row && row.currentStep === 1; }), 'the first step did not finish');
  const waitDays = (row.nextRunAt.toMillis() - Date.now()) / DAY;
  assert(waitDays > 29.9 && waitDays < 30.1, 'next step in ' + waitDays + ' days');
  const c = await read(`companies/${CO}/contacts/ava`);
  assert(Date.now() - c.lastContactedAt.toMillis() < 5 * 60 * 1000, 'last contacted did not move');
});

await t('it looks once a day: a lead who qualifies later that day waits for tomorrow', async () => {
  await quietContact('jo');
  await sleep(1500);
  const again = await tick(WED_10AM);
  assert(again.quietLeads.ran === 0 && again.quietLeads.enrolled === 0, JSON.stringify(again.quietLeads));
  assert(!(await quietEnrolled()).includes('jo'), 'enrolled on the same day');
  const next = await tick(THU_10AM);
  assert(next.quietLeads.ran === 1 && next.quietLeads.enrolled === 1, JSON.stringify(next.quietLeads));
  assert(JSON.stringify(await quietEnrolled()) === JSON.stringify(['ava', 'finn', 'jo']), JSON.stringify(await quietEnrolled()));
  assert((await enrollmentsOf('ava')).filter((e) => e.sequenceId === QUIET).length === 1, 'enrolled twice');
});

await t('the daily cap holds, longest quiet first, and the rest wait', async () => {
  await write(`companies/${CO}/sequences/${QUIET}`, { dailyCap: 1 });
  await quietContact('kit', { lastContactedAt: ago(33, Date.parse(FRI_10AM)) });
  await quietContact('ned', { lastContactedAt: ago(41, Date.parse(FRI_10AM)) });
  await sleep(1500);
  const r = await tick(FRI_10AM);
  assert(r.quietLeads.enrolled === 1 && r.quietLeads.waiting === 1, JSON.stringify(r.quietLeads));
  const now = await quietEnrolled();
  assert(now.includes('ned') && !now.includes('kit'), JSON.stringify(now));
});

// ── The rest, switched on ─────────────────────────────────────────────────
for (const s of seed.SEQUENCES) await turnOn(s.id);

let sam;
await t('a speaking request is answered at once, with the reply on the owner\'s list', async () => {
  const j = await speakingForm('Sam Rivera', 'sam@event.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('sam@event.test').length > 0), 'no reply was sent');
  const m = seqMail('sam@event.test');
  assert(m.length === 1 && m[0].subject === firstSubject('lead-speaking-request'), JSON.stringify(subjects('sam@event.test')));
  const sent = JSON.stringify(m[0]);
  assert(sent.includes('Sam,') && !sent.includes('{{'), 'the first name was not merged');
  assert(sent.includes('within one business day'), 'the promise is missing');
  sam = await contactByEmail('sam@event.test');
  let tasks;
  assert(await until(async () => { tasks = await tasksFor(sam.id); return tasks.length > 0; }), 'no task was created');
  assert(tasks.length === 1 && tasks[0].assigneeUid === owner.uid, JSON.stringify(tasks.map((x) => [x.title, x.assigneeUid])));
  assert(/^Speaking request from Sam: reply with availability and a recommendation within one business day\.$/.test(tasks[0].title), tasks[0].title);
  const rows = await enrollmentsOf(sam.id);
  assert(rows.length === 1 && one(rows, 'lead-speaking-request').status === 'active', JSON.stringify(rows.map((e) => [e.sequenceId, e.status])));
});

await t('an insurance inquiry with consent gets the Aligned Wealth reply, statement included', async () => {
  const j = await insuranceForm('Ina Cole', 'ina@home.test', true);
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('ina@home.test').length > 0), 'no reply was sent');
  const m = seqMail('ina@home.test');
  assert(m.length === 1 && m[0].subject === firstSubject('client-insurance-inquiry'), JSON.stringify(subjects('ina@home.test')));
  const sent = JSON.stringify(m[0]);
  assert(sent.includes('Licensed Financial Services Professional') && sent.includes('Aligned Wealth'), 'not signed for Aligned Wealth');
  assert(sent.includes('not an application for coverage'), 'the statement is missing');
  assert(!sent.includes('book-a-call'), 'it links to The One Percent booking page');
  const ina = await contactByEmail('ina@home.test');
  let tasks;
  assert(await until(async () => { tasks = await tasksFor(ina.id); return tasks.length > 0; }), 'no task was created');
  assert(/Aligned Wealth client/.test(tasks[0].title), tasks[0].title);
});

await t('without the consent box, the inquiry is saved and nothing is sent', async () => {
  const j = await insuranceForm('Noel Hart', 'noel@home.test', false);
  assert(j.result && j.result.ok, JSON.stringify(j));
  let c;
  assert(await until(async () => { c = await contactByEmail('noel@home.test'); return !!c; }), 'the inquiry was not saved');
  assert(c.tags.includes('Insurance') && !c.tags.includes(seed.TAGS.optIn), JSON.stringify(c.tags));
  await sleep(4000);
  assert((await enrollmentsOf(c.id)).length === 0, 'enrolled without consent');
  assert(seqMail('noel@home.test').length === 0, 'emailed without consent');
});

await t('the investments waitlist never starts the insurance emails', async () => {
  const j = await insuranceForm('Wes Lane', 'wes@home.test', true, 'investments-waitlist');
  assert(j.result && j.result.ok, JSON.stringify(j));
  let c;
  assert(await until(async () => { c = await contactByEmail('wes@home.test'); return !!c; }), 'the signup was not saved');
  await sleep(4000);
  assert((await enrollmentsOf(c.id)).length === 0, 'the waitlist enrolled someone');
  assert(seqMail('wes@home.test').length === 0, 'the waitlist emailed someone');
});

await t('a first purchase starts the welcome a day later, not on top of the receipt', async () => {
  await write(`companies/${CO}/contacts/buyer`, { name: 'Pat Buyer', email: 'pat@buyer.test', stage: 'new', tags: ['Book Reader'], createdAt: new Date() });
  await sleep(1500);
  await write(`companies/${CO}/contacts/buyer`, { stage: 'customer', tags: ['Book Reader', 'Customer'] });
  let row;
  assert(await until(async () => { row = one(await enrollmentsOf('buyer'), 'customer-welcome'); return !!row; }), 'the buyer was not enrolled');
  const waitHours = (row.nextRunAt.toMillis() - Date.now()) / 3600000;
  assert(row.status === 'active' && row.currentStep === 0 && waitHours > 23.5 && waitHours < 24.1, `step ${row.currentStep}, in ${waitHours}h`);
  await sleep(2500);
  assert(seqMail('pat@buyer.test').length === 0, 'the welcome went out at once');
});

await t('a recruit who buys the certification is not welcomed as a customer', async () => {
  await write(`companies/${CO}/contacts/coach`, { name: 'Cory Coach', email: 'cory@coach.test', stage: 'new', tags: ['Recruiting', 'Recruit: 1P Coach'], createdAt: new Date() });
  await sleep(2000);
  await write(`companies/${CO}/contacts/coach`, { tags: ['Recruiting', 'Recruit: 1P Coach', 'Customer'] });
  await sleep(5000);
  assert(!one(await enrollmentsOf('coach'), 'customer-welcome'), 'the recruit was enrolled');
});

// The Audit chase from the lead sequences, so its hand-off can be seen.
await leadSeed.seedInto(adminDb, { companyId: CO, ownerUid: owner.uid, serverTimestamp: stamp });
await turnOn('lead-audit-request');

let lea;
await t('delivering a scorecard ends the Audit chase and starts the follow-up, call first', async () => {
  const j = await call('submitLeadForm', {
    formType: 'alignment-audit', name: 'Lea Brandt', email: 'lea@lead.test',
    fields: { organization: 'Contoso Field Ops', role: 'COO', team_size: '40', situation: 'Three regions, three plans.' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(() => seqMail('lea@lead.test').length === 1), 'the Audit request was not answered');
  lea = await contactByEmail('lea@lead.test');
  await write('auditScorecards/sc-lea', { orgName: 'Contoso Field Ops', contactId: lea.id, contactEmail: 'lea@lead.test', status: 'draft' });
  await sleep(1000);
  await write('auditScorecards/sc-lea', { status: 'delivered', deliveredAt: new Date() });
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(lea.id); return !!one(rows, 'lead-scorecard-delivered'); }), 'the follow-up did not start');
  const chase = one(rows, 'lead-audit-request');
  assert(chase.status === 'stopped' && /superseded by Alignment Audit: After the Scorecard/.test(chase.stoppedReason), `${chase.status}: ${chase.stoppedReason}`);
  let tasks;
  assert(await until(async () => { tasks = await tasksFor(lea.id); return tasks.some((x) => /^Scorecard sent to Lea/.test(x.title)); }), 'no call task');
  assert(tasks.find((x) => /^Scorecard sent to Lea/.test(x.title)).assigneeUid === owner.uid);
  // The first email is two days out.
  let row;
  assert(await until(async () => { row = one(await enrollmentsOf(lea.id), 'lead-scorecard-delivered'); return row.currentStep === 1; }), 'the task step did not finish');
  const waitHours = (row.nextRunAt.toMillis() - Date.now()) / 3600000;
  assert(waitHours > 47.5 && waitHours < 48.1, 'first email in ' + waitHours + 'h');
  assert(seqMail('lea@lead.test').length === 1, JSON.stringify(subjects('lea@lead.test')));
});

await t('reopening and delivering the same scorecard again starts nothing twice', async () => {
  await write('auditScorecards/sc-lea', { status: 'draft' });
  await sleep(1000);
  await write('auditScorecards/sc-lea', { status: 'delivered' });
  await sleep(5000);
  const rows = (await enrollmentsOf(lea.id)).filter((e) => e.sequenceId === 'lead-scorecard-delivered');
  assert(rows.length === 1, 'enrolled ' + rows.length + ' times');
  assert((await tasksFor(lea.id)).filter((x) => /^Scorecard sent to Lea/.test(x.title)).length === 1, 'a second call task');
});

// ── Seeding again ─────────────────────────────────────────────────────────
await t('running the seed again keeps every switch, the owner\'s days and tags, and the owner\'s edits', async () => {
  await write(`companies/${CO}/sequences/${QUIET}`, { trigger: { type: 'went_quiet', value: '45' }, onlyIfTagged: ['Alignment Audit'] });
  const before = await read(`companies/${CO}/sequences/customer-welcome`);
  await write(`companies/${CO}/sequences/customer-welcome`, { steps: before.steps.map((s, i) => (i === 0 ? { ...s, subject: 'Welcome in' } : s)) });
  const report = await runSeed();
  const quiet = await read(`companies/${CO}/sequences/${QUIET}`);
  assert(quiet.trigger.value === '45' && JSON.stringify(quiet.onlyIfTagged) === JSON.stringify(['Alignment Audit']), JSON.stringify([quiet.trigger, quiet.onlyIfTagged]));
  assert((await read(`companies/${CO}/sequences/customer-welcome`)).steps[0].subject === 'Welcome in', 'the edit was overwritten');
  assert(report.find((r) => r.id === 'customer-welcome').action === 'kept your edits', JSON.stringify(report));
  const live = (await list(`companies/${CO}/sequences`)).filter((s) => seed.SEQUENCES.some((x) => x.id === s.id));
  assert(live.length === 5 && live.every((s) => s.active === true), 'a switch was flipped');
});

capture.close();
await adminSdk.app('followup-e2e').delete();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
