// Sequences end to end on the real emulators: the shipped Firestore triggers
// and runAutomationTick run in the Functions emulator, send through the
// Telnyx path to a local capture server, and the test reads what each lead
// would have received and what the CRM recorded.
//
//   - A lead tagged by a form gets the first email at once, with no clock run,
//     and a reply to it goes to the company's Reply-to.
//   - A first step with a real delay is left for the clock.
//   - A text inside quiet hours is held on the same step; outside them it goes.
//   - A text with no consent on record is reported on the contact, not lost.
//   - A burst of enrollments is capped, and the clock sends the rest once.
//   - A second tick stands down while one is running, and the clock's last
//     run is readable by a company admin only.
//
// Run: `npm run e2e:sequence` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, writeBatch } from 'firebase/firestore';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const TICK_SECRET = 'e2e-tick-secret';
const CO = 'acme';
const BULK = 'bulkco';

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

// ── What the functions think is Telnyx ────────────────────────────────────
const emails = [];
const texts = [];
const capture = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.method === 'POST' && req.url.endsWith('/email_messages')) {
      emails.push(JSON.parse(body));
      res.end(JSON.stringify({ data: { id: `msg_${emails.length}` } }));
      return;
    }
    if (req.method === 'POST' && req.url.endsWith('/messages')) {
      texts.push(JSON.parse(body));
      res.end(JSON.stringify({ data: { id: `sms_${texts.length}`, to: [{ status: 'queued' }] } }));
      return;
    }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));
// Signing up an account sends a welcome email; only sequence mail counts here.
const seqMail = (companyId) => emails.filter((m) => m.metadata && m.metadata.type === 'sequence' && m.metadata.companyId === companyId);
const mailTo = (companyId, addr) => seqMail(companyId).filter((m) => JSON.stringify(m.to).includes(addr));

for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`${FN}/runAutomationTick`, { method: 'POST' });
    if (r.status === 403 || r.status === 503) break; // up: refuses a missing secret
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
const tick = async () => {
  const r = await fetch(`${FN}/runAutomationTick`, { method: 'POST', headers: { 'X-Tick-Secret': TICK_SECRET } });
  return { status: r.status, body: await r.json() };
};
async function call(name, data, token) {
  const r = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data })
  });
  return r.json();
}
async function account(email) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  const j = await r.json();
  return { uid: j.localId, token: j.idToken };
}

// Quiet hours that do, or do not, cover the present moment on the Central
// clock the function reads. Three hours either side, so a test that starts at
// 9:59 does not flip under it.
const centralHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })
  .formatToParts(new Date()).find((p) => p.type === 'hour').value) % 24;
const quietNow = { quietHoursStart: (centralHour + 23) % 24, quietHoursEnd: (centralHour + 3) % 24 };
const quietLater = { quietHoursStart: (centralHour + 4) % 24, quietHoursEnd: (centralHour + 7) % 24 };

const owner = await account('owner@e2e.test');
const stranger = await account('stranger@e2e.test');
await write(`companies/${CO}`, {
  name: 'Acme Coaching', adminUids: [owner.uid],
  email: { replyTo: 'reply@reply.e2e.test' },
  dialer: quietLater
});
await write(`companies/${BULK}`, { name: 'Bulk Co', adminUids: [owner.uid] });

const enrollment = (sequenceId, contactId, extra = {}) => ({
  sequenceId, sequenceName: sequenceId, contactId, contactName: contactId,
  status: 'active', currentStep: 0, nextRunAt: new Date(),
  source: 'manual', enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date(), ...extra
});

await t('a tagged lead gets the first email at once, with no clock run', async () => {
  await write(`companies/${CO}/sequences/audit`, {
    name: 'Alignment Audit follow-up', active: true,
    trigger: { type: 'tag_added', value: 'Alignment Audit' },
    steps: [
      { order: 0, channel: 'email', delayHours: 0, subject: 'Your Alignment Audit', body: 'Hi {{firstName}}, here is what happens next.' },
      { order: 1, channel: 'email', delayHours: 24, subject: 'One question before we meet', body: 'What would you change first?' }
    ]
  });
  await write(`companies/${CO}/contacts/lee`, { name: 'Lee Lead', email: 'lee@lead.test', stage: 'new', tags: ['Alignment Audit'] });
  assert(await until(() => mailTo(CO, 'lee@lead.test').length > 0), 'no email arrived without a tick');
  const m = mailTo(CO, 'lee@lead.test')[0];
  assert(m.subject === 'Your Alignment Audit', m.subject);
  assert(m.text_body.startsWith('Hi Lee, here is what happens next.'), m.text_body.slice(0, 80));
  assert(m.reply_to === 'reply@reply.e2e.test', `reply_to was ${JSON.stringify(m.reply_to)}`);

  let en;
  assert(await until(async () => {
    en = (await list(`companies/${CO}/enrollments`)).find((e) => e.contactId === 'lee');
    return en && en.currentStep === 1;
  }), 'the enrollment did not move to step 2: ' + JSON.stringify(en));
  assert(en.status === 'active' && en.sentCount === 1 && en.lastOutcome === 'email sent', JSON.stringify(en));
  const waitH = (en.nextRunAt.toMillis() - Date.now()) / 3600000;
  assert(waitH > 23.5 && waitH < 24.5, `step 2 is due in ${waitH.toFixed(2)} h`);
  await sleep(1500);
  assert(mailTo(CO, 'lee@lead.test').length === 1, 'the delayed second step went out too');
});

await t('a first step with a real delay is left for the clock', async () => {
  await write(`companies/${CO}/sequences/later`, {
    name: 'Next-day note', active: true, trigger: { type: 'manual', value: null },
    steps: [{ order: 0, channel: 'email', delayHours: 24, subject: 'Tomorrow', body: 'See you then.' }]
  });
  await write(`companies/${CO}/contacts/dee`, { name: 'Dee Delay', email: 'dee@lead.test', stage: 'new', tags: [] });
  await write(`companies/${CO}/enrollments/dee-later`, enrollment('later', 'dee', { nextRunAt: new Date(Date.now() + 24 * 3600 * 1000) }));
  await sleep(3000);
  assert(!mailTo(CO, 'dee@lead.test').length, 'a step due tomorrow was sent now');
  const en = await read(`companies/${CO}/enrollments/dee-later`);
  assert(en.currentStep === 0 && en.status === 'active' && !en.sentCount, JSON.stringify(en));
});

await t('a text outside quiet hours goes out at once', async () => {
  await write(`companies/${CO}/sequences/hello`, {
    name: 'Hello text', active: true, trigger: { type: 'manual', value: null },
    // About the person's own inquiry: needs the first consent box only.
    smsPurpose: 'inquiry',
    steps: [
      { order: 0, channel: 'sms', delayHours: 0, body: 'Hi {{firstName}}, this is Acme. Reply STOP to opt out.' },
      { order: 1, channel: 'email', delayHours: 0, subject: 'And by email', body: 'The same note, by email.' }
    ]
  });
  await write(`companies/${CO}/contacts/tia`, { name: 'Tia Text', email: 'tia@lead.test', phone: '+14055550111', smsConsent: true, stage: 'new', tags: [] });
  await write(`companies/${CO}/enrollments/tia-hello`, enrollment('hello', 'tia'));
  assert(await until(() => texts.some((x) => x.to === '+14055550111')), 'the text was not sent');
  assert(texts.find((x) => x.to === '+14055550111').text.startsWith('The One Percent Nation: Hi Tia, this is Acme.'), JSON.stringify(texts));
  // The email at 0 hours behind it follows in the same run.
  assert(await until(() => mailTo(CO, 'tia@lead.test').length > 0), 'the 0-hour step behind the text did not follow');
  let en;
  assert(await until(async () => { en = await read(`companies/${CO}/enrollments/tia-hello`); return en.status === 'completed'; }), JSON.stringify(en));
  assert(en.sentCount === 2 && !en.skippedCount, JSON.stringify(en));
});

await t('a text inside quiet hours is held on the same step until they end', async () => {
  await write(`companies/${CO}`, { dialer: quietNow });
  await write(`companies/${CO}/contacts/nia`, { name: 'Nia Night', email: 'nia@lead.test', phone: '+14055550122', smsConsent: true, stage: 'new', tags: [] });
  await write(`companies/${CO}/enrollments/nia-hello`, enrollment('hello', 'nia'));
  let en;
  assert(await until(async () => { en = await read(`companies/${CO}/enrollments/nia-hello`); return en.lastOutcome === 'waiting: quiet hours'; }),
    'not held: ' + JSON.stringify(en));
  assert(!texts.some((x) => x.to === '+14055550122'), 'a text went out inside quiet hours');
  assert(!mailTo(CO, 'nia@lead.test').length, 'the step behind the held text jumped the queue');
  assert(en.currentStep === 0 && en.status === 'active' && !en.sentCount && !en.skippedCount, JSON.stringify(en));
  const waitH = (en.nextRunAt.toMillis() - Date.now()) / 3600000;
  assert(waitH > 1.9 && waitH <= 3.01, `held for ${waitH.toFixed(2)} h, expected the end of quiet hours`);
  // The clock leaves it alone too.
  const r = await tick();
  assert(r.status === 200, JSON.stringify(r));
  assert(!texts.some((x) => x.to === '+14055550122'), 'the clock sent the held text');
  await write(`companies/${CO}`, { dialer: quietLater });
});

await t('a text with no consent on record is reported on the contact', async () => {
  await write(`companies/${CO}/contacts/ned`, { name: 'Ned Noconsent', email: 'ned@lead.test', phone: '+14055550133', stage: 'new', tags: [] });
  await write(`companies/${CO}/enrollments/ned-hello`, enrollment('hello', 'ned'));
  let en;
  assert(await until(async () => { en = await read(`companies/${CO}/enrollments/ned-hello`); return en.status === 'completed'; }), JSON.stringify(en));
  assert(!texts.some((x) => x.to === '+14055550133'), 'texted a contact with no consent');
  assert(en.skippedCount === 1 && en.sentCount === 1, JSON.stringify(en));
  assert(/No SMS consent is on record/.test(en.lastSkipReason || ''), JSON.stringify(en));
  const acts = await list(`companies/${CO}/contacts/ned/activities`);
  const skip = acts.find((a) => a.type === 'sequence_skipped');
  assert(skip, 'nothing on the timeline: ' + JSON.stringify(acts.map((a) => a.type)));
  assert(/^Sequence text not sent \(Hello text, step 1\): No SMS consent is on record/.test(skip.description), skip.description);
  // The email step behind it still went.
  assert(mailTo(CO, 'ned@lead.test').length === 1, 'the email step did not follow');
});

await t('an enrollment whose contact was deleted stops instead of completing', async () => {
  await write(`companies/${CO}/enrollments/ghost-hello`, enrollment('hello', 'nobody-here'));
  let en;
  assert(await until(async () => { en = await read(`companies/${CO}/enrollments/ghost-hello`); return en.status !== 'active'; }), JSON.stringify(en));
  assert(en.status === 'stopped' && en.stoppedReason === 'contact deleted', JSON.stringify(en));
});

await t('a burst is capped, and the clock sends the rest exactly once', async () => {
  const N = 45;
  await write(`companies/${BULK}/sequences/welcome`, {
    name: 'Welcome', active: true, trigger: { type: 'manual', value: null },
    steps: [{ order: 0, channel: 'email', delayHours: 0, subject: 'Welcome', body: 'Glad you are here.' }]
  });
  await admin(async (db) => {
    const b = writeBatch(db);
    for (let i = 0; i < N; i++) b.set(doc(db, `companies/${BULK}/contacts/c${i}`), { name: `Person ${i}`, email: `p${i}@bulk.test`, stage: 'new', tags: [] });
    await b.commit();
  });
  await admin(async (db) => {
    const b = writeBatch(db);
    for (let i = 0; i < N; i++) b.set(doc(db, `companies/${BULK}/enrollments/e${i}`), enrollment('welcome', `c${i}`));
    await b.commit();
  });
  // Let every trigger run, then let the count settle.
  let last = -1;
  await until(async () => { const n = seqMail(BULK).length; const settled = n === last && n > 0; last = n; return settled; }, { tries: 40, gap: 1500 });
  const instant = seqMail(BULK).length;
  assert(instant >= 1 && instant <= 40, `${instant} sent at once; the cap is 40`);
  const waiting = (await list(`companies/${BULK}/enrollments`)).filter((e) => e.status === 'active' && e.currentStep === 0).length;
  assert(waiting === N - instant, `${waiting} waiting, expected ${N - instant}`);

  const r = await tick();
  assert(r.status === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 400));
  assert(r.body.sequences.processed === N - instant, 'clock processed ' + JSON.stringify(r.body.sequences).slice(0, 200));
  const all = seqMail(BULK);
  const recipients = new Set(all.map((m) => JSON.stringify(m.to)));
  assert(all.length === N && recipients.size === N, `${all.length} emails to ${recipients.size} people, expected ${N} to ${N}`);
  const done = (await list(`companies/${BULK}/enrollments`)).filter((e) => e.status === 'completed').length;
  assert(done === N, `${done} completed`);
});

await t('a second tick stands down while one is running', async () => {
  await write('automationState/tick', { leaseUntilMs: Date.now() + 60000 });
  const r = await tick();
  assert(r.status === 200 && r.body.skipped === 'another tick is still running', JSON.stringify(r.body));
  // A dry run reports regardless, and leaves the lease alone.
  const dry = await fetch(`${FN}/runAutomationTick?dryRun=1`, { method: 'POST', headers: { 'X-Tick-Secret': TICK_SECRET } });
  const dj = await dry.json();
  assert(dry.status === 200 && dj.dryRun === true, JSON.stringify(dj).slice(0, 200));
  assert((await read('automationState/tick')).leaseUntilMs > Date.now(), 'the dry run released the lease');
  // An expired lease (a tick that crashed) does not block the next one.
  await write('automationState/tick', { leaseUntilMs: Date.now() - 1000 });
  const next = await tick();
  assert(next.status === 200 && next.body.ok === true && !next.body.skipped, JSON.stringify(next.body).slice(0, 300));
  const hb = await read('automationState/tick');
  assert(hb.leaseUntilMs === 0 && hb.lastOk === true && hb.lastFinishedAt, JSON.stringify(hb));
});

await t("the clock's last run is readable by a company admin only", async () => {
  const j = await call('getAutomationClock', { companyId: CO }, owner.token);
  assert(j.result && j.result.minutesAgo === 0 && j.result.lastOk === true, JSON.stringify(j));
  const no = await call('getAutomationClock', { companyId: CO }, stranger.token);
  assert(no.error && no.error.status === 'PERMISSION_DENIED', JSON.stringify(no));
  // And the browser cannot read the state doc directly.
  const asOwner = env.authenticatedContext(owner.uid).firestore();
  let denied = false;
  try { await getDoc(doc(asOwner, 'automationState/tick')); } catch (e) { denied = true; }
  assert(denied, 'automationState is readable from the browser');
});

capture.close();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
