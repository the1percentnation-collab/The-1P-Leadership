// The recruiting pipeline and the license renewal reminders, end to end on
// the real emulators.
//
// The shipped seed scripts write the sequences, the shipped Join the Team
// form, contact trigger, Stripe webhook, issueCertification and tick run in
// the Functions emulator, and email goes to a local capture server.
//
//   - A recruit is placed on their track the moment a recruiting tag arrives.
//   - Moving a card ends the recruiting follow-up for the stage they left,
//     starts the sequence for the new stage, and leaves a customer sequence
//     alone. Moving back does not send a stage email twice.
//   - "Not moving forward" ends recruiting follow-up and starts nothing.
//   - Sorting an unsorted recruit hands them to that team's own follow-up.
//   - A move made with "run automations" unticked sends nothing, ever.
//   - Buying the certification and being issued it move the coach along
//     without anyone touching the board. Another course moves nobody.
//   - Renewal reminders send nothing until switched on, then once per mark,
//     with a task for the owner at 7 days, and start over after a renewal.
//
// Run: `npm run e2e:recruiting` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, updateDoc, arrayUnion } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const leadSeed = require(path.join(ROOT, 'scripts', 'seed-lead-sequences.js'));
const stageSeed = require(path.join(ROOT, 'scripts', 'seed-recruit-stage-sequences.js'));
const adminSdk = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
const stripe = require(path.join(ROOT, 'functions', 'node_modules', 'stripe'))('sk_test_fake');
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const WEBHOOK_SECRET = 'whsec_e2e_fake';
// The academy company is whichever one the owner's account belongs to, and
// the owner is named in the functions source. Read from there, not repeated.
const OWNER_ADDRESS = /const OWNER_EMAIL = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'functions', 'index.js'), 'utf8'))[1];
const CO = 'co-academy';
const DAY = 24 * 3600 * 1000;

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
const seqMail = (addr) => mailTo(addr).filter((m) => m.metadata && m.metadata.type === 'sequence');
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

const owner = await account(OWNER_ADDRESS, { role: 'owner' });
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'Anthony Brown Sr.' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], email: { replyTo: 'reply@reply.e2e.test' } });

// The real seeds, through the Admin SDK, into the emulator.
const app = adminSdk.initializeApp({ projectId: PROJECT }, 'recruiting-e2e');
const adminDb = adminSdk.firestore(app);
const stamp = () => adminSdk.firestore.FieldValue.serverTimestamp();
const stage = (id) => stageSeed.SEQUENCES.find((s) => s.id === id);
const stageSubject = (id) => stage(id).steps.find((s) => s.channel === 'email').subject;

const contactByEmail = async (addr) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === addr) || null;
const enrollmentsOf = async (contactId) => (await list(`companies/${CO}/enrollments`)).filter((e) => e.contactId === contactId);
const one = (rows, sequenceId) => rows.find((e) => e.sequenceId === sequenceId);
const timeline = async (contactId) => (await list(`companies/${CO}/contacts/${contactId}/activities`)).map((a) => a.description);
const joinForm = (name, email, roleKey) => call('submitLeadForm', { formType: 'careers', name, email, fields: { role_key: roleKey } });
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : 0);
// What the board does when a card is dropped: the two fields and nothing else.
const moveCard = (id, track, stageId, extra = {}) => patch(`companies/${CO}/contacts/${id}`, { recruitTrack: track, recruitStage: stageId, ...extra });
const placed = (id, track, stageId) => until(async () => {
  const c = await read(`companies/${CO}/contacts/${id}`);
  return !!c && c.recruitTrack === track && c.recruitStage === stageId && c.recruitStageSeen === `${track}:${stageId}`;
});

// ── Seeded paused ─────────────────────────────────────────────────────────
await t('the seed writes all eight stage sequences, paused', async () => {
  await leadSeed.seedInto(adminDb, { companyId: CO, ownerUid: owner.uid, serverTimestamp: stamp });
  const report = await leadSeed.seedInto(adminDb, {
    companyId: CO, ownerUid: owner.uid, serverTimestamp: stamp, sequences: stageSeed.SEQUENCES, seededBy: 'seed-recruit-stage-sequences'
  });
  assert(report.length === 8 && report.every((r) => r.action === 'created'), JSON.stringify(report));
  const live = (await list(`companies/${CO}/sequences`)).filter((s) => s.id.startsWith('stage-'));
  assert(live.length === 8 && live.every((s) => s.active === false), 'a stage sequence was created switched on');
  assert(live.every((s) => s.trigger.type === 'recruit_stage' && s.oncePerContact === true && s.createdBy === owner.uid));
});

let cody;
await t('while everything is paused, a recruit is still placed on the board, and sent nothing', async () => {
  const j = await joinForm('Cody Coach', 'cody@recruit.test', 'coach');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(cody = await contactByEmail('cody@recruit.test'))), 'the recruit was not saved');
  assert(await placed(cody.id, 'coach', 'applied'), 'not placed on the coaching team');
  cody = await read(`companies/${CO}/contacts/${cody.id}`).then((c) => ({ id: cody.id, ...c }));
  assert(ms(cody.recruitStageAt) > Date.now() - 60000, 'no date on the stage');
  assert((await timeline(cody.id)).includes('Entered recruiting: Coaching Team: Applied'), JSON.stringify(await timeline(cody.id)));
  await sleep(3000);
  assert((await enrollmentsOf(cody.id)).length === 0, 'a paused sequence enrolled someone');
  assert(seqMail('cody@recruit.test').length === 0, 'a paused sequence sent mail');
});

// ── Switched on ───────────────────────────────────────────────────────────
for (const s of [...leadSeed.SEQUENCES, ...stageSeed.SEQUENCES]) await write(`companies/${CO}/sequences/${s.id}`, { active: true });
// A customer sequence a recruit may also be in. It is none of recruiting's business.
await write(`companies/${CO}/sequences/customer-care`, {
  name: 'Customer care', active: true, trigger: { type: 'manual', value: null },
  steps: [{ order: 0, channel: 'email', delayHours: 720, subject: 'Checking in', body: 'How is it going?', templateId: null }],
  stopOnReply: true, stopOnBooking: true, stopOnPurchase: false, createdBy: owner.uid
});

let fin;
await t('a financial recruit lands on the Financial Team and gets the intake sequence', async () => {
  const j = await joinForm('Fiona Field', 'fiona@recruit.test', 'life-insurance');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(fin = await contactByEmail('fiona@recruit.test'))), 'the recruit was not saved');
  assert(await placed(fin.id, 'financial', 'applied'), 'not placed on the financial team');
  assert(await until(async () => { const e = one(await enrollmentsOf(fin.id), 'recruit-financial'); return !!e && e.status === 'active'; }), 'the intake sequence did not start');
  assert(await until(() => subjects('fiona@recruit.test').includes('Your inquiry about the financial team')), 'no intake email');
  await write(`companies/${CO}/enrollments/care-${fin.id}`, {
    sequenceId: 'customer-care', contactId: fin.id, status: 'active', currentStep: 0,
    nextRunAt: new Date(Date.now() + 30 * DAY), enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date()
  });
});

await t('moving the card to Interviewed ends the intake chase and starts the stage follow-up', async () => {
  const before = ms((await read(`companies/${CO}/contacts/${fin.id}`)).recruitStageAt);
  await sleep(1100);
  await moveCard(fin.id, 'financial', 'interviewed');
  assert(await placed(fin.id, 'financial', 'interviewed'), 'the move was not taken up');
  const subject = stageSubject('stage-financial-interviewed');
  assert(await until(() => subjects('fiona@recruit.test').includes(subject)), 'no stage email');
  const sent = seqMail('fiona@recruit.test').find((m) => m.subject === subject);
  assert((sent.text_body || '').includes(leadSeed.RECRUIT_DISCLOSURE), 'the disclosure is missing');
  const rows = await enrollmentsOf(fin.id);
  assert(one(rows, 'recruit-financial').status === 'stopped' && /^recruiting: /.test(one(rows, 'recruit-financial').stoppedReason), JSON.stringify(one(rows, 'recruit-financial')));
  assert(one(rows, 'stage-financial-interviewed').status === 'active', 'the stage sequence is not running');
  assert(one(rows, 'customer-care').status === 'active', 'a customer sequence was stopped by a recruiting move');
  const c = await read(`companies/${CO}/contacts/${fin.id}`);
  assert(ms(c.recruitStageAt) > before, 'the stage date did not move');
  assert((await timeline(fin.id)).includes('Recruiting: moved to Financial Team: Interviewed'), JSON.stringify(await timeline(fin.id)));
});

await t('the next move ends that follow-up and starts the next; going back sends nothing twice', async () => {
  await moveCard(fin.id, 'financial', 'pre_licensing');
  assert(await placed(fin.id, 'financial', 'pre_licensing'));
  assert(await until(() => subjects('fiona@recruit.test').includes(stageSubject('stage-financial-pre-licensing'))), 'no pre-licensing email');
  let rows = await enrollmentsOf(fin.id);
  assert(one(rows, 'stage-financial-interviewed').status === 'stopped', 'the interview follow-up kept running');
  assert(one(rows, 'stage-financial-pre-licensing').status === 'active');

  await moveCard(fin.id, 'financial', 'interviewed');
  assert(await placed(fin.id, 'financial', 'interviewed'));
  await sleep(4000);
  rows = await enrollmentsOf(fin.id);
  assert(one(rows, 'stage-financial-pre-licensing').status === 'stopped', 'the stage they left kept running');
  assert(rows.filter((e) => e.sequenceId === 'stage-financial-interviewed').length === 1, 'enrolled in the interview follow-up a second time');
  const thanks = subjects('fiona@recruit.test').filter((s) => s === stageSubject('stage-financial-interviewed'));
  assert(thanks.length === 1, `the interview email went out ${thanks.length} times`);
});

await t('"Not moving forward" ends recruiting follow-up, starts nothing, and keeps the customer sequence', async () => {
  // Field training: one email now, then a task for the owner two weeks out,
  // so the follow-up is still running when the card is closed.
  await moveCard(fin.id, 'financial', 'field_training');
  assert(await placed(fin.id, 'financial', 'field_training'));
  assert(await until(() => subjects('fiona@recruit.test').includes(stageSubject('stage-financial-field-training'))), 'no field training email');
  assert(await until(async () => { const e = one(await enrollmentsOf(fin.id), 'stage-financial-field-training'); return !!e && e.status === 'active' && e.currentStep === 1; }), 'the field training follow-up is not waiting on its task');
  const settled = seqMail('fiona@recruit.test').length;

  await moveCard(fin.id, 'financial', 'closed');
  assert(await placed(fin.id, 'financial', 'closed'));
  assert(await until(async () => one(await enrollmentsOf(fin.id), 'stage-financial-field-training').status === 'stopped'), 'follow-up kept running after closing');
  await sleep(3000);
  const rows = await enrollmentsOf(fin.id);
  const running = rows.filter((e) => e.status === 'active').map((e) => e.sequenceId);
  assert(JSON.stringify(running) === JSON.stringify(['customer-care']), `still running: ${running}`);
  assert(seqMail('fiona@recruit.test').length === settled, 'closing a recruit sent an email');
});

let nia;
await t('sorting an unsorted recruit hands them to that team\'s own follow-up', async () => {
  const j = await joinForm('Nia Notsure', 'nia@recruit.test', 'not-sure');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(nia = await contactByEmail('nia@recruit.test'))), 'the recruit was not saved');
  assert(await placed(nia.id, 'unsorted', 'applied'), 'not placed as unsorted');
  assert(await until(async () => { const e = one(await enrollmentsOf(nia.id), 'recruit-not-sure'); return !!e && e.status === 'active'; }), 'the not-sure sequence did not start');

  // What "Sort into a team" on the board writes (sortRecruit in crm.js).
  await patch(`companies/${CO}/contacts/${nia.id}`, { tags: arrayUnion('Recruiting', 'Recruit: 1P Coach'), recruitTrack: 'coach', recruitStage: 'applied' });
  assert(await placed(nia.id, 'coach', 'applied'), 'not moved to the coaching team');
  assert(await until(async () => { const e = one(await enrollmentsOf(nia.id), 'recruit-coach'); return !!e && e.status === 'active'; }), 'the coach intake did not start');
  const rows = await enrollmentsOf(nia.id);
  assert(one(rows, 'recruit-not-sure').status === 'stopped', 'the not-sure sequence kept running');
  assert(await until(() => subjects('nia@recruit.test').includes('Your 1P Coach inquiry')), 'no coach intake email');
  await sleep(3000);
  assert(one(await enrollmentsOf(nia.id), 'recruit-coach').status === 'active', 'the coach intake was stopped by its own hand-off');
  assert(subjects('nia@recruit.test').filter((s) => s === 'Your 1P Coach inquiry').length === 1, 'the intake email went out twice');
});

await t('a role tag alone sorts them too (added on the contact card)', async () => {
  await write(`companies/${CO}/contacts/tag-only`, {
    name: 'Tara Tagged', email: 'tara@recruit.test', stage: 'new', tags: ['Indeed applicant', 'Recruiting'], ownerUid: null,
    createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date()
  });
  assert(await placed('tag-only', 'unsorted', 'applied'), 'an Indeed applicant was not placed');
  await patch(`companies/${CO}/contacts/tag-only`, { tags: arrayUnion('Recruit: Life Insurance', 'Aligned Wealth: Recruit') });
  assert(await placed('tag-only', 'financial', 'applied'), 'the role tag did not sort them');
});

await t('a move made with automations switched off sends nothing, then or later', async () => {
  await write(`companies/${CO}/contacts/bulk`, {
    name: 'Bo Bulk', email: 'bo@recruit.test', stage: 'new', tags: [], ownerUid: null,
    recruitTrack: 'financial', recruitStage: 'applied',
    createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date()
  });
  assert(await placed('bulk', 'financial', 'applied'));
  // The assistant's bulk path: the change and the flag in one write, then the flag cleared.
  await moveCard('bulk', 'financial', 'exam_scheduled', { _automationSuppressed: true });
  await patch(`companies/${CO}/contacts/bulk`, { _automationSuppressed: false });
  assert(await placed('bulk', 'financial', 'exam_scheduled'), 'the stage was not taken up');
  await sleep(4000);
  assert((await enrollmentsOf('bulk')).length === 0, 'a suppressed move started a sequence');
  assert(seqMail('bo@recruit.test').length === 0, 'a suppressed move sent mail');
  assert((await timeline('bulk')).includes('Recruiting: moved to Financial Team: Exam scheduled'), 'the move is missing from the timeline');
});

await t('filing a recruit who was already in the CRM starts nothing; their next move is an ordinary move', async () => {
  // A sequence waiting on the very stage they are filed at, switched on.
  await write(`companies/${CO}/sequences/on-applied`, {
    name: 'On applied', active: true, trigger: { type: 'recruit_stage', value: 'coach:applied' },
    steps: [{ order: 0, channel: 'email', delayHours: 0, subject: 'Applied note', body: 'Hi {{firstName}}', templateId: null }],
    stopOnReply: true, stopOnBooking: false, stopOnPurchase: false, oncePerContact: true, createdBy: owner.uid
  });
  // The control: someone who arrives on the board the ordinary way does get it.
  await write(`companies/${CO}/contacts/fresh`, {
    name: 'Fresh Recruit', email: 'fresh@recruit.test', stage: 'new', tags: [], ownerUid: null,
    recruitTrack: 'coach', recruitStage: 'applied',
    createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date()
  });
  assert(await until(async () => subjects('fresh@recruit.test').includes('Applied note')), 'the control never ran, so this test proves nothing');

  const then = new Date(Date.now() - 40 * DAY);
  await write(`companies/${CO}/contacts/old`, {
    name: 'Earlier Recruit', email: 'earlier@recruit.test', stage: 'new', tags: [], ownerUid: null,
    createdAt: then, updatedAt: then, lastActivityAt: then
  });
  await sleep(1500);
  // Exactly what "Place them on the board" writes (placeExistingRecruits).
  await patch(`companies/${CO}/contacts/old`, {
    recruitTrack: 'coach', recruitStage: 'applied', recruitStageSeen: 'coach:applied', recruitStageAt: then
  });
  await sleep(4000);
  const filed = await read(`companies/${CO}/contacts/old`);
  assert(filed.recruitTrack === 'coach' && filed.recruitStage === 'applied');
  assert(Math.abs(ms(filed.recruitStageAt) - then.getTime()) < 1000, 'the filed date was replaced');
  assert((await enrollmentsOf('old')).length === 0, 'filing started a sequence');
  assert(seqMail('earlier@recruit.test').length === 0, 'filing sent mail');
  assert(!(await timeline('old')).some((d) => /recruiting/i.test(d)), JSON.stringify(await timeline('old')));

  await moveCard('old', 'coach', 'interviewed');
  assert(await placed('old', 'coach', 'interviewed'));
  assert(await until(async () => subjects('earlier@recruit.test').includes(stageSubject('stage-coach-interviewed'))), 'their next move did not start its follow-up');
  assert((await timeline('old')).includes('Recruiting: moved to Coaching Team: Interviewed'));
  assert(!subjects('earlier@recruit.test').includes('Applied note'));
  await write(`companies/${CO}/sequences/on-applied`, { active: false });
});

// ── Automatic moves ───────────────────────────────────────────────────────
await write('courses/1p-clc', { title: '1P Certified Life Coach', status: 'live' });
await write('courses/icant', { title: 'The I Can\'t Course', status: 'live' });
const quinn = await account('quinn@coach.test');
await write(`users/${quinn.uid}`, { email: 'quinn@coach.test', displayName: 'Quinn Coach', role: 'user', enrolledCourseSlugs: ['1p-clc'] });
const reed = await account('reed@reader.test');
await write(`users/${reed.uid}`, { email: 'reed@reader.test', displayName: 'Reed Reader', role: 'user' });

function checkoutEvent({ id, uid, email: addr, amount, courseSlug }) {
  const session = {
    id, object: 'checkout.session', mode: 'payment', payment_status: 'paid',
    amount_total: amount, currency: 'usd', client_reference_id: uid,
    customer_details: { email: addr, name: 'Name On Card' }, customer_email: addr,
    metadata: { courseSlug, uid, grantsBooks: '' }
  };
  return { id: `evt_${id}`, object: 'event', type: 'checkout.session.completed', api_version: '2024-06-20', created: Math.floor(Date.now() / 1000), livemode: false, data: { object: session } };
}
async function post(event) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(`${FN}/stripeWebhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': header }, body: payload });
  return r.status;
}

let quinnContact;
await t('buying the certification puts the buyer on the Coaching Team, in certification', async () => {
  assert(await post(checkoutEvent({ id: 'cs_quinn', uid: quinn.uid, email: 'quinn@coach.test', amount: 349700, courseSlug: '1p-clc' })) === 200, 'the webhook refused the event');
  assert(await until(async () => { quinnContact = await contactByEmail('quinn@coach.test'); return !!quinnContact && quinnContact.recruitStageSeen === 'coach:certifying'; }), `not moved: ${JSON.stringify(quinnContact && [quinnContact.recruitTrack, quinnContact.recruitStage])}`);
  assert(quinnContact.stage === 'customer' && quinnContact.tags.includes('Customer'), 'the purchase itself was lost');
  assert(!quinnContact.tags.some((x) => /^Recruit/.test(x)), 'a buyer was given a recruiting tag, which would start the intake emails');
  assert(await until(async () => { const e = one(await enrollmentsOf(quinnContact.id), 'stage-coach-certifying'); return !!e && e.status === 'active'; }), 'the certification follow-up did not start');
  const e = one(await enrollmentsOf(quinnContact.id), 'stage-coach-certifying');
  assert(ms(e.nextRunAt) > Date.now() + 6 * DAY, 'the first note is not a week out');
  assert(!subjects('quinn@coach.test').includes(stageSubject('stage-coach-certifying')), 'the week-one note went out on the day of purchase');
});

await t('buying any other course moves nobody onto the board', async () => {
  assert(await post(checkoutEvent({ id: 'cs_reed', uid: reed.uid, email: 'reed@reader.test', amount: 19700, courseSlug: 'icant' })) === 200, 'the webhook refused the event');
  let c;
  assert(await until(async () => { c = await contactByEmail('reed@reader.test'); return !!c && c.stage === 'customer'; }), 'the purchase was not recorded');
  await sleep(3000);
  c = await contactByEmail('reed@reader.test');
  assert(!c.recruitTrack && !c.recruitStage, `a course buyer was put on the board: ${c.recruitTrack}`);
});

const certId = `${quinn.uid}_1p-clc`;
await t('issuing the certification moves the coach to Certified and tells them what is live', async () => {
  await write('courses/1p-clc/modules/1', { title: 'Module 1', published: true });
  await write(`users/${quinn.uid}/progress/1p-clc__m1`, { completed: true });
  await write(`users/${quinn.uid}/coachingHours/h1`, { minutes: 25 * 60, status: 'approved', reviewedAt: new Date(Date.now() - DAY) });
  await write(`users/${quinn.uid}/capstone/c1`, { status: 'approved', courseSlug: '1p-clc' });
  await write(`users/${quinn.uid}/examAttempts/a1`, { courseSlug: '1p-clc', passed: true });
  const r = await call('issueCertification', { uid: quinn.uid, slug: '1p-clc' }, owner.token);
  assert(r.result && r.result.ok, JSON.stringify(r));
  assert(await placed(quinnContact.id, 'coach', 'certified'), 'not moved to Certified');
  const subject = stageSubject('stage-coach-certified');
  assert(await until(() => subjects('quinn@coach.test').includes(subject)), 'no certified email');
  const rows = await enrollmentsOf(quinnContact.id);
  assert(one(rows, 'stage-coach-certifying').status === 'stopped', 'the in-certification follow-up kept running');
  // The task is the step after the email, written a moment later.
  let tasks = [];
  assert(await until(async () => {
    tasks = (await list(`companies/${CO}/tasks`)).filter((x) => x.contactId === quinnContact.id);
    return tasks.some((x) => /is certified\. Book the delivery-team conversation/.test(x.title) && x.assigneeUid === owner.uid);
  }), JSON.stringify(tasks.map((x) => x.title)));
});

// ── License renewal reminders ─────────────────────────────────────────────
// Reminders go out in business hours. Pick a zone where it is the middle of
// the day right now, so the test means the same thing at any hour.
const ZONES = ['America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo', 'Asia/Kolkata', 'Australia/Sydney', 'Pacific/Honolulu', 'America/Sao_Paulo', 'Asia/Dubai', 'Pacific/Auckland'];
const hourIn = (tz) => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24;
const DAY_TZ = ZONES.find((z) => hourIn(z) >= 10 && hourIn(z) <= 15);
const NIGHT_TZ = ZONES.find((z) => hourIn(z) >= 20 || hourIn(z) <= 5);
const licenseMail = () => mailTo('quinn@coach.test').filter((m) => /Practitioner License/.test(m.subject || ''));
const expiresIn = (days) => patch(`certifications/${certId}`, { licenseExpiresAt: new Date(Date.now() + days * DAY + 60000) });

await t('with the switch off, a coach 29 days from expiry is sent nothing; a dry run names them', async () => {
  assert(DAY_TZ && NIGHT_TZ, 'no daytime or night zone found');
  await write('config/certification', { licenseReminderTimeZone: DAY_TZ });
  await write(`users/${quinn.uid}/coachingHours/h2`, { minutes: 150, status: 'approved', reviewedAt: new Date(Date.now() + 60000) });
  await expiresIn(29);
  const live = await tick();
  assert(live.licenseReminders && live.licenseReminders.on === false && live.licenseReminders.email === 0, JSON.stringify(live.licenseReminders));
  assert(licenseMail().length === 0, 'a reminder went out with the switch off');
  const dry = await tick(true);
  assert(dry.licenseReminders.wouldRemind.some((w) => w.id === certId && w.mark === '30'), JSON.stringify(dry.licenseReminders));
  assert(!(await read(`certifications/${certId}`)).licenseReminders, 'a dry run claimed the reminder');
});

await t('only an admin can switch reminders on', async () => {
  const no = await call('licenseReminderSettings', { on: true }, quinn.token);
  assert(no.error && no.error.status === 'PERMISSION_DENIED', JSON.stringify(no));
  assert((await read('config/certification')).licenseReminders !== true, 'a member switched it on');
  const yes = await call('licenseReminderSettings', { on: true }, owner.token);
  assert(yes.result && yes.result.on === true, JSON.stringify(yes));
  assert(yes.result.dueNow.some((w) => w.id === certId) && yes.result.licenses.some((l) => l.id === certId && l.name === 'Quinn Coach' && l.dueNow === '30'), JSON.stringify(yes.result));
});

await t('outside business hours the reminder waits', async () => {
  await write('config/certification', { licenseReminderTimeZone: NIGHT_TZ });
  const r = await tick();
  assert(r.licenseReminders.waiting && r.licenseReminders.email === 0, JSON.stringify(r.licenseReminders));
  assert(licenseMail().length === 0, 'a reminder went out at night');
  await write('config/certification', { licenseReminderTimeZone: DAY_TZ });
});

await t('switched on, the 30-day reminder goes out once, with their progress, and lands on the CRM timeline', async () => {
  const first = await tick();
  assert(first.licenseReminders.email === 1 && first.licenseReminders.tasks === 0, JSON.stringify(first.licenseReminders));
  const sent = licenseMail();
  assert(sent.length === 1 && /due for renewal in (29|30) days/.test(sent[0].subject), JSON.stringify(sent.map((m) => m.subject)));
  const text = sent[0].text_body || '';
  assert(/Hi Quinn,/.test(text) && /Coaching hours: 2 of 10 approved/.test(text) && /Continuing education: 0 of 10 credits/.test(text) && /\$597/.test(text), text);
  assert(/affiliate\.html/.test(text) && /courses\.html\?course=1p-clc/.test(text), 'the links are missing');
  const cert = await read(`certifications/${certId}`);
  assert(JSON.stringify(cert.licenseReminders.sent) === '["30"]', JSON.stringify(cert.licenseReminders));
  const notes = await list(`users/${quinn.uid}/notifications`);
  assert(notes.some((n) => n.type === 'license_renewal' && n.link === '/affiliate.html'), JSON.stringify(notes.map((n) => n.type)));
  assert((await timeline(quinnContact.id)).some((d) => /^License expires in (29|30) days .* Hours 2\/10, CE 0\/10\. Reminder emailed\.$/.test(d)), JSON.stringify(await timeline(quinnContact.id)));
  const second = await tick();
  assert(second.licenseReminders.email === 0 && second.licenseReminders.due === 0, JSON.stringify(second.licenseReminders));
  assert(licenseMail().length === 1, 'the reminder went out twice');
});

await t('at 7 days the owner gets a task as well', async () => {
  await expiresIn(5);
  // The date did not change by a renewal here, so carry the record forward the way time would.
  const exp = ms((await read(`certifications/${certId}`)).licenseExpiresAt);
  await write(`certifications/${certId}`, { licenseReminders: { forExpiry: exp, sent: ['30'] } });
  const r = await tick();
  assert(r.licenseReminders.email === 1 && r.licenseReminders.tasks === 1, JSON.stringify(r.licenseReminders));
  assert(licenseMail().some((m) => /due for renewal in [56] days/.test(m.subject)), JSON.stringify(licenseMail().map((m) => m.subject)));
  const tasks = (await list(`companies/${CO}/tasks`)).filter((x) => x.contactId === quinnContact.id && x.createdBy === 'licensing');
  assert(tasks.length === 1 && tasks[0].priority === 'high' && /^Quinn Coach: License expires in [56] days/.test(tasks[0].title), JSON.stringify(tasks));
  assert(/Hours or credits are still short/.test(tasks[0].description), tasks[0].description);
});

await t('a renewal starts a fresh set: quiet for a year, then the 60-day note again', async () => {
  const before = licenseMail().length;
  await expiresIn(370);
  let r = await tick();
  assert(r.licenseReminders.due === 0 && licenseMail().length === before, 'a renewed coach was reminded');
  await expiresIn(58);
  r = await tick();
  assert(r.licenseReminders.email === 1, JSON.stringify(r.licenseReminders));
  const cert = await read(`certifications/${certId}`);
  assert(JSON.stringify(cert.licenseReminders.sent) === '["60"]', `the old year's marks carried over: ${JSON.stringify(cert.licenseReminders)}`);
});

await t('the tick still reports every step, with none failed', async () => {
  const r = await tick();
  assert(r.ok === true && !r.failedSteps, JSON.stringify(r.failedSteps));
  assert(r.licenses && r.licenseReminders && r.sequences && r.campaigns, 'a step is missing from the summary');
});

capture.close();
await adminSdk.app('recruiting-e2e').delete();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
