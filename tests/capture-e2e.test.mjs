// Capture coverage, end to end on the real emulators.
//
// The shipped functions run in the Functions emulator. Email goes to a local
// capture server, so what is asserted is what would have been sent.
//
//   - An insurance inquiry keeps where it came from, tells the owner, and
//     rings the bell. A bookkeeping inquiry (a partner firm's lead) does not
//     ring it.
//   - An event registration, a product interest, an early-access signup, an
//     advance copy and a new member account each keep the first touch.
//   - A stranger typing a known address into a public form cannot replace the
//     name or the phone number already on the contact.
//   - A class sign-up becomes ONE contact, shared with the member account the
//     class backend creates, tagged with the class and the stage, with the
//     source the class form stored. A stage change is noted once. An
//     unsubscribe carries over. Nothing is sent to the person.
//   - Earlier class sign-ups are counted, then brought in, by an admin only.
//
// Run: `npm run e2e:capture` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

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

const app = adminSdk.initializeApp({ projectId: PROJECT }, 'capture-e2e');
const adminDb = adminSdk.firestore(app);
/** The public forms allow a handful an IP in ten minutes. This file sends more. */
async function clearRateLimits() {
  const snap = await adminDb.collection('rateLimits').get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

const owner = await account(OWNER_ADDRESS);
const outsider = await account('outsider@e2e.test');
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO, displayName: 'The Owner' });
await write(`users/${outsider.uid}`, { email: 'outsider@e2e.test', role: 'user', companyId: null, displayName: 'Out Sider' });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid] });

const contacts = () => list(`companies/${CO}/contacts`);
const byEmail = async (addr) => (await contacts()).filter((c) => c.email === addr);
const one = async (addr) => (await byEmail(addr))[0] || null;
const saved = async (addr) => { assert(await until(async () => !!(await one(addr))), `${addr} was not saved`); return one(addr); };
const timeline = (id) => list(`companies/${CO}/contacts/${id}/activities`);
const bell = async () => (await list(`users/${owner.uid}/notifications`)).filter((n) => n.type === 'hot_lead');
const signupBell = async () => (await list(`users/${owner.uid}/notifications`)).filter((n) => n.type === 'new_signup');
const ownerMail = (needle) => emails.filter((m) => /^New /.test(m.subject || '') && JSON.stringify(m).includes(needle));
const mailTo = (addr) => emails.filter((m) => JSON.stringify(m.to || '').includes(addr));

const AD = { source: 'facebook', medium: 'paid', campaign: 'coverage-jan', click: 'facebook', referrer: 'https://l.facebook.com/', landing: '/financial-services' };

// ── Insurance and financial services ────────────────────────────────────
let ins;
await t('an insurance inquiry from an ad keeps where it came from', async () => {
  const j = await call('registerServiceInterest', {
    service: 'insurance', name: 'Ines Cover', email: 'ines@lead.test', phone: '405-555-0101',
    notes: 'Term life for two', consent: true, attribution: AD
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  ins = await saved('ines@lead.test');
  assert(await until(async () => !!(await one('ines@lead.test')).attribution), 'no first touch was recorded');
  ins = await one('ines@lead.test');
  assert(ins.attribution.channel === 'Paid social', `channel is ${ins.attribution.channel}`);
  assert(ins.attribution.campaign === 'coverage-jan' && ins.attribution.landing === '/financial-services', JSON.stringify(ins.attribution));
  assert(ins.tags.includes('Campaign: coverage-jan'), `tags: ${ins.tags}`);
  const line = (await timeline(ins.id)).find((a) => a.type === 'service_interest');
  assert(line && line.meta.attribution.channel === 'Paid social', 'the timeline entry does not say where they came from');
});
await t('the owner\'s email says where the inquiry came from', async () => {
  assert(await until(() => ownerMail('ines@lead.test').length === 1), `owner emails: ${ownerMail('ines@lead.test').length}`);
  const m = JSON.stringify(ownerMail('ines@lead.test')[0]);
  assert(m.includes('Came from') && m.includes('Paid social') && m.includes('coverage-jan'), 'no "Came from" line');
});
await t('it rings the bell, with a link that opens the right CRM', async () => {
  assert(await until(async () => (await bell()).some((n) => /^Insurance inquiry: Ines Cover/.test(n.title))), 'no hot lead notification');
  const n = (await bell()).find((x) => /^Insurance inquiry/.test(x.title));
  assert(n.link.includes(`id=${ins.id}`) && n.link.includes(`companyId=${CO}`), `link is ${n.link}`);
  assert(texts.length === 0, 'a text was sent with texts switched off');
});
await t('a bookkeeping inquiry keeps its source and does not ring the bell', async () => {
  const before = (await bell()).length;
  const j = await call('registerServiceInterest', {
    service: 'bookkeeping', name: 'Bo Ledger', email: 'bo@lead.test', businessName: 'Ledger and Sons',
    attribution: { referrer: 'https://www.google.com/', landing: '/financial-services' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('bo@lead.test');
  assert(await until(async () => !!(await one('bo@lead.test')).attribution), 'no first touch');
  assert((await one('bo@lead.test')).attribution.channel === 'Organic search');
  await sleep(1500);
  assert((await bell()).length === before, 'a partner firm\'s lead rang the owner\'s bell');
});
await t('a public form cleans what it is sent', async () => {
  const j = await call('registerServiceInterest', {
    service: 'investments-waitlist', name: 'Mal Formed', email: 'mal@lead.test',
    attribution: { source: '<script>alert(1)</script>', campaign: 'x'.repeat(400), referrer: 'javascript:alert(1)', landing: 'https://evil.test/x' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const c = await saved('mal@lead.test');
  const raw = JSON.stringify(c);
  assert(!raw.includes('<script>') && !raw.includes('javascript:') && !raw.includes('evil.test'), 'unclean input was stored');
  assert(!c.attribution || (c.attribution.campaign || '').length <= 80, 'an unbounded value was stored');
});

// ── Events ──────────────────────────────────────────────────────────────
await t('an event registration from an email link keeps the campaign', async () => {
  await write('events/ev-open', { title: 'Alignment Briefing', createdByUid: owner.uid, startsAt: Date.now() + 86400000 });
  const j = await call('registerForEvent', {
    eventId: 'ev-open', name: 'Eve Entry', email: 'eve@lead.test',
    attribution: { source: 'newsletter', medium: 'email', campaign: 'jan-briefing', landing: '/events' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const c = await saved('eve@lead.test');
  assert(await until(async () => !!(await one('eve@lead.test')).attribution), 'no first touch');
  const got = await one('eve@lead.test');
  assert(got.attribution.channel === 'Email' && got.attribution.campaign === 'jan-briefing', JSON.stringify(got.attribution));
  assert(got.tags.includes('Alignment Briefing') && got.tags.includes('Campaign: jan-briefing'), `tags: ${got.tags}`);
  const line = (await timeline(c.id)).find((a) => a.type === 'event_registration');
  assert(line && line.meta.attribution && line.meta.attribution.channel === 'Email', 'the timeline entry lost the source');
});

// ── Product interest and early access ───────────────────────────────────
await t('a stranger using a known address cannot replace the name or phone, and the first touch stays', async () => {
  await write('products/p-journal', { name: 'Focus Journal', status: 'upcoming' });
  const j = await call('registerProductInterest', {
    productId: 'p-journal', name: 'Someone Else', email: 'ines@lead.test', phone: '999-000-0000',
    attribution: { source: 'tiktok', medium: 'social', campaign: 'journal-launch' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  assert(await until(async () => (await one('ines@lead.test')).tags.includes('Interest: Focus Journal')), 'the interest was not tagged');
  const c = await one('ines@lead.test');
  assert(c.name === 'Ines Cover', `name became ${c.name}`);
  assert(c.phone === '405-555-0101', `phone became ${c.phone}`);
  assert(c.attribution.channel === 'Paid social' && c.attribution.campaign === 'coverage-jan', 'the first touch was replaced');
  assert((await byEmail('ines@lead.test')).length === 1, 'a second contact was made');
});
await t('a product interest from someone new keeps its source', async () => {
  const j = await call('registerProductInterest', {
    productId: 'p-journal', name: 'Pia Product', email: 'pia@lead.test',
    attribution: { source: 'instagram', medium: 'social', campaign: 'journal-launch', landing: '/upcoming' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('pia@lead.test');
  assert(await until(async () => !!(await one('pia@lead.test')).attribution), 'no first touch');
  const c = await one('pia@lead.test');
  assert(c.attribution.channel === 'Organic social', `channel is ${c.attribution.channel}`);
  assert(c.tags.includes('Campaign: journal-launch'), `tags: ${c.tags}`);
});
await t('an early-access signup with nothing to say is recorded as Direct', async () => {
  const j = await call('joinEarlyAccess', { name: 'Earl Early', email: 'earl@lead.test', consent: false });
  assert(j.result && j.result.ok, JSON.stringify(j));
  await saved('earl@lead.test');
  assert(await until(async () => !!(await one('earl@lead.test')).attribution), 'no first touch');
  assert((await one('earl@lead.test')).attribution.channel === 'Direct');
});

// ── A new member account ────────────────────────────────────────────────
await t('a new member account keeps the visit that ended in the signup', async () => {
  await clearRateLimits();
  const m = await account('mia@member.test');
  await write(`users/${m.uid}`, { email: 'mia@member.test', displayName: 'Mia Member', role: 'user', companyId: null, tier: 'individual' });
  assert(await until(async () => !!((await read(`users/${m.uid}`)) || {}).crmContactId), 'the account never reached the CRM');
  const j = await call('submitOnboarding', {
    displayName: 'Mia Member', phone: '405-555-0144', marketingConsent: false,
    attribution: { source: 'google', medium: 'cpc', click: 'google', campaign: 'courses-search', landing: '/courses' }
  }, m.token);
  assert(j.result, JSON.stringify(j));
  assert(await until(async () => !!(await one('mia@member.test')).attribution), 'no first touch');
  const c = await one('mia@member.test');
  assert(c.attribution.channel === 'Paid search', `channel is ${c.attribution.channel}`);
  assert((await byEmail('mia@member.test')).length === 1, 'the member has two contacts');
});

// ── An advance copy ─────────────────────────────────────────────────────
await t('an advance copy keeps the visit that filled in the form, not the tap in the inbox', async () => {
  await clearRateLimits();
  await write('books/i-cant', { title: 'The Advance Book', status: 'live', version: '1' });
  await write('config/arc', { open: true, bookId: 'i-cant', limit: null });
  const j = await call('requestArcLink', {
    email: 'ari@reader.test', firstName: 'Ari', lastName: 'Reader', agreesToReview: true, consent: true,
    attribution: { source: 'bookstagram', medium: 'social', campaign: 'arc-wave-1', landing: '/arc' }
  });
  assert(j.result && j.result.ok, JSON.stringify(j));
  const pending = (await list('arcRequests')).find((r) => r.email === 'ari@reader.test');
  assert(pending && pending.attribution && pending.attribution.campaign === 'arc-wave-1', 'the request did not hold the source');
  const reader = await account('ari@reader.test');
  // What the /arc page does after the sign-in link: it makes the profile,
  // then claims straight away, while the new account is still on its way
  // into the CRM.
  await write(`users/${reader.uid}`, { email: 'ari@reader.test', role: 'user', companyId: null, tier: 'individual' });
  const claim = await call('claimArcCopy', { attribution: { source: 'inbox-tap', medium: 'email' } }, reader.token);
  assert(claim.result && claim.result.ok, JSON.stringify(claim));
  assert(await until(async () => { const c = await one('ari@reader.test'); return !!(c && c.attribution && c.tags && c.tags.includes('ARC Reader')); }), 'no first touch on the reader');
  const c = await one('ari@reader.test');
  assert(c.attribution.campaign === 'arc-wave-1' && c.attribution.source === 'bookstagram', JSON.stringify(c.attribution));
  assert(c.source === 'ARC Reader', `source is ${c.source}`);
});
await t('a first-time reader is one contact, not one for the account and one for the copy', async () => {
  await sleep(3000); // let the account's own trip into the CRM finish
  const all = await byEmail('ari@reader.test');
  assert(all.length === 1, `${all.length} contacts for one reader`);
  assert(all[0].tags.includes('Member') && all[0].tags.includes('ARC Reader'), `tags: ${all[0].tags}`);
});

// ── A class sign-up ─────────────────────────────────────────────────────
const SLUG = 'social-media-matrix';
const signup = (id) => `classes/${SLUG}/signups/${id}`;
const firstWrite = (over = {}) => ({
  firstName: 'Cleo', lastName: 'Class', email: 'cleo@class.test', phone: '405-555-0177',
  answers: {}, consent: { sms: false, marketing: false }, source: 'website',
  utm: { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'matrix-jan' },
  referrer: 'https://l.facebook.com/', landingPath: '/matrix?utm_source=facebook',
  stage: 'interest', ghlSynced: false, portalInvited: false, emailLog: [], unsubscribed: false,
  createdAt: Date.now(), ...over
});
let cleo;
await t('the first write of a class sign-up waits for the member account', async () => {
  await write(`classes/${SLUG}`, { name: 'The Social Media Matrix', status: 'open' });
  await write(signup('s-cleo'), firstWrite());
  await sleep(2500);
  assert(!(await one('cleo@class.test')), 'a contact was made before the member account existed');
});
await t('a class sign-up becomes one contact, shared with its member account', async () => {
  cleo = await account('cleo@class.test');
  // What the class backend writes to the profile, then to the sign-up.
  await write(`users/${cleo.uid}`, { email: 'cleo@class.test', displayName: 'Cleo Class', firstName: 'Cleo', lastName: 'Class', phone: '405-555-0177', role: 'user', companyId: null, tier: 'individual', source: 'class-signup' });
  await write(signup('s-cleo'), { ghlSynced: true, portalCreated: true, portalLinked: true, portalUid: cleo.uid, portalProjectId: PROJECT, portalError: null, portalInvited: true });
  assert(await until(async () => { const c = await one('cleo@class.test'); return !!(c && c.tags && c.tags.includes('Class Interest')); }, { tries: 120 }), 'the sign-up never reached the CRM');
  const all = await byEmail('cleo@class.test');
  assert(all.length === 1, `${all.length} contacts for one person`);
  const c = all[0];
  assert(c.tags.includes('Class: The Social Media Matrix') && c.tags.includes('Member'), `tags: ${c.tags}`);
  assert(c.tags.includes('Campaign: matrix-jan'), `tags: ${c.tags}`);
  assert(c.memberUid === cleo.uid, 'the contact is not linked to the account');
  assert(c.source === 'Class Signup', `source is ${c.source}`);
  assert(c.attribution && c.attribution.channel === 'Paid social' && c.attribution.landing === '/matrix', JSON.stringify(c.attribution));
  const lines = (await timeline(c.id)).filter((a) => a.type === 'class_signup');
  assert(lines.length === 1 && lines[0].description === 'Signed up for The Social Media Matrix', JSON.stringify(lines.map((l) => l.description)));
});
await t('nothing was sent to the person by the mirror, and the owner was not alerted', async () => {
  const toCleo = mailTo('cleo@class.test').filter((m) => !/welcome/i.test(JSON.stringify(m.custom_args || m.customArgs || m.metadata || '')));
  // The only mail an account gets is the portal's own welcome, from onUserCreated.
  assert(toCleo.length === 0 || toCleo.every((m) => /welcome/i.test(m.subject || '')), `unexpected mail: ${toCleo.map((m) => m.subject)}`);
  assert(ownerMail('cleo@class.test').length === 0, 'the owner was emailed about a class sign-up');
  assert(!(await bell()).some((n) => /Cleo/.test(n.title)), 'a class sign-up rang as a hot lead');
});
await t('the admins hear about the class sign-up once, by the class and not as a plain member', async () => {
  assert(await until(async () => (await signupBell()).some((n) => n.title === 'Class sign-up: Cleo Class')), 'no sign-up notification');
  const rows = (await signupBell()).filter((n) => /Cleo/.test(n.title));
  assert(rows.length === 1, `rows: ${rows.map((n) => n.title).join(' | ')}`);
  const c = await one('cleo@class.test');
  assert(rows[0].preview === 'The Social Media Matrix' && rows[0].link === `/contact.html?id=${c.id}`, JSON.stringify(rows[0]));
  assert((await list(`users/${outsider.uid}/notifications`)).length === 0, 'someone who is not an admin was told');
});
await t('rewriting the record for an email log changes nothing', async () => {
  const c = await one('cleo@class.test');
  const before = (await timeline(c.id)).length;
  await write(signup('s-cleo'), { emailLog: [{ type: 'reminder', ok: true, at: new Date().toISOString() }] });
  await sleep(2500);
  assert((await timeline(c.id)).length === before, 'the timeline grew');
  assert((await byEmail('cleo@class.test')).length === 1);
});
await t('paying makes them a student, noted once', async () => {
  await write(signup('s-cleo'), { stage: 'paid' });
  assert(await until(async () => (await one('cleo@class.test')).tags.includes('Class Student'), { tries: 120 }), 'no Class Student tag');
  await write(signup('s-cleo'), { stage: 'enrolled' });
  await sleep(2500);
  const c = await one('cleo@class.test');
  const lines = await timeline(c.id);
  assert(lines.filter((a) => a.type === 'class_enrolled').length === 1, 'the enrolment was noted more than once');
  assert(lines.filter((a) => a.type === 'class_signup').length === 1, 'the sign-up was noted again');
  assert(c.attribution.campaign === 'matrix-jan', 'the first touch changed');
  const rows = (await signupBell()).filter((n) => /Cleo/.test(n.title)).map((n) => n.title).sort();
  assert(rows.join(' | ') === 'Class sign-up: Cleo Class | Class student: Cleo Class', `rows: ${rows.join(' | ')}`);
});
await t('an unsubscribe from class emails carries over', async () => {
  await write(signup('s-cleo'), { unsubscribed: true });
  assert(await until(async () => (await one('cleo@class.test')).emailOptOut === true, { tries: 120 }), 'the CRM would still email them');
  assert((await one('cleo@class.test')).emailOptOutSource === 'class-unsubscribe');
});
await t('a sign-up whose account could not be made still becomes a contact', async () => {
  await write(signup('s-wren'), firstWrite({ firstName: 'Wren', lastName: 'Waitlist', email: 'wren@class.test', phone: '', stage: 'waitlist', utm: {}, referrer: '', landingPath: '/matrix' }));
  await write(signup('s-wren'), { portalCreated: false, portalLinked: false, portalUid: null, portalError: 'account creation failed' });
  assert(await until(async () => !!(await one('wren@class.test')), { tries: 160 }), 'no contact');
  const c = await one('wren@class.test');
  assert(c.source === 'Class Signup' && c.name === 'Wren Waitlist', JSON.stringify({ source: c.source, name: c.name }));
  assert(c.tags.includes('Class Waitlist') && c.tags.includes('Class: The Social Media Matrix'), `tags: ${c.tags}`);
  assert((await timeline(c.id)).some((a) => a.description === 'Joined the waitlist for The Social Media Matrix'));
});
await t('a class form typed with a known address cannot replace that contact\'s phone', async () => {
  await write(signup('s-ines'), firstWrite({ firstName: 'Not', lastName: 'Ines', email: 'ines@lead.test', phone: '111-222-3333', utm: {}, referrer: '' }));
  await write(signup('s-ines'), { portalCreated: false, portalUid: null, portalError: 'account creation failed' });
  assert(await until(async () => (await one('ines@lead.test')).tags.includes('Class Interest'), { tries: 160 }), 'the sign-up was not tagged');
  const c = await one('ines@lead.test');
  assert(c.name === 'Ines Cover' && c.phone === '405-555-0101', `name ${c.name}, phone ${c.phone}`);
  assert(c.source === 'Financial Services', `source became ${c.source}`);
  assert(c.attribution.campaign === 'coverage-jan', 'the first touch was replaced');
});
await t('the owner signing up for a class does not become a contact', async () => {
  await write(signup('s-owner'), firstWrite({ firstName: 'The', lastName: 'Owner', email: OWNER_ADDRESS, portalCreated: false, portalUid: null }));
  await sleep(2500);
  assert(!(await one(OWNER_ADDRESS)), 'the owner is a contact in their own CRM');
});

// ── Earlier sign-ups ────────────────────────────────────────────────────
await t('bringing in earlier sign-ups needs an admin of the academy CRM', async () => {
  const anon = await call('syncClassSignupsToCrm', { companyId: CO, dryRun: true });
  assert(anon.error && anon.error.status === 'UNAUTHENTICATED', JSON.stringify(anon));
  const out = await call('syncClassSignupsToCrm', { companyId: CO, dryRun: true }, outsider.token);
  assert(out.error && out.error.status === 'PERMISSION_DENIED', JSON.stringify(out));
});
await t('a count changes nothing', async () => {
  // A record from before the mirror: the class backend's old single write.
  await write(signup('s-old'), firstWrite({ firstName: 'Olga', lastName: 'Earlier', email: 'olga@class.test', stage: 'paid', utm: { utm_source: 'newsletter', utm_medium: 'email' }, referrer: '' }));
  await sleep(2000);
  assert(!(await one('olga@class.test')), 'the trigger acted on a first write');
  const j = await call('syncClassSignupsToCrm', { companyId: CO, dryRun: true }, owner.token);
  assert(j.result && j.result.dryRun === true, JSON.stringify(j));
  assert(j.result.signups === 5 && j.result.synced === 4 && j.result.skipped === 1, JSON.stringify(j.result));
  assert(!(await one('olga@class.test')), 'a count made a contact');
});
await t('bringing them in adds the earlier sign-up and repeats nothing', async () => {
  const cleoLines = (await timeline((await one('cleo@class.test')).id)).length;
  // A sequence the owner has running for class students. The backfill files
  // history: it must not send "thanks for signing up" to last year's class.
  await write(`companies/${CO}/sequences/e2e-class-students`, {
    name: 'E2E class students', active: true, trigger: { type: 'tag_added', value: 'Class Student' },
    steps: [{ type: 'task', delayHours: 0, title: 'E2E: call the student' }]
  });
  const j = await call('syncClassSignupsToCrm', { companyId: CO, dryRun: false }, owner.token);
  assert(j.result && j.result.synced === 4 && j.result.failed === 0, JSON.stringify(j));
  const c = await saved('olga@class.test');
  assert(c.tags.includes('Class Student') && c.source === 'Class Signup', JSON.stringify({ tags: c.tags, source: c.source }));
  assert(c.attribution && c.attribution.channel === 'Email', JSON.stringify(c.attribution));
  assert((await timeline(c.id)).some((a) => a.type === 'class_enrolled'));
  assert((await timeline((await one('cleo@class.test')).id)).length === cleoLines, 'a second run repeated the timeline');
  assert((await byEmail('cleo@class.test')).length === 1 && (await byEmail('ines@lead.test')).length === 1, 'a duplicate contact was made');
  const again = await call('syncClassSignupsToCrm', { companyId: CO, dryRun: false }, owner.token);
  assert(again.result && again.result.failed === 0, JSON.stringify(again));
  assert((await timeline(c.id)).filter((a) => a.type === 'class_enrolled').length === 1, 'running it twice noted the enrolment twice');
});
await t('bringing them in starts no sequence, and a sign-up after it still does', async () => {
  await sleep(4000); // long enough for a contact trigger to have enrolled someone
  const started = (await list(`companies/${CO}/enrollments`)).filter((e) => e.sequenceId === 'e2e-class-students');
  assert(started.length === 0, `the backfill enrolled ${started.length}: ${started.map((e) => e.contactName).join(', ')}`);
  assert(!(await contacts()).some((c) => c._automationSuppressed === true), 'a contact was left with automations switched off');
  // The live path is untouched: a student who pays today is enrolled.
  await write(signup('s-live'), firstWrite({ firstName: 'Lena', lastName: 'Today', email: 'lena@class.test', phone: '', stage: 'paid', utm: {}, referrer: '' }));
  await write(signup('s-live'), { portalCreated: false, portalLinked: false, portalUid: null, portalError: 'account creation failed' });
  assert(await until(async () => !!(await one('lena@class.test')), { tries: 160 }), 'no contact for the live sign-up');
  const lena = await one('lena@class.test');
  assert(await until(async () => (await list(`companies/${CO}/enrollments`)).some((e) => e.sequenceId === 'e2e-class-students' && e.contactId === lena.id)), 'a live sign-up no longer starts the sequence');
});
await t('bringing them in rang no bell, and the live sign-up did', async () => {
  const rows = (await signupBell()).map((n) => n.title);
  assert(!rows.some((x) => /Olga/.test(x)), `the backfill rang the bell: ${rows.join(' | ')}`);
  assert(await until(async () => (await signupBell()).some((n) => n.title === 'Class student: Lena Today')), 'no notification for the live sign-up');
});
await t('a new member account reaches the admins', async () => {
  const mia = await account('mia@member.test');
  await write(`users/${mia.uid}`, { email: 'mia@member.test', displayName: 'Mia Member', role: 'user', companyId: null, tier: 'individual' });
  assert(await until(async () => (await signupBell()).some((n) => n.title === 'New member: Mia Member'), { tries: 120 }), 'no notification for a new member');
  const c = await one('mia@member.test');
  const row = (await signupBell()).find((n) => n.title === 'New member: Mia Member');
  assert(row.link === `/contact.html?id=${c.id}` && row.read === false, JSON.stringify(row));
});
await t('no text was sent anywhere in this file', async () => {
  assert(texts.length === 0, `${texts.length} texts`);
});

const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
failed.forEach((f) => console.log('FAILED:', f[1], '\n   ', f[2]));
await env.cleanup();
await adminSdk.app('capture-e2e').delete();
capture.close();
process.exit(failed.length ? 1 : 0);
