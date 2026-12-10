// A refund, end to end, on the real emulators, with no Stripe account and no
// card. Signed charge.refunded and charge.dispute.created events are POSTed
// to the shipped stripeWebhook running in the Functions emulator, and the
// test checks what the buyer, the affiliate and the owner are then left with.
//
// The webhook has to ask Stripe which checkout a refunded payment belongs
// to. Here that question is answered by a local stand-in (the same server
// that captures outgoing email), which the functions reach because
// run-e2e.sh sets STRIPE_API_BASE and the client only honours it inside the
// emulator.
//
// What is pinned:
//   - a full refund takes back the course, what it unlocked and the book,
//     marks the purchase refunded, voids the unpaid commission and takes it
//     off the affiliate's totals, and emails the owner;
//   - access another standing purchase still covers is kept;
//   - a partial refund changes no access;
//   - a dispute holds the commission and leaves access alone;
//   - a refunded audiobook leaves the library;
//   - a charge with no checkout behind it changes nothing;
//   - Stripe retrying the event does nothing a second time.
//
// From tests/: `npm run e2e:refund` (writes fake secrets, removes them after).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const stripe = require(path.join(ROOT, 'functions', 'node_modules', 'stripe'))('sk_test_fake');

const PROJECT = 'demo-1p';
const WEBHOOK = `http://127.0.0.1:5001/${PROJECT}/us-central1/stripeWebhook`;
const WEBHOOK_SECRET = 'whsec_e2e_fake';
const CAPTURE_PORT = 8766;
const BOOK = 'i-cant-strategies-to-overcoming-your-limiting-beliefs';
const AUDIO = 'i-cant-audio';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name]); console.log('❌', name, '—', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── One local server: captured email, and a stand-in for Stripe ────────────
const emails = [];
const sessionsByIntent = new Map();   // payment_intent → checkout session
const stripeLookups = [];
const capture = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname.endsWith('/email_messages')) {
      emails.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { id: `msg_${emails.length}` } }));
      return;
    }
    // stripe.checkout.sessions.list({ payment_intent })
    if (req.method === 'GET' && url.pathname === '/v1/checkout/sessions') {
      const pi = url.searchParams.get('payment_intent');
      stripeLookups.push(pi);
      const s = sessionsByIntent.get(pi);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', url: '/v1/checkout/sessions', has_more: false, data: s ? [s] : [] }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `no stub for ${req.method} ${url.pathname}` } }));
  });
});
await new Promise((r) => capture.listen(CAPTURE_PORT, '127.0.0.1', r));

for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(WEBHOOK, { method: 'POST', body: '{}' });
    if (r.status === 400 || r.status === 503) break;
  } catch (e) { /* not yet */ }
  await sleep(1000);
}

// ── Seed ──────────────────────────────────────────────────────────────────
const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const users = ['r-full', 'r-two', 'r-partial', 'r-dispute', 'r-audio'];
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, `books/${BOOK}`), { title: 'I Can\'t Strategies To Overcoming Your Limiting Beliefs', author: 'Anthony Brown', status: 'live', version: '1' });
  await setDoc(doc(db, `books/${AUDIO}`), { title: 'I Can\'t: The Audiobook', author: 'Anthony Brown', status: 'live', format: 'audio', version: '1' });
  await setDoc(doc(db, 'courses/icant'), { title: 'I Can\'t: The Course', status: 'live', grantsBooks: [BOOK] });
  await setDoc(doc(db, 'courses/bundle-icant'), { title: 'The Complete I Can\'t Experience', status: 'live', kind: 'bundle', price: 197, shipsBook: false });
  await setDoc(doc(db, 'courses/bundle-icant-print'), { title: 'The Complete I Can\'t Experience + Paperback', status: 'live', kind: 'bundle', price: 227, shipsBook: true });
  await setDoc(doc(db, 'products/audiobook'), { name: 'I Can\'t: The Audiobook', type: 'audiobook', price: 9.99, status: 'live', sellable: true, grantsBooks: [AUDIO] });
  await setDoc(doc(db, 'affiliates/COACH1'), { uid: 'coach-1', commissionPercent: 20, totalSales: 0, totalCommission: 0, saleCount: 0 });
  for (const u of users) {
    await setDoc(doc(db, `users/${u}`), { email: `${u}@e2e.test`, displayName: 'Robin Refund', role: 'user' });
  }
});
async function read(pathStr) {
  let out = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = await getDoc(doc(ctx.firestore(), pathStr));
    out = s.exists() ? s.data() : null;
  });
  return out;
}

// ── Signed events, as Stripe would send them ──────────────────────────────
function session({ id, uid, amount, metadata }) {
  const s = {
    id, object: 'checkout.session', mode: 'payment', payment_status: 'paid',
    amount_total: amount, currency: 'usd', payment_intent: `pi_${id}`,
    client_reference_id: uid,
    customer_details: { email: `${uid}@e2e.test`, name: 'Robin Refund' },
    customer_email: `${uid}@e2e.test`,
    metadata: { uid, ...metadata }
  };
  sessionsByIntent.set(s.payment_intent, s);
  return s;
}
const event = (id, type, object) => ({
  id, object: 'event', type, api_version: '2024-10-28.acacia',
  created: Math.floor(Date.now() / 1000), livemode: false, data: { object }
});
const paid = (s) => event(`evt_paid_${s.id}`, 'checkout.session.completed', s);
const refund = (s, { amountRefunded, full, suffix = '' }) => event(`evt_refund_${s.id}${suffix}`, 'charge.refunded', {
  id: `ch_${s.id}`, object: 'charge', payment_intent: s.payment_intent,
  amount: s.amount_total, amount_refunded: amountRefunded, refunded: full,
  billing_details: { email: s.customer_email }
});
const dispute = (s) => event(`evt_dispute_${s.id}`, 'charge.dispute.created', {
  id: `dp_${s.id}`, object: 'dispute', payment_intent: s.payment_intent, amount: s.amount_total, status: 'needs_response'
});
async function post(ev) {
  const payload = JSON.stringify(ev);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': header }, body: payload });
  return { status: r.status, text: await r.text() };
}
async function buy(s) {
  const r = await post(paid(s));
  assert(r.status === 200, `purchase ${s.id} was not accepted: ${r.status} ${r.text}`);
}
const ownerMail = (needle) => emails.find((e) => /refund|dispute/i.test(e.subject || '') && JSON.stringify(e).includes(needle));

// ── 1. A full refund of a bundle sold through an affiliate ────────────────
const full = session({
  id: 'cs_full', uid: 'r-full', amount: 19700,
  metadata: { courseSlug: 'bundle-icant', enrollsAlso: 'icant', grantsBooks: BOOK, refCode: 'COACH1', refPercent: '20' }
});
await t('the purchase grants the bundle, its course and the book, and credits the affiliate', async () => {
  await buy(full);
  const u = await read('users/r-full');
  assert(u.enrolledCourseSlugs.includes('bundle-icant') && u.enrolledCourseSlugs.includes('icant'), JSON.stringify(u.enrolledCourseSlugs));
  assert(u.ownedBookIds.includes(BOOK), JSON.stringify(u.ownedBookIds));
  const ref = await read('affiliates/COACH1/referrals/cs_full');
  assert(ref && ref.status === 'pending' && ref.commission === 39.4, JSON.stringify(ref));
  const aff = await read('affiliates/COACH1');
  assert(aff.saleCount === 1 && aff.totalSales === 197 && aff.totalCommission === 39.4, JSON.stringify(aff));
});

await t('a full refund is accepted', async () => {
  const r = await post(refund(full, { amountRefunded: 19700, full: true }));
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  assert(stripeLookups.includes('pi_cs_full'), 'the webhook never asked which checkout the payment belonged to');
});

await t('full refund: the bundle, the course it unlocked and the book are all taken back', async () => {
  const u = await read('users/r-full');
  assert(!(u.enrolledCourseSlugs || []).includes('bundle-icant'), 'still enrolled in the bundle');
  assert(!(u.enrolledCourseSlugs || []).includes('icant'), 'still enrolled in the course the bundle unlocked');
  assert(!(u.ownedBookIds || []).includes(BOOK), 'the book is still in the library');
});

await t('full refund: the purchase is marked refunded with the amount', async () => {
  const p = await read('users/r-full/purchases/cs_full');
  assert(p && p.status === 'refunded' && p.refundedAmount === 197, JSON.stringify(p));
});

await t('full refund: the unpaid commission is voided and comes off the affiliate\'s totals', async () => {
  const ref = await read('affiliates/COACH1/referrals/cs_full');
  assert(ref.status === 'void' && ref.voidReason === 'refunded', JSON.stringify(ref));
  const aff = await read('affiliates/COACH1');
  assert(aff.saleCount === 0 && aff.totalSales === 0 && Math.abs(aff.totalCommission) < 0.001, JSON.stringify(aff));
});

await t('full refund: the owner is emailed what happened', async () => {
  const m = ownerMail('r-full@e2e.test');
  assert(m, 'no refund email captured: ' + JSON.stringify(emails.map((e) => e.subject)));
  assert(/Full refund: \$197\.00/.test(m.subject), 'subject: ' + m.subject);
  const body = JSON.stringify(m);
  assert(/Course access removed: bundle-icant, icant/.test(body), 'the email does not say what access was removed');
  assert(/commission for COACH1 was voided/.test(body), 'the email does not mention the commission');
});

await t('Stripe retrying the refund does nothing a second time', async () => {
  const before = emails.length;
  const r = await post(refund(full, { amountRefunded: 19700, full: true }));
  assert(r.status === 200 && /duplicate/.test(r.text), r.text);
  const aff = await read('affiliates/COACH1');
  assert(aff.saleCount === 0, 'the commission was taken off twice: ' + JSON.stringify(aff));
  assert(emails.length === before, 'a duplicate event sent another email');
});

// ── 2. Two purchases that cover the same course; one is refunded ──────────
const twoA = session({ id: 'cs_two_a', uid: 'r-two', amount: 19700, metadata: { courseSlug: 'bundle-icant', enrollsAlso: 'icant', grantsBooks: BOOK } });
const twoB = session({ id: 'cs_two_b', uid: 'r-two', amount: 22700, metadata: { courseSlug: 'bundle-icant-print', enrollsAlso: 'icant', grantsBooks: BOOK } });
await t('refunding one of two purchases keeps what the other still covers', async () => {
  await buy(twoA);
  await buy(twoB);
  const r = await post(refund(twoA, { amountRefunded: 19700, full: true }));
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  const u = await read('users/r-two');
  assert(!u.enrolledCourseSlugs.includes('bundle-icant'), 'the refunded bundle is still held');
  assert(u.enrolledCourseSlugs.includes('bundle-icant-print'), 'the other purchase was taken away');
  assert(u.enrolledCourseSlugs.includes('icant'), 'the course the standing purchase unlocks was taken away');
  assert(u.ownedBookIds.includes(BOOK), 'the book the standing purchase grants was taken away');
  assert((await read('users/r-two/purchases/cs_two_b')).status === 'paid', 'the other purchase was marked refunded');
});

// ── 3. A partial refund ───────────────────────────────────────────────────
const part = session({ id: 'cs_part', uid: 'r-partial', amount: 19700, metadata: { courseSlug: 'bundle-icant', enrollsAlso: 'icant', grantsBooks: BOOK } });
await t('a partial refund is recorded and changes no access', async () => {
  await buy(part);
  const r = await post(refund(part, { amountRefunded: 5000, full: false }));
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  const u = await read('users/r-partial');
  assert(u.enrolledCourseSlugs.includes('bundle-icant') && u.enrolledCourseSlugs.includes('icant'), 'access was removed on a partial refund');
  assert(u.ownedBookIds.includes(BOOK), 'the book was removed on a partial refund');
  const p = await read('users/r-partial/purchases/cs_part');
  assert(p.status === 'partially_refunded' && p.refundedAmount === 50, JSON.stringify(p));
  assert(/Partial refund: \$50\.00/.test((ownerMail('r-partial@e2e.test') || {}).subject || ''), 'no partial-refund email');
});

// ── 4. A dispute ──────────────────────────────────────────────────────────
const disp = session({
  id: 'cs_disp', uid: 'r-dispute', amount: 19700,
  metadata: { courseSlug: 'bundle-icant', enrollsAlso: 'icant', grantsBooks: BOOK, refCode: 'COACH1', refPercent: '20' }
});
await t('a dispute holds the commission and leaves access in place', async () => {
  await buy(disp);
  const r = await post(dispute(disp));
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  const u = await read('users/r-dispute');
  assert(u.enrolledCourseSlugs.includes('bundle-icant') && u.ownedBookIds.includes(BOOK), 'access was removed before the dispute was decided');
  assert((await read('users/r-dispute/purchases/cs_disp')).status === 'disputed', 'purchase not marked disputed');
  const ref = await read('affiliates/COACH1/referrals/cs_disp');
  assert(ref.status === 'held' && ref.heldReason === 'disputed', JSON.stringify(ref));
  const aff = await read('affiliates/COACH1');
  assert(aff.saleCount === 1, 'a held commission must stay on the totals until the dispute is decided: ' + JSON.stringify(aff));
  assert(/Dispute opened/.test((ownerMail('r-dispute@e2e.test') || {}).subject || ''), 'no dispute email');
});

// ── 5. A refunded audiobook ───────────────────────────────────────────────
const audio = session({ id: 'cs_audio', uid: 'r-audio', amount: 999, metadata: { productId: 'audiobook', grantsBooks: AUDIO } });
await t('a refunded audiobook leaves the library and its order is marked', async () => {
  await buy(audio);
  assert((await read('users/r-audio')).ownedBookIds.includes(AUDIO), 'the audiobook was never granted');
  const r = await post(refund(audio, { amountRefunded: 999, full: true }));
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  const u = await read('users/r-audio');
  assert(!(u.ownedBookIds || []).includes(AUDIO), 'the audiobook is still in the library');
  const o = await read('orders/cs_audio');
  assert(o && o.refundStatus === 'refunded' && o.refundedAmount === 9.99, JSON.stringify(o));
});

// ── 6. A charge with no checkout behind it ────────────────────────────────
await t('a refund on a payment with no checkout changes nothing and still tells the owner', async () => {
  const stray = event('evt_refund_stray', 'charge.refunded', {
    id: 'ch_stray', object: 'charge', payment_intent: 'pi_unknown', amount: 4200, amount_refunded: 4200, refunded: true,
    billing_details: { email: 'stranger@e2e.test' }
  });
  const r = await post(stray);
  assert(r.status === 200, `status ${r.status}: ${r.text}`);
  const m = ownerMail('stranger@e2e.test');
  assert(m && /No one-time checkout matched this charge/.test(JSON.stringify(m)), 'the owner was not told the charge could not be matched');
});

await env.cleanup();
await new Promise((r) => capture.close(r));
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
