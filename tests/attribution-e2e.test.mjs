// Where a lead came from, hot lead alerts and the digest's pipeline section,
// end to end on the real emulators.
//
// The shipped lead form and assessment functions run in the Functions
// emulator. Email and texts go to a local capture server, so what is asserted
// is what would have been sent.
//
//   - A lead from an ad is recorded as Paid social, tagged with the campaign,
//     and the owner's email says where they came from.
//   - The first touch is written once: a later form with a different source
//     does not replace it, and a visit that says nothing never fills the gap
//     on an older contact.
//   - What a public form sends is cleaned before it is stored.
//   - A hot lead rings the bell. A newsletter signup does not.
//   - No text is sent until the owner switches it on with a real number; then
//     one is sent, held during quiet hours, and never sent to a bad number.
//   - The test text needs an admin, and goes to the saved number only.
//   - A Priority Lead from an assessment is recorded and alerted the same way.
//   - The Monday digest reports all of it.
//
// Run: `npm run e2e:attribution` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';
import { loadPure } from './_load-pure.mjs';

const { scoreAssessment, buildReport, resultLabel } = await loadPure('assessment-core.js');
const { getAssessment } = await loadPure('assessments-data.js');

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const adminSdk = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
const digest = require(path.join(ROOT, 'functions', 'mcp', 'digest.js'));
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
// The academy company is whichever one the owner's account belongs to, and
// the owner is named in the functions source. Read from there, not repeated.
const OWNER_ADDRESS = /const OWNER_EMAIL = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'functions', 'index.js'), 'utf8'))[1];
const CO = 'co-academy';
const ALERT_NUMBER = '+14055550111';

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

// ── What the functions think is the email and text provider ──────────────
const emails = [];
const texts = [];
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
    if (req.method === 'POST' && req.url.endsWith('/messages')) {
      texts.push(JSON.parse(body));
      res.writeHead(200); res.end(JSON.stringify({ data: { id: `sms_${texts.length}`, to: [{ status: 'queued' }] } }));
      return;
    }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));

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
async function account(email) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  const j = await r.json();
  return { uid: j.localId, token: j.idToken };
}

const app = adminSdk.initializeApp({ projectId: PROJECT }, 'attribution-e2e');
const adminDb = adminSdk.firestore(app);
/** The lead form allows ten an IP in ten minutes. This file sends more. */
async function clearRateLimits() {
  const snap = await adminDb.collection('rateLimits').get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

// Quiet hours are whole hours on the Central clock. Build one window that
// leaves the present alone and one that covers it, whenever this runs.
const hourNow = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24;
const AWAKE = { quietHoursStart: (hourNow + 3) % 24, quietHoursEnd: (hourNow + 5) % 24 };
const ASLEEP = { quietHoursStart: hourNow, quietHoursEnd: (hourNow + 2) % 24 };

const owner = await account(OWNER_ADDRESS);
const outsider = await account('outsider@e2e.test');
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'The Owner' });
await write(`users/${outsider.uid}`, { email: 'outsider@e2e.test', role: 'user', companyId: null, displayName: 'Out Sider' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], dialer: AWAKE });

const DAY = 24 * 3600 * 1000;
const contactByEmail = async (addr) => (await list(`companies/${CO}/contacts`)).find((c) => c.email === addr) || null;
const saved = async (addr) => { assert(await until(async () => !!(await contactByEmail(addr))), `${addr} was not saved`); return contactByEmail(addr); };
const bell = async () => (await list(`users/${owner.uid}/notifications`)).filter((n) => n.type === 'hot_lead');
const ownerMail = (needle) => emails.filter((m) => /^New /.test(m.subject || '') && JSON.stringify(m).includes(needle));
const lead = (formType, name, email, attribution, fields = {}) =>
  call('submitLeadForm', { formType, name, email, fields, ...(attribution === undefined ? {} : { attribution }) });
const AD = { source: 'facebook', medium: 'paid', campaign: 'spring-audit', content: 'video-a', click: 'facebook', referrer: 'https://l.facebook.com/', landing: '/corporate' };

// ── A lead from an ad ───────────────────────────────────────────────────
let one;
await t('an Audit request from an ad is recorded as Paid social, with the campaign', async () => {
  const j = await lead('alignment-audit', 'Lead One', 'one@lead.test', AD, { organization: 'Northwind Sales', role: 'VP of Sales', team_size: '24' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  one = await saved('one@lead.test');
  assert(await until(async () => !!(await contactByEmail('one@lead.test')).attribution), 'no first touch was recorded');
  one = await contactByEmail('one@lead.test');
  const a = one.attribution;
  assert(a.channel === 'Paid social' && a.source === 'facebook' && a.medium === 'paid' && a.campaign === 'spring-audit'
    && a.content === 'video-a' && a.click === 'facebook' && a.referrer === 'facebook.com' && a.landing === '/corporate', JSON.stringify(a));
  assert(a.at && typeof a.at.toMillis === 'function', 'the first touch has no date');
  assert(one.source === 'Alignment Audit', 'the form name was replaced by the channel: ' + one.source);
  assert(one.tags.includes('Campaign: spring-audit'), JSON.stringify(one.tags));
});

await t('the owner\'s email says where the lead came from', async () => {
  assert(await until(() => ownerMail('one@lead.test').length > 0), 'the owner was not emailed');
  const m = JSON.stringify(ownerMail('one@lead.test')[0]);
  assert(m.includes('Came from'), 'no "Came from" line');
  assert(m.includes('Paid social · facebook / spring-audit · landed on /corporate'), m.slice(0, 600));
});

await t('it rings the bell for the company admin, and sends no text while texts are off', async () => {
  assert(await until(async () => (await bell()).length === 1), 'no bell notification');
  const n = (await bell())[0];
  assert(n.id === `hotlead_${one.id}_alignment-audit-request`, n.id);
  assert(n.title === 'Alignment Audit request: Lead One', n.title);
  assert(n.link === `/contact.html?id=${one.id}`, n.link);
  assert(n.preview === 'Northwind Sales', n.preview);
  assert(n.read === false, 'it arrived already read');
  assert((await list(`users/${outsider.uid}/notifications`)).length === 0, 'someone outside the company was told');
  await sleep(1500);
  assert(texts.length === 0, 'a text went out with the switch off: ' + JSON.stringify(texts));
});

await t('a newsletter signup is recorded with its source, and interrupts nobody', async () => {
  const j = await lead('newsletter', 'Reader Two', 'two@lead.test', { referrer: 'https://www.google.com/search?q=leadership', landing: '/' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('two@lead.test');
  assert(await until(async () => !!(await contactByEmail('two@lead.test')).attribution), 'no first touch');
  const a = (await contactByEmail('two@lead.test')).attribution;
  assert(a.channel === 'Organic search' && a.referrer === 'google.com' && !('source' in a), JSON.stringify(a));
  await sleep(1500);
  assert((await bell()).length === 1, 'a newsletter signup rang the bell');
});

// ── Written once ────────────────────────────────────────────────────────
await t('a later form from a different source does not replace the first touch', async () => {
  const j = await lead('speaking', 'Lead One', 'one@lead.test', { source: 'google', medium: 'cpc', campaign: 'keynote-search', landing: '/speaking' }, { event: 'Sales kickoff' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => ((await contactByEmail('one@lead.test')).tags || []).includes('Speaking Request')), 'the second form was not saved');
  await sleep(1500);
  const c = await contactByEmail('one@lead.test');
  assert(c.attribution.channel === 'Paid social' && c.attribution.campaign === 'spring-audit', JSON.stringify(c.attribution));
  assert(c.tags.includes('Campaign: keynote-search'), 'the later campaign is not even tagged');
  assert((await list(`companies/${CO}/contacts`)).filter((x) => x.email === 'one@lead.test').length === 1, 'a second contact was made');
});

await t('what a public form sends is cleaned before it is stored', async () => {
  const j = await lead('newsletter', 'Messy Three', 'three@lead.test', {
    source: '<img src=x onerror=alert(1)>Podcast', medium: 'AUDIO\n', campaign: 'c'.repeat(400), term: 7,
    referrer: 'https://the1pnation.com/corporate', landing: 'https://evil.example/steal', click: 'IwAR0-not-a-network', extra: { deep: true }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('three@lead.test');
  assert(await until(async () => !!(await contactByEmail('three@lead.test')).attribution), 'no first touch');
  const a = (await contactByEmail('three@lead.test')).attribution;
  assert(!/[<>\n]/.test(JSON.stringify(a)), 'markup was stored: ' + JSON.stringify(a));
  assert(a.channel === 'Campaign link' && a.medium === 'audio' && a.campaign.length <= 80 && a.term === '7', JSON.stringify(a));
  assert(!('referrer' in a), 'our own site was stored as the referrer');
  assert(!('landing' in a) && !('click' in a) && !('extra' in a), JSON.stringify(a));
});

await t('a new lead who arrived directly is recorded as Direct', async () => {
  const j = await lead('newsletter', 'Direct Four', 'four@lead.test', { landing: '/about' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('four@lead.test');
  assert(await until(async () => !!(await contactByEmail('four@lead.test')).attribution), 'no first touch');
  const a = (await contactByEmail('four@lead.test')).attribution;
  assert(a.channel === 'Direct' && a.landing === '/about', JSON.stringify(a));
});

await t('on an older contact, a visit that says nothing leaves the gap; a real source fills it once', async () => {
  await write(`companies/${CO}/contacts/old-five`, {
    name: 'Earlier Five', email: 'five@lead.test', emailLower: 'five@lead.test', source: 'CSV Import', stage: 'lead', tags: ['Imported'],
    createdAt: new Date(Date.now() - 30 * DAY), updatedAt: new Date(Date.now() - 30 * DAY)
  });
  let j = await lead('newsletter', 'Earlier Five', 'five@lead.test', { landing: '/' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => ((await read(`companies/${CO}/contacts/old-five`)).tags || []).includes('Newsletter')), 'the form did not reach the existing contact');
  await sleep(1500);
  assert(!(await read(`companies/${CO}/contacts/old-five`)).attribution, 'a direct visit today was recorded as how they first arrived');

  j = await lead('goal-planner', 'Earlier Five', 'five@lead.test', undefined);
  assert(j.result && j.result.ok, JSON.stringify(j));
  await sleep(2000);
  assert(!(await read(`companies/${CO}/contacts/old-five`)).attribution, 'a form that sent nothing filled the gap');

  j = await lead('book-bonus', 'Earlier Five', 'five@lead.test', { source: 'newsletter', medium: 'email', campaign: 'december' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => !!(await read(`companies/${CO}/contacts/old-five`)).attribution), 'a real source was not recorded');
  const c = await read(`companies/${CO}/contacts/old-five`);
  assert(c.attribution.channel === 'Email' && c.attribution.campaign === 'december', JSON.stringify(c.attribution));
  assert(c.source === 'CSV Import', 'the original source was overwritten');
});

// ── The text ────────────────────────────────────────────────────────────
await clearRateLimits();

await t('switched on with a real number, a hot lead sends one text with the link', async () => {
  await write(`companies/${CO}`, { alerts: { hotLeadText: true, hotLeadPhone: ALERT_NUMBER } });
  const j = await lead('speaking', 'Planner Six', 'six@lead.test', { source: 'linkedin', medium: 'social' }, { organization: 'Plains Credit Union', event: 'Leadership summit' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const six = await saved('six@lead.test');
  assert(await until(() => texts.length === 1), 'texts sent: ' + texts.length);
  const sms = texts[0];
  assert(sms.to === ALERT_NUMBER, 'sent to ' + sms.to);
  assert(sms.from === '+14055550100', 'sent from ' + sms.from);
  assert(sms.text === `The One Percent Nation: 1P hot lead: Speaking request. Planner Six (Plains Credit Union). https://the1pnation.com/contact.html?id=${six.id}`, sms.text);
  assert(await until(async () => (await bell()).some((n) => n.id === `hotlead_${six.id}_speaking-request`)), 'the bell did not ring as well');
  await sleep(1500);
  assert(texts.length === 1, 'the same lead was texted twice');
});

await t('a lead that is not hot sends no text even with the switch on', async () => {
  const j = await lead('webinar', 'Guest Seven', 'seven@lead.test', { source: 'facebook', medium: 'paid' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('seven@lead.test');
  await sleep(2500);
  assert(texts.length === 1, 'a webinar signup texted the owner');
});

await t('during quiet hours the text is held, and the bell and the email still arrive', async () => {
  await write(`companies/${CO}`, { dialer: ASLEEP });
  const j = await lead('contact', 'Night Eight', 'eight@lead.test', { referrer: 'https://okcchamber.example/' }, { message: 'Can we talk about a retreat?' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const eight = await saved('eight@lead.test');
  assert(await until(async () => (await bell()).some((n) => n.id === `hotlead_${eight.id}_contact-form-message`)), 'no bell');
  assert(await until(() => ownerMail('eight@lead.test').length > 0), 'no email to the owner');
  await sleep(1500);
  assert(texts.length === 1, 'a text went out during quiet hours');
  await write(`companies/${CO}`, { dialer: AWAKE });
});

await t('switched on with a number that is not a real mobile number, nothing is texted', async () => {
  await write(`companies/${CO}`, { alerts: { hotLeadText: true, hotLeadPhone: '555-0111' } });
  const j = await lead('contact', 'Typo Nine', 'nine@lead.test', undefined, { message: 'Question about coaching.' });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const nine = await saved('nine@lead.test');
  assert(await until(async () => (await bell()).some((n) => n.id === `hotlead_${nine.id}_contact-form-message`)), 'no bell');
  await sleep(1500);
  assert(texts.length === 1, 'a text was sent to a bad number: ' + JSON.stringify(texts.slice(1)));
  await write(`companies/${CO}`, { alerts: { hotLeadText: true, hotLeadPhone: ALERT_NUMBER } });
});

// ── The test text ───────────────────────────────────────────────────────
await t('the test text needs a company admin', async () => {
  const before = texts.length;
  const anon = await call('testHotLeadText', { companyId: CO });
  assert(anon.error && anon.error.status === 'UNAUTHENTICATED', JSON.stringify(anon));
  const out = await call('testHotLeadText', { companyId: CO }, outsider.token);
  assert(out.error && out.error.status === 'PERMISSION_DENIED', JSON.stringify(out));
  assert(texts.length === before, 'a stranger made the CRM send a text');
});

await t('an admin\'s test text goes to the saved number, never one passed in', async () => {
  const before = texts.length;
  const j = await call('testHotLeadText', { companyId: CO, to: '+14055559999', phone: '+14055559999', hotLeadPhone: '+14055559999' }, owner.token);
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(texts.length === before + 1, 'texts sent: ' + (texts.length - before));
  const sms = texts[texts.length - 1];
  assert(sms.to === ALERT_NUMBER, 'sent to ' + sms.to);
  assert(sms.text === 'The One Percent Nation: 1P CRM test: hot lead texts will arrive at this number.', sms.text);
  assert(j.result.to.endsWith('0111') && !j.result.to.includes('405555'), 'the number came back unmasked: ' + j.result.to);
});

await t('with no number saved, the test says so and sends nothing', async () => {
  await write(`companies/${CO}`, { alerts: { hotLeadText: false, hotLeadPhone: '' } });
  const before = texts.length;
  const j = await call('testHotLeadText', { companyId: CO }, owner.token);
  assert(j.error && /Save a mobile number first/.test(j.error.message), JSON.stringify(j));
  assert(texts.length === before, 'a text was sent anyway');
});

await t('a company admin may save the alert settings; anyone else may not', async () => {
  const mine = env.authenticatedContext(owner.uid, { email: OWNER_ADDRESS }).firestore();
  await setDoc(doc(mine, `companies/${CO}`), { alerts: { hotLeadText: true, hotLeadPhone: ALERT_NUMBER } }, { merge: true });
  assert((await read(`companies/${CO}`)).alerts.hotLeadPhone === ALERT_NUMBER, 'the save did not land');
  const theirs = env.authenticatedContext(outsider.uid, { email: 'outsider@e2e.test' }).firestore();
  let refused = false;
  try { await setDoc(doc(theirs, `companies/${CO}`), { alerts: { hotLeadText: true, hotLeadPhone: '+14055559999' } }, { merge: true }); }
  catch (e) { refused = true; }
  assert(refused, 'someone outside the company pointed the owner\'s alerts at their own phone');
  assert((await read(`companies/${CO}`)).alerts.hotLeadPhone === ALERT_NUMBER, 'the number changed');
});

// ── A Priority Lead from an assessment ──────────────────────────────────
await t('an executive\'s assessment is recorded with its source and alerts the owner', async () => {
  const def = getAssessment('leadership-style');
  const answers = Object.fromEntries(def.questions.map((q, i) => [i, q.dim === 'coach' ? 5 : 2]));
  const r = scoreAssessment(def, answers);
  const payload = {
    slug: def.slug, mode: def.mode, score: r.overall, label: resultLabel(def, r), oneLine: buildReport(def, r).oneLine,
    dims: Object.fromEntries(r.dims.map((d) => [d.key, d.score])), highest: r.highest, lowest: r.lowest,
    profile: { role: 'executive', teamSize: '51+' }, answers: def.questions.map((_, i) => answers[i]),
    utm: { source: 'linkedin', medium: 'paid', campaign: 'team-assessment' },
    attribution: { source: 'linkedin', medium: 'paid', campaign: 'team-assessment', landing: '/assessment' }
  };
  const before = texts.length;
  const res = await call('claimAssessment', Object.assign({ name: 'Exec Ten', email: 'ten@lead.test' }, payload));
  assert(res.result && res.result.saved, JSON.stringify(res));
  const ten = await saved('ten@lead.test');
  assert(await until(async () => !!(await contactByEmail('ten@lead.test')).attribution), 'no first touch on the assessment lead');
  const c = await contactByEmail('ten@lead.test');
  assert(c.tags.includes('Priority Lead'), JSON.stringify(c.tags));
  assert(c.attribution.channel === 'Paid social' && c.attribution.campaign === 'team-assessment' && c.attribution.landing === '/assessment', JSON.stringify(c.attribution));
  assert(await until(async () => (await bell()).some((n) => n.id === `hotlead_${ten.id}_priority-lead`)), 'no bell for a Priority Lead');
  assert(await until(() => texts.length === before + 1), 'no text for a Priority Lead');
  assert(texts[texts.length - 1].text.startsWith('The One Percent Nation: 1P hot lead: Priority Lead. Exec Ten'), texts[texts.length - 1].text);
  assert(await until(() => emails.some((m) => JSON.stringify(m).includes('ten@lead.test') && JSON.stringify(m).includes('Came from'))), 'the Priority Lead email does not say where they came from');
});

// ── The Monday digest ───────────────────────────────────────────────────
await t('the digest reports the week: leads by source and channel, hot leads, calls, buyers, recruits, follow-up owed', async () => {
  const now = Date.now();
  await write(`companies/${CO}/appointments/call-1`, { title: 'Alignment Audit', contactId: one.id, contactName: 'Lead One', startAt: new Date(now + 2 * DAY), status: 'scheduled', createdAt: new Date(now - DAY) });
  await write(`companies/${CO}/appointments/call-2`, { title: 'Intro call', contactId: one.id, contactName: 'Lead One', startAt: new Date(now + 3 * DAY), status: 'cancelled', createdAt: new Date(now - DAY) });
  await write(`companies/${CO}/appointments/call-3`, { title: 'Next month', contactId: one.id, contactName: 'Lead One', startAt: new Date(now + 30 * DAY), status: 'scheduled', createdAt: new Date(now - 40 * DAY) });
  await write(`companies/${CO}/contacts/buyer-1`, { name: 'Buyer Eleven', email: 'eleven@lead.test', source: 'Store', stage: 'customer', tags: ['Customer'], createdAt: new Date(now - 60 * DAY), lastPurchaseAt: new Date(now - DAY), lastPurchaseLabel: 'Work Less, Gain More', customerSince: new Date(now - DAY), purchaseCount: 1, lifetimeValue: 24 });
  await write(`companies/${CO}/contacts/recruit-1`, { name: 'Recruit Twelve', email: 'twelve@lead.test', source: 'Join the Team', stage: 'lead', tags: [], createdAt: new Date(now - 40 * DAY), recruitTrack: 'coach', recruitStage: 'interviewed', recruitStageAt: new Date(now - 20 * DAY) });
  await write(`companies/${CO}/contacts/recruit-2`, { name: 'Recruit Thirteen', email: 'thirteen@lead.test', source: 'Join the Team', stage: 'lead', tags: [], createdAt: new Date(now - 40 * DAY), recruitTrack: 'financial', recruitStage: 'applied', recruitStageAt: new Date(now - 2 * DAY) });
  await write(`companies/${CO}/tasks/late-1`, { title: 'Call Lead One about the Audit', status: 'open', dueAt: new Date(now - 3 * DAY), contactId: one.id });
  await write(`companies/${CO}/tasks/late-2`, { title: 'Done already', status: 'done', dueAt: new Date(now - 9 * DAY) });
  await write(`companies/${CO}/tasks/soon-1`, { title: 'Not due yet', status: 'open', dueAt: new Date(now + 3 * DAY) });

  const d = await digest.collectDigest(adminDb, now, { companyId: CO });
  const p = d.pipeline;
  assert(p && p.ok, 'the pipeline could not be read: ' + JSON.stringify(p && p.problems));
  const leads = (await list(`companies/${CO}/contacts`)).filter((c) => c.createdAt && c.createdAt.toMillis() >= now - 7 * DAY);
  assert(p.newLeads.length === leads.length && leads.length === 10, `new leads ${p.newLeads.length}, in the CRM ${leads.length}: ${leads.map((c) => `${c.email}/${c.source}`).join(', ')}`);
  // Nine leads from the forms above, plus the member account this file made:
  // a signup is a new contact too, with no recorded arrival.
  const count = (rows, name) => (rows.find((x) => x.name === name) || { count: 0 }).count;
  assert(count(p.bySource, 'Alignment Audit') === 1 && count(p.bySource, 'Newsletter') === 3 && count(p.bySource, 'Contact Form') === 2, JSON.stringify(p.bySource));
  assert(count(p.byChannel, 'Paid social') === 3 && count(p.byChannel, 'Organic search') === 1 && count(p.byChannel, 'Direct') === 2 && count(p.byChannel, 'Not recorded') === 1, JSON.stringify(p.byChannel));
  assert(p.hot.length === 3 && p.hot.some((h) => h.name === 'Exec Ten' && h.why === 'Priority Lead'), JSON.stringify(p.hot));
  assert(p.callsAhead.length === 1 && p.callsAhead[0].title === 'Alignment Audit' && p.callsAhead[0].with === 'Lead One', JSON.stringify(p.callsAhead));
  assert(p.bookedThisWeek === 1, 'booked this week: ' + p.bookedThisWeek);
  assert(p.buyers.length === 1 && p.buyers[0].name === 'Buyer Eleven' && p.buyers[0].first === true, JSON.stringify(p.buyers));
  assert(p.stuckRecruits.length === 1 && p.stuckRecruits[0].name === 'Recruit Twelve' && p.stuckRecruits[0].days === 20, JSON.stringify(p.stuckRecruits));
  assert(p.overdueTasks === 1 && p.oldestOverdue.title === 'Call Lead One about the Audit' && p.oldestOverdue.days === 3, JSON.stringify([p.overdueTasks, p.oldestOverdue]));

  const text = digest.renderText(d);
  for (const line of ['PIPELINE (CRM)', 'NEW LEADS BY SOURCE (10)', 'HOW THEY FOUND YOU', 'Paid social: 3', 'HOT LEADS (3)', 'CALLS IN THE NEXT 7 DAYS (1)', 'Buyer Eleven', 'Recruit Twelve', 'Call Lead One about the Audit']) {
    assert(text.includes(line), `the digest does not say "${line}":\n${text.slice(0, 1800)}`);
  }
  assert(!text.includes('—'), 'an em dash in the digest');
  assert(/10 new leads, 1 call ahead/.test(digest.digestSubject(d)), digest.digestSubject(d));
});

await t('with no CRM company, the digest says so and still sends the rest', async () => {
  const d = await digest.collectDigest(adminDb, Date.now(), { companyId: null });
  assert(d.pipeline && d.pipeline.ok === false, JSON.stringify(d.pipeline && d.pipeline.problems));
  const text = digest.renderText(d);
  assert(text.includes('The CRM is not set up yet.'), text.slice(0, 600));
  assert(text.includes('AT A GLANCE'), 'the member half of the digest is gone');
});

console.log('\n================ RESULTS ================');
results.forEach((r) => console.log(r[0], r[1], r[2] || ''));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`${results.length - failed}/${results.length} passed`);
await env.cleanup();
await app.delete();
capture.close();
process.exit(failed ? 1 : 0);
