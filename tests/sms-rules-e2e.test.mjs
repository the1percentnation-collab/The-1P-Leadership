// The texting rules, end to end on the real emulators. A signed Telnyx
// message.received webhook posts to the shipped telnyxInboundWebhook, texts
// are sent through the shipped sendSms callable and the shipped sequence
// sender, and a local server stands in for the Telnyx API so every outgoing
// text can be read exactly as it would leave.
//
// What is pinned here:
//   - Every outgoing text opens with "The One Percent Nation: ".
//   - Someone who texts first can be answered one to one. They are never put
//     in a sequence by texting, and never sent an automated or marketing text.
//   - An inbound text never writes the form consent fields, and never changes
//     them on a contact who already has them.
//   - A marketing text needs both consent boxes. A text about the person's
//     own inquiry needs the first.
//   - HELP is answered with the configured message, word for word, and
//     grants nothing.
//   - A phone number alone is never consent.
//
// Run: `npm run e2e:sms-rules` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const CO = 'academy'; // the company an inbound text is filed under
const OUR_NUMBER = '+14055550100';
const BRAND = 'The One Percent Nation: ';
// The stand-in HELP message run-e2e.sh configures. Not the filed wording: it
// only proves the configured text is sent untouched.
const HELP_REPLY = 'Stand-in Brand: help at example.test or help@example.test. Reply STOP to opt out.';
// Test-only keypair. run-e2e.sh puts the public half in TELNYX_PUBLIC_KEY.
const TEST_PRIVATE_KEY = 'MC4CAQAwBQYDK2VwBCIEIKaUa/SGNcbxT09Cr9lP45Z8dTKFfOIctn0HMSauzbRB';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')]); console.log('❌', name, ':', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, { tries = 80, gap = 250 } = {}) {
  for (let i = 0; i < tries; i++) { try { if (await check()) return true; } catch (e) { /* not yet */ } await sleep(gap); }
  return false;
}

// ── What the functions think is Telnyx ────────────────────────────────────
const texts = [];
const capture = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.method === 'POST' && req.url.endsWith('/email_messages')) { res.end(JSON.stringify({ data: { id: 'msg_x' } })); return; }
    if (req.method === 'POST' && req.url.endsWith('/messages')) {
      texts.push(JSON.parse(body));
      res.end(JSON.stringify({ data: { id: `sms_${texts.length}`, to: [{ status: 'queued' }] } }));
      return;
    }
    res.end('{}');
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));
const textsTo = (n) => texts.filter((x) => x.to === n);

const privateKey = crypto.createPrivateKey({ key: Buffer.from(TEST_PRIVATE_KEY, 'base64'), format: 'der', type: 'pkcs8' });
let inboundSeq = 0;
async function inboundText(from, text) {
  const payload = { data: { event_type: 'message.received', id: `evt_${++inboundSeq}`, record_type: 'event',
    payload: { id: `in_${inboundSeq}`, text, from: { phone_number: from }, to: [{ phone_number: OUR_NUMBER, status: 'webhook_delivered' }] } } };
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await fetch(`${FN}/telnyxInboundWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'telnyx-timestamp': ts,
      'telnyx-signature-ed25519': crypto.sign(null, Buffer.from(`${ts}|${body}`), privateKey).toString('base64') },
    body
  });
  return { status: r.status, text: await r.text() };
}

for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`${FN}/telnyxInboundWebhook`, { method: 'POST', body: '{}' }); if (r.status) break; }
  catch (e) { /* not yet */ }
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
const signup = await (await fetch(`${AUTH}/accounts:signUp?key=fake`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'owner@e2e.test', password: 'e2e-pass-123', returnSecureToken: true })
})).json();
const owner = { uid: signup.localId, token: signup.idToken };

// Quiet hours that do not cover the present moment on the Central clock.
const centralHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })
  .formatToParts(new Date()).find((p) => p.type === 'hour').value) % 24;
await write(`companies/${CO}`, {
  name: 'Academy', adminUids: [owner.uid], ownerUid: owner.uid,
  dialer: { quietHoursStart: (centralHour + 4) % 24, quietHoursEnd: (centralHour + 7) % 24 }
});
await write(`users/${owner.uid}`, { role: 'owner', companyId: CO, email: 'owner@e2e.test' });

// A sequence that starts for every new lead, and one for a tag. If texting
// in could start a sequence, these are the ones that would start.
await write(`companies/${CO}/sequences/new-lead`, {
  name: 'New lead welcome', active: true, trigger: { type: 'stage_change', value: 'new' },
  steps: [{ order: 0, channel: 'sms', delayHours: 0, body: 'Welcome. Here is our offer.' }]
});
// Marketing by default: no smsPurpose is set.
await write(`companies/${CO}/sequences/promo`, {
  name: 'Promo', active: true, trigger: { type: 'manual', value: null },
  steps: [{ order: 0, channel: 'sms', delayHours: 0, body: 'Hi {{firstName}}, a new program opens Monday.' }]
});
await write(`companies/${CO}/sequences/booking`, {
  name: 'Booking note', active: true, trigger: { type: 'manual', value: null }, smsPurpose: 'inquiry',
  steps: [{ order: 0, channel: 'sms', delayHours: 0, body: 'Hi {{firstName}}, your session is confirmed.' }]
});
const enrollment = (sequenceId, contactId) => ({
  sequenceId, sequenceName: sequenceId, contactId, contactName: contactId,
  status: 'active', currentStep: 0, nextRunAt: new Date(),
  source: 'manual', enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date()
});
const SMS_BOX = 'By checking this box, you agree to receive text messages from The One Percent Nation related to your inquiry, bookings, or program updates.';
const MKT_BOX = 'By checking this box, you agree to receive marketing and promotional text messages from The One Percent Nation, including special offers, discounts, and new program updates.';
const contactByPhone = async (phone) => (await list(`companies/${CO}/contacts`)).find((c) => c.phone === phone);
const finished = async (id) => {
  let en;
  assert(await until(async () => { en = await read(`companies/${CO}/enrollments/${id}`); return en && en.status === 'completed'; }), JSON.stringify(en));
  return en;
};

const STRANGER = '+14055550201';
let strangerId;

await t('a number that texts first is recorded as conversational, with no form consent written', async () => {
  const r = await inboundText(STRANGER, 'Hi, do you still run the leadership workshop?');
  assert(r.status === 200, JSON.stringify(r));
  let c;
  assert(await until(async () => { c = await contactByPhone(STRANGER); return c && c.smsConversationalAt; }), 'no conversational record: ' + JSON.stringify(c));
  strangerId = c.id;
  assert(c.smsConversationalText === `Texted us first from ${STRANGER}` && c.smsConversationalFirstAt, JSON.stringify(c));
  for (const f of ['smsConsent', 'smsConsentAt', 'smsConsentText', 'marketingConsent', 'marketingConsentAt', 'marketingConsentText', 'smsMarketingConsent']) {
    assert(!(f in c), `an inbound text wrote ${f}: ${JSON.stringify(c[f])}`);
  }
  const acts = await list(`companies/${CO}/contacts/${c.id}/activities`);
  const proof = acts.find((a) => a.type === 'consent_updated');
  assert(proof && /Replies are allowed; automated and marketing texts are not\./.test(proof.description), JSON.stringify(acts.map((a) => a.type)));
});

await t('texting in starts no sequence, even one set to start for every new lead', async () => {
  await sleep(4000); // long enough for the contact trigger to have run
  const ens = (await list(`companies/${CO}/enrollments`)).filter((e) => e.contactId === strangerId);
  assert(ens.length === 0, 'enrolled: ' + JSON.stringify(ens.map((e) => e.sequenceId)));
  assert(textsTo(STRANGER).length === 0, 'a text went out: ' + JSON.stringify(textsTo(STRANGER)));
  const c = await read(`companies/${CO}/contacts/${strangerId}`);
  assert(!('_automationSuppressed' in c), 'the hold was left on the contact');
  // A lead created the ordinary way still starts it, so the check above is real.
  await write(`companies/${CO}/contacts/formlead`, { name: 'Form Lead', email: 'form@lead.test', phone: '+14055550299', stage: 'new', tags: [] });
  assert(await until(async () => (await list(`companies/${CO}/enrollments`)).some((e) => e.contactId === 'formlead' && e.sequenceId === 'new-lead')),
    'the new-lead sequence does not start at all, so the check above proves nothing');
});

await t('the owner can answer them one to one, and the text opens with the brand', async () => {
  const j = await call('sendSms', { companyId: CO, contactId: strangerId, body: 'Yes, the next one is in March.' }, owner.token);
  assert(j.result && j.result.ok === true, JSON.stringify(j));
  const sent = textsTo(STRANGER);
  assert(sent.length === 1 && sent[0].text === BRAND + 'Yes, the next one is in March.', JSON.stringify(sent));
  const msgs = await list(`companies/${CO}/conversations/${strangerId}/messages`);
  const out = msgs.find((m) => m.direction === 'out');
  assert(out && out.body === BRAND + 'Yes, the next one is in March.', 'the card does not show what was sent: ' + JSON.stringify(out));
});

await t('a text typed with the brand already in front is not prefixed twice', async () => {
  const j = await call('sendSms', { companyId: CO, contactId: strangerId, body: 'The One Percent Nation: see you then.' }, owner.token);
  assert(j.result && j.result.ok === true, JSON.stringify(j));
  const last = textsTo(STRANGER).slice(-1)[0];
  assert(last.text === 'The One Percent Nation: see you then.', last.text);
});

await t('someone who only texted in gets no sequence text, marketing or otherwise', async () => {
  const before = textsTo(STRANGER).length;
  await write(`companies/${CO}/enrollments/s-promo`, enrollment('promo', strangerId));
  await write(`companies/${CO}/enrollments/s-booking`, enrollment('booking', strangerId));
  const a = await finished('s-promo');
  const b = await finished('s-booking');
  assert(textsTo(STRANGER).length === before, 'a sequence texted them: ' + JSON.stringify(textsTo(STRANGER).slice(before)));
  assert(/texted first/.test(a.lastSkipReason || '') && /texted first/.test(b.lastSkipReason || ''), JSON.stringify([a.lastSkipReason, b.lastSkipReason]));
});

await t('an older record that kept "texted us first" in the consent fields is treated the same way', async () => {
  await write(`companies/${CO}/contacts/legacy`, { name: 'Lena Legacy', phone: '+14055550202', stage: 'new', tags: [], _automationSuppressed: true,
    smsConsent: true, smsConsentAt: new Date('2026-11-01T15:00:00Z'), smsConsentText: 'Texted us first from +14055550202' });
  await write(`companies/${CO}/enrollments/l-promo`, enrollment('promo', 'legacy'));
  await write(`companies/${CO}/enrollments/l-booking`, enrollment('booking', 'legacy'));
  await finished('l-promo'); await finished('l-booking');
  assert(textsTo('+14055550202').length === 0, JSON.stringify(textsTo('+14055550202')));
  const j = await call('sendSms', { companyId: CO, contactId: 'legacy', body: 'Thanks for your note.' }, owner.token);
  assert(j.result && j.result.ok === true, JSON.stringify(j));
  const c = await read(`companies/${CO}/contacts/legacy`);
  assert(c.smsConsent === true && c.smsConsentText === 'Texted us first from +14055550202', 'the old record was rewritten: ' + JSON.stringify(c));
});

await t('a phone number alone is never consent: no reply, no sequence text', async () => {
  await write(`companies/${CO}/contacts/bare`, { name: 'Bo Bare', phone: '+14055550203', stage: 'new', tags: [], _automationSuppressed: true });
  const j = await call('sendSms', { companyId: CO, contactId: 'bare', body: 'Hello.' }, owner.token);
  assert(j.error && /No SMS consent is on record/.test(j.error.message), JSON.stringify(j));
  await write(`companies/${CO}/enrollments/b-booking`, enrollment('booking', 'bare'));
  const en = await finished('b-booking');
  assert(/No SMS consent is on record/.test(en.lastSkipReason || ''), JSON.stringify(en));
  assert(textsTo('+14055550203').length === 0, JSON.stringify(textsTo('+14055550203')));
});

await t('first box only: a text about their inquiry goes, a marketing text does not', async () => {
  await write(`companies/${CO}/contacts/one`, { name: 'Ona Onebox', phone: '+14055550204', stage: 'new', tags: [], _automationSuppressed: true,
    smsConsent: true, smsConsentAt: new Date(), smsConsentText: SMS_BOX });
  await write(`companies/${CO}/enrollments/o-promo`, enrollment('promo', 'one'));
  const promo = await finished('o-promo');
  assert(/second consent box/.test(promo.lastSkipReason || ''), JSON.stringify(promo));
  assert(textsTo('+14055550204').length === 0, 'a marketing text went to a contact without the second box');
  const skip = (await list(`companies/${CO}/contacts/one/activities`)).find((a) => a.type === 'sequence_skipped');
  assert(skip && /second consent box/.test(skip.description), 'not reported on the contact: ' + JSON.stringify(skip));
  await write(`companies/${CO}/enrollments/o-booking`, enrollment('booking', 'one'));
  assert(await until(() => textsTo('+14055550204').length === 1), 'the inquiry text was not sent');
  assert(textsTo('+14055550204')[0].text === BRAND + 'Hi Ona, your session is confirmed.', textsTo('+14055550204')[0].text);
});

await t('both boxes: the marketing text goes, and opens with the brand', async () => {
  await write(`companies/${CO}/contacts/two`, { name: 'Tao Twobox', phone: '+14055550205', stage: 'new', tags: [], _automationSuppressed: true,
    smsConsent: true, smsConsentAt: new Date(), smsConsentText: SMS_BOX,
    marketingConsent: true, marketingConsentAt: new Date(), marketingConsentText: MKT_BOX });
  await write(`companies/${CO}/enrollments/t-promo`, enrollment('promo', 'two'));
  assert(await until(() => textsTo('+14055550205').length === 1), 'the marketing text was not sent');
  assert(textsTo('+14055550205')[0].text === BRAND + 'Hi Tao, a new program opens Monday.', textsTo('+14055550205')[0].text);
});

await t('an email opt-in from a form with no text boxes is not the second box', async () => {
  await write(`companies/${CO}/contacts/mail`, { name: 'Mae Mailonly', phone: '+14055550206', stage: 'new', tags: [], _automationSuppressed: true,
    smsConsent: true, smsConsentAt: new Date(), smsConsentText: SMS_BOX,
    marketingConsent: true, marketingConsentAt: new Date(), marketingConsentText: 'Opted in via product interest form' });
  await write(`companies/${CO}/enrollments/m-promo`, enrollment('promo', 'mail'));
  const en = await finished('m-promo');
  assert(/second consent box/.test(en.lastSkipReason || ''), JSON.stringify(en));
  assert(textsTo('+14055550206').length === 0, JSON.stringify(textsTo('+14055550206')));
});

await t('an inbound text leaves existing form consent exactly as it was', async () => {
  const before = await read(`companies/${CO}/contacts/two`);
  const r = await inboundText('+14055550205', 'Thanks, see you Monday');
  assert(r.status === 200, JSON.stringify(r));
  let c;
  assert(await until(async () => { c = await read(`companies/${CO}/contacts/two`); return c.smsConversationalAt; }), 'the inbound text was not recorded');
  for (const f of ['smsConsent', 'smsConsentText', 'marketingConsent', 'marketingConsentText']) {
    assert(c[f] === before[f], `${f} changed: ${JSON.stringify(c[f])}`);
  }
  for (const f of ['smsConsentAt', 'marketingConsentAt']) {
    assert(c[f].toMillis() === before[f].toMillis(), `${f} changed`);
  }
});

await t('HELP is answered with the configured message, word for word, and grants nothing', async () => {
  const HELPER = '+14055550207';
  const r = await inboundText(HELPER, 'help');
  assert(r.status === 200, JSON.stringify(r));
  assert(await until(() => textsTo(HELPER).length === 1), 'no HELP reply was sent');
  assert(textsTo(HELPER)[0].text === HELP_REPLY, 'the HELP reply was altered: ' + textsTo(HELPER)[0].text);
  const c = await contactByPhone(HELPER);
  assert(!('smsConsent' in c) && !('marketingConsent' in c), JSON.stringify(c));
  const msgs = await list(`companies/${CO}/conversations/${c.id}/messages`);
  assert(msgs.some((m) => m.direction === 'out' && m.sentByUid === 'auto-help' && m.body === HELP_REPLY), JSON.stringify(msgs));
  await sleep(3000);
  assert(!(await list(`companies/${CO}/enrollments`)).some((e) => e.contactId === c.id), 'HELP started a sequence');
});

await t('the HELP reply is capped at three an hour to one number', async () => {
  const HELPER = '+14055550207';
  for (let i = 0; i < 4; i++) { await inboundText(HELPER, 'HELP'); await sleep(700); }
  await sleep(2500);
  assert(textsTo(HELPER).length === 3, `${textsTo(HELPER).length} HELP replies went to one number`);
});

await t('STOP from someone who texted in ends replies too, and START reopens them', async () => {
  const before = textsTo(STRANGER).length;
  await inboundText(STRANGER, 'STOP');
  assert(await until(async () => (await read(`companies/${CO}/contacts/${strangerId}`)).smsOptedOut === true), 'STOP was not recorded');
  const no = await call('sendSms', { companyId: CO, contactId: strangerId, body: 'One more thing.' }, owner.token);
  assert(no.error && /opted out/.test(no.error.message), JSON.stringify(no));
  assert(textsTo(STRANGER).length === before, 'a text went out after STOP');
  await inboundText(STRANGER, 'START');
  assert(await until(async () => (await read(`companies/${CO}/contacts/${strangerId}`)).smsOptedOut === false), 'START was not recorded');
  const yes = await call('sendSms', { companyId: CO, contactId: strangerId, body: 'Welcome back.' }, owner.token);
  assert(yes.result && yes.result.ok === true, JSON.stringify(yes));
  const c = await read(`companies/${CO}/contacts/${strangerId}`);
  assert(!('smsConsent' in c), 'START wrote form consent');
});

// ── Stored consent is written once and never replaced or blanked ──────────
const contactByEmail = async (email) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === email);
const consentLog = async (id) => (await list(`companies/${CO}/contacts/${id}/activities`)).filter((a) => a.type === 'consent_updated');
const KEPT = ['smsConsent', 'smsConsentText', 'marketingConsent', 'marketingConsentText', 'smsMarketingConsent', 'smsMarketingConsentText'];
const KEPT_TIMES = ['smsConsentAt', 'marketingConsentAt', 'smsMarketingConsentAt'];
const sameConsent = (now, then) => {
  for (const f of KEPT) assert(now[f] === then[f], `${f} changed: ${JSON.stringify(now[f])}`);
  for (const f of KEPT_TIMES) assert(now[f] && then[f] && now[f].toMillis() === then[f].toMillis(), `${f} changed`);
};
let onRecord;

await t('ticking both boxes on a form stores each box, the wording shown and the time', async () => {
  const j = await call('registerServiceInterest', {
    service: 'bookkeeping', name: 'Rae Record', email: 'rae@lead.test', phone: '405-555-0301',
    consent: true, consents: { sms: true, marketing: true }, consentText: { sms: SMS_BOX, marketing: MKT_BOX }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => { onRecord = await contactByEmail('rae@lead.test'); return onRecord && onRecord.smsMarketingConsentAt; }), JSON.stringify(onRecord));
  assert(onRecord.smsConsent === true && onRecord.smsConsentText === SMS_BOX && onRecord.smsConsentAt, JSON.stringify(onRecord));
  assert(onRecord.marketingConsent === true && onRecord.marketingConsentText === MKT_BOX && onRecord.marketingConsentAt, JSON.stringify(onRecord));
  assert(onRecord.smsMarketingConsent === true && onRecord.smsMarketingConsentText === MKT_BOX, JSON.stringify(onRecord));
});

await t('a later form with one plain box ticked does not replace that record', async () => {
  await sleep(1100); // so a rewritten time could not land on the same millisecond
  const before = (await consentLog(onRecord.id)).length;
  const j = await call('registerServiceInterest', { service: 'insurance', name: 'Rae Record', email: 'rae@lead.test', consent: true });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => (await consentLog(onRecord.id)).length === before + 1), 'the tick was not logged');
  sameConsent(await contactByEmail('rae@lead.test'), onRecord);
});

await t('ticking the same boxes again, even under different wording, keeps the first record and logs the tick', async () => {
  const before = (await consentLog(onRecord.id)).length;
  const j = await call('registerServiceInterest', {
    service: 'bookkeeping', name: 'Rae Record', email: 'rae@lead.test', phone: '405-555-0301',
    consent: true, consents: { sms: true, marketing: true }, consentText: { sms: 'A different first label.', marketing: 'A different second label.' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  let log;
  assert(await until(async () => { log = await consentLog(onRecord.id); return log.length === before + 1; }), 'the tick was not logged');
  sameConsent(await contactByEmail('rae@lead.test'), onRecord);
  assert(log.some((a) => a.meta && a.meta.consentText && a.meta.consentText.sms === 'A different first label.'), 'the log does not hold what was shown this time');
});

await t('a form sent with every box unticked changes nothing on record', async () => {
  const a = await call('registerServiceInterest', {
    service: 'bookkeeping', name: 'Rae Record', email: 'rae@lead.test',
    consent: false, consents: { sms: false, marketing: false }, consentText: { sms: SMS_BOX, marketing: MKT_BOX }
  });
  const b = await call('registerServiceInterest', { service: 'insurance', name: 'Rae Record', email: 'rae@lead.test', consent: false });
  const c = await call('registerServiceInterest', { service: 'investments-waitlist', name: 'Rae Record', email: 'rae@lead.test', consent: false });
  assert(a.result && b.result && c.result, JSON.stringify([a, b, c]));
  await sleep(1500);
  const now = await contactByEmail('rae@lead.test');
  sameConsent(now, onRecord);
  assert(!('smsConsentDeclinedAt' in now), 'an unticked box recorded a decline over consent already given');
});

await t('the insurance and waitlist forms sent with the box unticked record no consent of any kind', async () => {
  const a = await call('registerServiceInterest', { service: 'insurance', name: 'Uma Unticked', email: 'uma@lead.test', phone: '405-555-0302', consent: false });
  const b = await call('registerServiceInterest', { service: 'investments-waitlist', name: 'Uma Unticked', email: 'uma@lead.test', consent: false });
  assert(a.result && a.result.ok && b.result && b.result.ok, JSON.stringify([a, b]));
  let c;
  assert(await until(async () => { c = await contactByEmail('uma@lead.test'); return !!c; }), 'the lead was not saved');
  await sleep(1000);
  c = await contactByEmail('uma@lead.test');
  for (const f of ['smsConsent', 'smsConsentAt', 'smsConsentText', 'smsConsentDeclinedAt', 'marketingConsent', 'marketingConsentAt', 'marketingConsentText', 'smsMarketingConsent']) {
    assert(!(f in c), `${f} was written: ${JSON.stringify(c[f])}`);
  }
  assert(!(c.tags || []).includes('Opt-In: Calls/SMS/Email'), `tags: ${c.tags}`);
  assert((await consentLog(c.id)).length === 0, 'a consent entry was logged with nothing ticked');
});

capture.close();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
