// Going live, end to end on the real emulators: the test send, the readiness
// report, results from real enrollments, and the Team Focus Tax sequence.
//
// The shipped seed writes the sequences, the shipped callables and triggers
// run in the Functions emulator, and email goes to a local capture server
// that also records anything else the functions try to send.
//
//   - A test of a paused sequence reaches the admin who asked and nobody
//     else, every copy marked [TEST], and leaves nothing behind: no
//     enrollment, no task, no contact, no change to the sequence.
//   - A text step arrives as an email. No text message is sent.
//   - Someone who is not an admin of the company gets nothing.
//   - The readiness report tells a clock that never ran from one that just
//     did, and never returns a token.
//   - A team Focus Tax report starts its sequence only when it is on, only in
//     team mode, once, and an Audit request takes over from it.
//   - The results arithmetic reads the outcomes the engine really wrote.
//
// Run: `npm run e2e:golive` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';
import { loadPure } from './_load-pure.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const leadSeed = require(path.join(ROOT, 'scripts', 'seed-lead-sequences.js'));
const adminSdk = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
const { sequenceResults, resultsLine, readinessChecks } = await loadPure('sequence-results-core.js');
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
  for (let i = 0; i < tries; i++) {
    // A read that comes back momentarily empty makes a check throw on a
    // missing row. That is "not yet", not a failure: ask again.
    try { if (await check()) return true; } catch (e) { /* not yet */ }
    await sleep(gap);
  }
  return false;
}

// ── What the functions think is the email and text provider ───────────────
const emails = [];
const otherSends = [];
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
    // A text message, or anything else, would land here.
    if (req.method === 'POST') otherSends.push(req.url);
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));
const ofType = (type) => emails.filter((m) => m.metadata && m.metadata.type === type);
const toList = (m) => JSON.stringify(m.to);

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
async function tick() {
  const r = await fetch(`${FN}/runAutomationTick`, { method: 'POST', headers: { 'X-Tick-Secret': TICK_SECRET } });
  return r.json();
}

const owner = await account(OWNER_ADDRESS, { role: 'owner' });
const outsider = await account('outsider@elsewhere.test');
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'Anthony Brown Sr.' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], email: { replyTo: 'reply@reply.e2e.test' } });

// The real seed, through the Admin SDK, into the emulator.
const app = adminSdk.initializeApp({ projectId: PROJECT }, 'golive-e2e');
const adminDb = adminSdk.firestore(app);
const stamp = () => adminSdk.firestore.FieldValue.serverTimestamp();
await leadSeed.seedInto(adminDb, { companyId: CO, ownerUid: owner.uid, serverTimestamp: stamp });

const DAY = 24 * 3600 * 1000;
const byId = (id) => leadSeed.SEQUENCES.find((s) => s.id === id);
const turnOn = (id) => write(`companies/${CO}/sequences/${id}`, { active: true });
const contactByEmail = async (addr) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === addr) || null;
const enrollmentsOf = async (contactId) => (await list(`companies/${CO}/enrollments`)).filter((e) => e.contactId === contactId);
const one = (rows, sequenceId) => rows.find((e) => e.sequenceId === sequenceId);
const tasksFor = async (contactId) => (await list(`companies/${CO}/tasks`)).filter((x) => x.contactId === contactId);
const focusTax = (name, email, mode) => call('submitLeadForm', {
  formType: 'focus-tax', name, email, consent: false,
  fields: {
    mode, hoursPerWeek: '45', interruptionsPerDay: '6', switchesPerDay: '3', meetingHoursPerWeek: '10', planning: 'sometimes',
    ...(mode === 'team' ? { teamSize: '12', avgSalary: '80000' } : { income: '120000' })
  }
});
const auditForm = (name, email) => call('submitLeadForm', {
  formType: 'alignment-audit', name, email,
  fields: { organization: 'Northwind Sales', role: 'VP of Sales', team_size: '12', situation: 'Two teams, two sets of priorities.' }
});
const AUDIT = 'lead-audit-request';
const TEAM = 'lead-team-focus-tax';

// ── The test send ─────────────────────────────────────────────────────────
let before;
await t('a test of a paused sequence sends every email to the admin who asked, in order, marked [TEST]', async () => {
  before = await read(`companies/${CO}/sequences/${AUDIT}`);
  assert(before.active === false, 'the sequence should still be paused');
  const j = await call('sendSequenceTest', { companyId: CO, sequenceId: AUDIT }, owner.token);
  const r = j.result;
  assert(r && r.ok, JSON.stringify(j));
  const seq = byId(AUDIT);
  const mailSteps = seq.steps.filter((s) => s.channel === 'email');
  assert(r.sent === mailSteps.length && r.of === seq.steps.length, JSON.stringify(r));
  assert(r.to === OWNER_ADDRESS.toLowerCase(), 'sent to ' + r.to);
  const sent = ofType('sequence-test');
  assert(sent.length === mailSteps.length, 'captured ' + sent.length);
  assert(sent.every((m) => toList(m).includes(OWNER_ADDRESS) && m.to.length === 1 && !m.cc && !m.bcc), 'a test went somewhere else');
  // In order, each subject carrying its place in the sequence and the real subject.
  sent.forEach((m, i) => {
    assert(/^\[TEST \d of 4 · (Right away|Day \d+)\] /.test(m.subject), m.subject);
    assert(m.subject.endsWith(mailSteps[i].subject), m.subject);
  });
  assert(sent[0].subject.startsWith('[TEST 1 of 4 · Right away]'), sent[0].subject);
  assert(sent[2].subject.startsWith('[TEST 4 of 4 · Day 7]'), sent[2].subject);
});

await t('each copy says what it is, and reads with the admin\'s own first name', async () => {
  const sent = ofType('sequence-test');
  sent.forEach((m) => {
    assert(/^Test copy\. Step \d of 4 in "Alignment Audit: Request to Booked"\./.test(m.text_body), m.text_body.slice(0, 120));
    assert(/Only you received this test\./.test(m.text_body) && /Only you received this test\./.test(m.html_body));
    assert(!/\{\{/.test(m.text_body) && !/\{\{/.test(m.subject), 'a merge field was left unfilled');
    assert(/\nAnthony,\n/.test(m.text_body), 'the first name was not merged');
  });
  // The copy itself is the shipped copy, whole.
  assert(sent[0].text_body.includes(byId(AUDIT).steps[0].body.replace(/\{\{firstName\}\}/g, 'Anthony')), 'the body was altered');
});

await t('the task step is reported, not created', async () => {
  const j = await call('sendSequenceTest', { companyId: CO, sequenceId: AUDIT }, owner.token);
  assert(j.result.tasks.length === 1 && j.result.tasks[0].n === 2 && j.result.tasks[0].when === 'Day 1', JSON.stringify(j.result.tasks));
  assert(/Anthony/.test(j.result.tasks[0].text) && !/\{\{/.test(j.result.tasks[0].text), j.result.tasks[0].text);
  await sleep(2500);
  assert((await list(`companies/${CO}/tasks`)).length === 0, 'a task was created');
});

await t('it leaves nothing behind: no enrollment, contact or activity, and the sequence is untouched', async () => {
  assert((await list(`companies/${CO}/enrollments`)).length === 0, 'someone was enrolled');
  assert((await list(`companies/${CO}/contacts`)).length === 0, 'a contact was created');
  const after = await read(`companies/${CO}/sequences/${AUDIT}`);
  assert(after.active === false, 'the test switched the sequence on');
  assert(JSON.stringify(after) === JSON.stringify(before), 'the sequence document changed');
  assert(ofType('sequence').length === 0, 'a real sequence email went out');
});

await t('a text step arrives as an email, a template step uses the template, and no text is sent', async () => {
  await write(`companies/${CO}/messageTemplates/tpl-1`, { channel: 'email', subject: 'From the template, {{firstName}}', body: 'Template body for {{firstName}}.' });
  await write(`companies/${CO}/sequences/custom-mixed`, {
    name: 'Mixed', active: false, trigger: { type: 'manual', value: null }, createdBy: owner.uid,
    steps: [
      { order: 0, channel: 'sms', delayHours: 0, subject: null, body: 'Hi {{firstName}}, a quick text.', templateId: null },
      { order: 1, channel: 'email', delayHours: 48, subject: 'Inline subject', body: 'Inline body.', templateId: 'tpl-1' },
      { order: 2, channel: 'email', delayHours: 24, subject: 'Empty', body: '', templateId: null }
    ]
  });
  const at = ofType('sequence-test').length;
  const j = await call('sendSequenceTest', { companyId: CO, sequenceId: 'custom-mixed' }, owner.token);
  assert(j.result && j.result.sent === 2, JSON.stringify(j));
  assert(JSON.stringify(j.result.skipped) === JSON.stringify([{ n: 3, reason: 'no message' }]), JSON.stringify(j.result.skipped));
  const [text, mail] = ofType('sequence-test').slice(at);
  assert(text.subject === '[TEST 1 of 3 · Right away] Text message', text.subject);
  assert(/as a text message\. Only you received this test\./.test(text.text_body) && /Hi Anthony, a quick text\./.test(text.text_body), text.text_body);
  assert(mail.subject === '[TEST 2 of 3 · Day 2] From the template, Anthony', mail.subject);
  assert(/Template body for Anthony\./.test(mail.text_body) && !/Inline body/.test(mail.text_body), 'the template was not used');
  assert(otherSends.length === 0, 'something other than email was sent: ' + otherSends.join(', '));
});

await t('nobody else can send one: not a stranger, not a signed-out visitor', async () => {
  const at = emails.length;
  const stranger = await call('sendSequenceTest', { companyId: CO, sequenceId: AUDIT }, outsider.token);
  assert(stranger.error && stranger.error.status === 'PERMISSION_DENIED', JSON.stringify(stranger));
  const anon = await call('sendSequenceTest', { companyId: CO, sequenceId: AUDIT });
  assert(anon.error && ['UNAUTHENTICATED', 'PERMISSION_DENIED'].includes(anon.error.status), JSON.stringify(anon));
  assert(emails.length === at, 'mail went out for someone who is not an admin');
});

await t('a sequence that is missing, or holds only tasks, says so and sends nothing', async () => {
  const at = emails.length;
  const missing = await call('sendSequenceTest', { companyId: CO, sequenceId: 'no-such-sequence' }, owner.token);
  assert(missing.error && missing.error.status === 'NOT_FOUND', JSON.stringify(missing));
  await write(`companies/${CO}/sequences/custom-tasks`, {
    name: 'Tasks only', active: false, trigger: { type: 'manual', value: null },
    steps: [{ order: 0, channel: 'task', delayHours: 0, subject: null, body: 'Call them.', templateId: null }]
  });
  const tasksOnly = await call('sendSequenceTest', { companyId: CO, sequenceId: 'custom-tasks' }, owner.token);
  assert(tasksOnly.error && tasksOnly.error.status === 'FAILED_PRECONDITION' && /only task steps/.test(tasksOnly.error.message), JSON.stringify(tasksOnly));
  const unsaved = await call('sendSequenceTest', { companyId: CO, sequenceId: '' }, owner.token);
  assert(unsaved.error && unsaved.error.status === 'INVALID_ARGUMENT', JSON.stringify(unsaved));
  assert(emails.length === at, 'mail went out');
});

// ── The readiness report ──────────────────────────────────────────────────
await t('before the clock has run, the report says so, and the list asks for it to be fixed', async () => {
  const j = await call('getSequenceReadiness', { companyId: CO }, owner.token);
  const f = j.result;
  assert(f && f.clock, JSON.stringify(j));
  assert(f.clock.lastFinishedAt === null && f.clock.running === false, JSON.stringify(f.clock));
  assert(f.email.ready === true && f.email.replyToSet === true && f.email.replyTo === 'reply@reply.e2e.test', JSON.stringify(f.email));
  assert(f.calendar.connected === false, JSON.stringify(f.calendar));
  const res = readinessChecks(f, await list(`companies/${CO}/sequences`));
  const state = Object.fromEntries(res.items.map((i) => [i.id, i.state]));
  assert(state.clock === 'fix' && state.email === 'ok' && state.replyTo === 'ok' && state.calendar === 'fix', JSON.stringify(state));
  assert(res.ready === false);
});

await t('after one turn of the clock and a connected calendar, it reads as ready, and no token comes back', async () => {
  const ticked = await tick();
  assert(ticked && ticked.ok, JSON.stringify(ticked));
  await write(`companies/${CO}/private/googleOAuth`, { refreshToken: 'e2e-refresh-token-do-not-return', accessToken: 'ya29.e2e' });
  const j = await call('getSequenceReadiness', { companyId: CO }, owner.token);
  const f = j.result;
  assert(f.clock.running === true && f.clock.minutesAgo <= 1 && f.clock.lastOk === true, JSON.stringify(f.clock));
  assert(f.calendar.connected === true, JSON.stringify(f.calendar));
  assert(!/e2e-refresh-token|ya29/.test(JSON.stringify(j)), 'a token was returned');
  // The seeded sequences have no text step, so texts are not on the list.
  const res = readinessChecks(f, (await list(`companies/${CO}/sequences`)).filter((s) => leadSeed.SEQUENCES.some((x) => x.id === s.id)));
  assert(res.ready === true && res.fixes === 0, JSON.stringify(res.items));
  assert(!res.items.some((i) => i.id === 'sms'));
});

await t('the report is for admins of that company only', async () => {
  const stranger = await call('getSequenceReadiness', { companyId: CO }, outsider.token);
  assert(stranger.error && stranger.error.status === 'PERMISSION_DENIED', JSON.stringify(stranger));
  const anon = await call('getSequenceReadiness', { companyId: CO });
  assert(anon.error, JSON.stringify(anon));
});

// ── Team Focus Tax ────────────────────────────────────────────────────────
await t('while it is paused, a team report is sent as before and starts nothing', async () => {
  const j = await focusTax('Early Erin', 'erin@team.test', 'team');
  assert(j.result && j.result.ok, JSON.stringify(j));
  let c;
  assert(await until(async () => { c = await contactByEmail('erin@team.test'); return !!c; }), 'the lead was not saved');
  assert((c.tags || []).includes(leadSeed.TAGS.teamFocusTax) && (c.tags || []).includes('Corporate'), JSON.stringify(c.tags));
  await sleep(3500);
  assert((await enrollmentsOf(c.id)).length === 0, 'a paused sequence enrolled someone');
  assert(emails.some((m) => toList(m).includes('erin@team.test') && /^Your team's Focus Tax: /.test(m.subject)), 'the report was not sent');
});

let tess;
await t('switched on, a team report starts the sequence: a task at once, the first email a day later', async () => {
  await turnOn(TEAM);
  const j = await focusTax('Tess Team', 'tess@team.test', 'team');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => { tess = await contactByEmail('tess@team.test'); return !!tess && !!one(await enrollmentsOf(tess.id), TEAM); }), 'not enrolled');
  assert(await until(async () => (await tasksFor(tess.id)).some((x) => /^Team Focus Tax report: Tess priced/.test(x.title))), 'no task for the owner');
  const en = one(await enrollmentsOf(tess.id), TEAM);
  assert(en.status === 'active', en.status);
  assert(await until(async () => Number(one(await enrollmentsOf(tess.id), TEAM).currentStep) === 1), 'the task step did not run');
  const due = one(await enrollmentsOf(tess.id), TEAM).nextRunAt.toMillis();
  assert(Math.abs(due - (Date.now() + DAY)) < 10 * 60 * 1000, 'the first email is not a day out');
  assert(!ofType('sequence').some((m) => toList(m).includes('tess@team.test')), 'an email went out with the report');
});

await t('a day later the clock sends the first email, with the Audit link and an unsubscribe link', async () => {
  const en = one(await enrollmentsOf(tess.id), TEAM);
  await write(`companies/${CO}/enrollments/${en.id}`, { nextRunAt: new Date(Date.now() - 1000) });
  await tick();
  let mail;
  assert(await until(async () => { mail = ofType('sequence').find((m) => toList(m).includes('tess@team.test')); return !!mail; }), 'the email did not go out');
  assert(mail.subject === byId(TEAM).steps[1].subject, mail.subject);
  assert(/^Tess,\n/.test(mail.text_body) && mail.text_body.includes('https://the1pnation.com/corporate#audit'), mail.text_body.slice(0, 200));
  assert(/Unsubscribe: http/.test(mail.text_body), 'no unsubscribe link');
  assert(mail.reply_to === 'reply@reply.e2e.test', 'reply-to is ' + mail.reply_to);
});

await t('running the calculator again does not start it twice, and a solo report starts nothing', async () => {
  await focusTax('Tess Team', 'tess@team.test', 'team');
  const solo = await focusTax('Sol Solo', 'sol@solo.test', 'solo');
  assert(solo.result && solo.result.ok, JSON.stringify(solo));
  let sol;
  assert(await until(async () => { sol = await contactByEmail('sol@solo.test'); return !!sol; }), 'the solo lead was not saved');
  await sleep(3500);
  assert((await enrollmentsOf(tess.id)).filter((e) => e.sequenceId === TEAM).length === 1, 'enrolled twice');
  assert(!(sol.tags || []).includes(leadSeed.TAGS.teamFocusTax), 'a solo report was tagged as a team');
  assert((await enrollmentsOf(sol.id)).length === 0, 'a solo report was enrolled');
});

await t('asking for an Audit takes over, and someone who already asked is never invited', async () => {
  await turnOn(AUDIT);
  const j = await auditForm('Tess Team', 'tess@team.test');
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => {
    const rows = await enrollmentsOf(tess.id);
    return one(rows, TEAM).status === 'stopped' && !!one(rows, AUDIT);
  }), 'the Audit request did not take over');
  assert(/^superseded by Alignment Audit: Request to Booked/.test(one(await enrollmentsOf(tess.id), TEAM).stoppedReason));

  // Already asked for an Audit, then runs the team calculator.
  await auditForm('Ava Asked', 'ava@team.test');
  let ava;
  assert(await until(async () => { ava = await contactByEmail('ava@team.test'); return !!ava && !!one(await enrollmentsOf(ava.id), AUDIT); }), 'Ava was not enrolled in the Audit sequence');
  await focusTax('Ava Asked', 'ava@team.test', 'team');
  assert(await until(async () => ((await contactByEmail('ava@team.test')).tags || []).includes(leadSeed.TAGS.teamFocusTax)), 'the tag was not added');
  await sleep(3500);
  assert(!one(await enrollmentsOf(ava.id), TEAM), 'someone who already asked for an Audit was invited to one');
});

// ── Results, from what the engine really wrote ────────────────────────────
await t('a booked call ends the Audit chase, and the results line counts it as booked', async () => {
  await write(`companies/${CO}/appointments/tess-audit`, {
    title: 'Alignment Audit', contactId: tess.id, contactName: 'Tess Team', startAt: new Date(Date.now() + 2 * DAY),
    durationMin: 45, location: null, status: 'scheduled', ownerUid: owner.uid, notes: null,
    inviteContact: false, remindedAt: null, createdAt: new Date(), updatedAt: new Date(), createdBy: owner.uid
  });
  assert(await until(async () => one(await enrollmentsOf(tess.id), AUDIT).status === 'stopped'), 'the booking did not stop the sequence');
  const all = await list(`companies/${CO}/enrollments`);
  const r = sequenceResults(all);
  // Tess booked; Ava is still being followed up.
  assert(r[AUDIT].started === 2 && r[AUDIT].booked === 1 && r[AUDIT].active === 1, JSON.stringify(r[AUDIT]));
  assert(resultsLine(r[AUDIT]) === '2 started · 1 in progress · 1 booked', resultsLine(r[AUDIT]));
  // Taken over by the Audit request: a stop, not a response.
  assert(r[TEAM].started === 1 && r[TEAM].stopped === 1 && r[TEAM].replied + r[TEAM].booked + r[TEAM].bought === 0, JSON.stringify(r[TEAM]));
  assert(resultsLine(r[TEAM]) === '1 started', resultsLine(r[TEAM]));
});

// ── The limit ─────────────────────────────────────────────────────────────
await t('ten tests an hour, then it refuses and sends nothing more', async () => {
  // Every call above by the owner counted, whether or not it sent.
  let refused = null;
  let calls = 0;
  for (let i = 0; i < 12 && !refused; i++) {
    const at = emails.length;
    const j = await call('sendSequenceTest', { companyId: CO, sequenceId: 'custom-tasks' }, owner.token);
    calls += 1;
    if (j.error && j.error.status === 'RESOURCE_EXHAUSTED') { refused = j; assert(emails.length === at, 'mail went out past the limit'); }
  }
  assert(refused, 'never refused after ' + calls + ' more calls');
  assert(calls <= 6, 'the limit is looser than ten an hour: ' + calls + ' more calls were accepted');
});

capture.close();
await adminSdk.app('golive-e2e').delete();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
