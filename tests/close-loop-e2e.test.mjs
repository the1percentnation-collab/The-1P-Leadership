// Bookings and purchases close the loop, end to end on the real emulators.
// The shipped triggers, the Google Calendar sync, the Stripe webhook and the
// hand-sale callable run in the Functions emulator. Email goes to a local
// capture server, which also stands in for Google Calendar.
//
//   - A lead who books leaves the follow-up sequence, a sequence marked to
//     keep going keeps going, and the "starts on a booking" sequence sends.
//   - Moving the time, cancelling and restoring, or logging a past meeting is
//     not a new booking.
//   - A booking that arrives from Google lands on the guest, never on the
//     calendar's own account, and ends the guest's follow-ups.
//   - A stranger who books on the booking page becomes a contact. A stranger
//     on an ordinary meeting does not.
//   - A paid Stripe checkout makes the buyer a customer once, stops the
//     selling sequences, leaves a hand-worked deal's stage alone, and a 100%
//     coupon changes nothing.
//   - A book sold by hand counts when it is paid, and only once.
//
// Run: `npm run e2e:close-loop` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const stripe = require(path.join(ROOT, 'functions', 'node_modules', 'stripe'))('sk_test_fake');
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const WEBHOOK = `${FN}/stripeWebhook`;
const WEBHOOK_SECRET = 'whsec_e2e_fake';
// The academy company is whichever one the owner's account belongs to, and
// the owner is named in the functions source. Read from there, not repeated.
const OWNER_ADDRESS = /const OWNER_EMAIL = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'functions', 'index.js'), 'utf8'))[1];
const CO = 'co-academy';   // the academy: bookings typed into the CRM, purchases
const GCO = 'co-calendar'; // a company with Google Calendar connected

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

// ── What the functions think is Telnyx, and Google Calendar ───────────────
const emails = [];
let calendarItems = [];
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
    if (req.method === 'GET' && req.url.startsWith('/calendar/v3/calendars/primary/events')) {
      res.writeHead(200); res.end(JSON.stringify({ items: calendarItems, nextSyncToken: `tok_${Date.now()}` }));
      return;
    }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));
const seqMail = (companyId, addr) => emails.filter((m) => m.metadata && m.metadata.type === 'sequence'
  && m.metadata.companyId === companyId && JSON.stringify(m.to).includes(addr));

for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(WEBHOOK, { method: 'POST', body: '{}' });
    if (r.status === 400 || r.status === 503) break; // up: rejects an unsigned body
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
  await fetch(`${AUTH}/accounts:update?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: j.localId, customAttributes: JSON.stringify(claims) })
  });
  const s = await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  return { token: (await s.json()).idToken, uid: j.localId };
}

const owner = await account(OWNER_ADDRESS, { role: 'owner' });
await write(`users/${owner.uid}`, { email: OWNER_ADDRESS, role: 'owner', companyId: CO });
await write(`companies/${CO}`, { name: 'The One Percent', adminUids: [owner.uid], email: { replyTo: 'reply@reply.e2e.test' } });
await write(`companies/${GCO}`, { name: 'Calendar Co', adminUids: [owner.uid] });

const DAY = 24 * 3600 * 1000;
const email = (subject, delayHours = 0) => ({ channel: 'email', delayHours, subject, body: `Hi {{firstName}}. ${subject}.` });
const steps = (...list) => list.map((s, i) => ({ order: i, ...s }));
// The four kinds of sequence, in both companies.
for (const co of [CO, GCO]) {
  await write(`companies/${co}/sequences/nurture`, {
    name: 'Audit nurture', active: true, trigger: { type: 'manual', value: null },
    steps: steps(email('Still thinking it over', 24), email('Last note', 72))
  });
  await write(`companies/${co}/sequences/onboarding`, {
    name: 'Course onboarding', active: true, trigger: { type: 'manual', value: null },
    stopOnBooking: false, stopOnPurchase: false,
    steps: steps(email('Lesson two is open', 24))
  });
  await write(`companies/${co}/sequences/confirm`, {
    name: 'Call confirmation', active: true, trigger: { type: 'appointment_booked', value: null },
    steps: steps(email('Your time is set'), email('One question before we meet', 24))
  });
  await write(`companies/${co}/sequences/thanks`, {
    name: 'After any purchase', active: true, trigger: { type: 'purchase', value: null },
    steps: steps(email('Thank you for your order'), email('How is it going', 72))
  });
  await write(`companies/${co}/sequences/signed`, {
    name: 'After a book sold by hand', active: true, trigger: { type: 'purchase', value: 'hand-sale' },
    steps: steps(email('Your signed copy'), email('Would you leave a review', 240))
  });
}
// A contact already part-way through the selling sequence and the onboarding
// one, both waiting on a step that is due tomorrow.
async function lead(co, id, fields) {
  await write(`companies/${co}/contacts/${id}`, { name: id, stage: 'new', tags: [], ...fields });
  for (const seq of ['nurture', 'onboarding']) {
    await write(`companies/${co}/enrollments/${id}-${seq}`, {
      sequenceId: seq, sequenceName: seq, contactId: id, contactName: fields.name || id,
      status: 'active', currentStep: 0, nextRunAt: new Date(Date.now() + DAY),
      source: 'manual', enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date()
    });
  }
}
const appointment = (contactId, extra = {}) => ({
  title: 'Alignment Audit', contactId, contactName: contactId, startAt: new Date(Date.now() + 2 * DAY),
  durationMin: 45, location: null, status: 'scheduled', ownerUid: owner.uid, notes: null,
  inviteContact: false, remindedAt: null, createdAt: new Date(), updatedAt: new Date(), createdBy: owner.uid, ...extra
});
const enrollmentsOf = async (co, contactId) => (await list(`companies/${co}/enrollments`)).filter((e) => e.contactId === contactId);
const one = (rows, sequenceId) => rows.find((e) => e.sequenceId === sequenceId);

// ── Bookings made in the CRM ──────────────────────────────────────────────
await t('a lead who books leaves the selling sequence and gets the confirmation', async () => {
  await lead(CO, 'bo', { name: 'Bo Booker', email: 'bo@lead.test' });
  await write(`companies/${CO}/appointments/bo-audit`, appointment('bo'));
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(CO, 'bo'); return one(rows, 'nurture').status === 'stopped'; }),
    'the selling sequence kept running: ' + JSON.stringify(rows && one(rows, 'nurture')));
  assert(one(rows, 'nurture').stoppedReason === 'booked an appointment', one(rows, 'nurture').stoppedReason);
  assert(one(rows, 'onboarding').status === 'active', 'a sequence set to keep going was stopped');
  assert(await until(() => seqMail(CO, 'bo@lead.test').length > 0), 'no confirmation was sent');
  const m = seqMail(CO, 'bo@lead.test');
  assert(m.length === 1 && m[0].subject === 'Your time is set', JSON.stringify(m.map((x) => x.subject)));
  assert(await until(async () => { rows = await enrollmentsOf(CO, 'bo'); return one(rows, 'confirm') && one(rows, 'confirm').currentStep === 1; }),
    'the confirmation sequence did not move on');
  assert(one(rows, 'confirm').status === 'active', 'the booking stopped the sequence it started');
  const acts = await list(`companies/${CO}/contacts/bo/activities`);
  assert(acts.some((a) => a.type === 'sequence_stopped' && /booked an appointment/.test(a.description)), JSON.stringify(acts.map((a) => a.description)));
});

await t('moving the time, or cancelling and restoring, is not a second booking', async () => {
  await write(`companies/${CO}/appointments/bo-audit`, { startAt: new Date(Date.now() + 3 * DAY), notes: 'moved a day' });
  await sleep(2500);
  await write(`companies/${CO}/appointments/bo-audit`, { status: 'canceled' });
  await sleep(1500);
  await write(`companies/${CO}/appointments/bo-audit`, { status: 'scheduled' });
  await sleep(3500);
  const rows = await enrollmentsOf(CO, 'bo');
  assert(rows.filter((e) => e.sequenceId === 'confirm').length === 1, 'enrolled in the confirmation twice');
  assert(one(rows, 'confirm').status === 'active', 'the confirmation sequence was stopped by its own booking: ' + JSON.stringify(one(rows, 'confirm')));
  assert(seqMail(CO, 'bo@lead.test').length === 1, 'the confirmation went out again');
});

await t('a meeting logged after the fact stops nothing and confirms nothing', async () => {
  await lead(CO, 'pat', { name: 'Pat Past', email: 'pat@lead.test' });
  await write(`companies/${CO}/appointments/pat-met`, appointment('pat', { startAt: new Date(Date.now() - DAY) }));
  await sleep(4000);
  const rows = await enrollmentsOf(CO, 'pat');
  assert(one(rows, 'nurture').status === 'active', 'a past meeting stopped the sequence');
  assert(!one(rows, 'confirm') && !seqMail(CO, 'pat@lead.test').length, 'a past meeting sent a confirmation');
});

await t('an open slot counts once a contact is put on it', async () => {
  await lead(CO, 'cy', { name: 'Cy Later', email: 'cy@lead.test' });
  await write(`companies/${CO}/appointments/open-slot`, appointment(null, { contactName: null }));
  await sleep(2500);
  assert(one(await enrollmentsOf(CO, 'cy'), 'nurture').status === 'active', 'stopped before the contact was attached');
  await write(`companies/${CO}/appointments/open-slot`, { contactId: 'cy', contactName: 'Cy Later' });
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(CO, 'cy'); return one(rows, 'nurture').status === 'stopped'; }), 'attaching the contact did nothing');
  assert(await until(() => seqMail(CO, 'cy@lead.test').length === 1), 'no confirmation after the contact was attached');
});

// ── Bookings that arrive from Google Calendar ─────────────────────────────
await write(`companies/${GCO}/private/googleOAuth`, {
  refreshToken: 'rt-e2e', accessToken: 'at-e2e', accessTokenExpiry: Date.now() + 3600 * 1000,
  calendarId: 'primary', connectedBy: owner.uid,
  watchChannelId: 'chan-e2e', watchResourceId: 'res-e2e', watchExpiry: Date.now() + 5 * DAY
});
const SELF = { email: 'host@calendar.test', self: true, organizer: true, responseStatus: 'accepted' };
const calendarEvent = (id, guests, extra = {}) => ({
  id, etag: `"${id}-1"`, status: 'confirmed', summary: 'The 1P Nation call',
  start: { dateTime: new Date(Date.now() + 2 * DAY).toISOString() },
  end: { dateTime: new Date(Date.now() + 2 * DAY + 45 * 60000).toISOString() },
  attendees: [SELF, ...guests], ...extra
});
async function googlePush() {
  const r = await fetch(`${FN}/googleCalendarPush`, {
    method: 'POST',
    headers: { 'X-Goog-Channel-ID': 'chan-e2e', 'X-Goog-Resource-ID': 'res-e2e', 'X-Goog-Channel-Token': GCO, 'X-Goog-Resource-State': 'exists' }
  });
  return r.status;
}
const apptFor = async (eventId) => (await list(`companies/${GCO}/appointments`)).find((a) => a.googleEventId === eventId);

await t('a booking from Google lands on the guest, not on the calendar\'s own account', async () => {
  // The calendar owner is also a contact here, and is first on the attendee
  // list, which is how every booking used to end up on the wrong person.
  await write(`companies/${GCO}/contacts/host`, { name: 'The Host', email: 'host@calendar.test', stage: 'new', tags: [] });
  await lead(GCO, 'gil', { name: 'Gil Guest', email: 'gil@lead.test' });
  calendarItems = [calendarEvent('ev-gil', [{ email: 'Gil@Lead.test', displayName: 'Gil Guest', responseStatus: 'accepted' }])];
  assert(await googlePush() === 200, 'the calendar push was refused');
  let appt;
  assert(await until(async () => { appt = await apptFor('ev-gil'); return !!appt; }), 'the event never became an appointment');
  assert(appt.contactId === 'gil', `attached to ${appt.contactId}`);
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(GCO, 'gil'); return one(rows, 'nurture').status === 'stopped'; }),
    'the guest kept getting follow-ups after booking');
  assert(one(rows, 'onboarding').status === 'active', 'a sequence set to keep going was stopped');
  assert(await until(() => seqMail(GCO, 'gil@lead.test').length === 1), 'no confirmation for a calendar booking');
  const acts = await list(`companies/${GCO}/contacts/gil/activities`);
  assert(acts.some((a) => a.type === 'appointment_created' && /^Booked: The 1P Nation call/.test(a.description)), JSON.stringify(acts.map((a) => a.description)));
});

await t('a stranger who books on the booking page becomes a contact with the booking on it', async () => {
  calendarItems = [calendarEvent('ev-nova', [{ email: 'nova@new.test', displayName: 'Nova New' }],
    { description: 'Reschedule or cancel: https://scheduler.zoom.us/d/abc123/manage' })];
  assert(await googlePush() === 200, 'the calendar push was refused');
  let appt;
  assert(await until(async () => { appt = await apptFor('ev-nova'); return !!(appt && appt.contactId); }), 'no contact on the appointment: ' + JSON.stringify(appt));
  const c = await read(`companies/${GCO}/contacts/${appt.contactId}`);
  assert(c.email === 'nova@new.test' && c.name === 'Nova New' && c.source === 'Booking Page' && c.stage === 'new', JSON.stringify(c));
  assert(await until(() => seqMail(GCO, 'nova@new.test').length === 1), 'no confirmation for a new booker');
});

await t('a stranger on an ordinary meeting does not become a contact', async () => {
  const before = (await list(`companies/${GCO}/contacts`)).length;
  calendarItems = [calendarEvent('ev-lunch', [{ email: 'friend@elsewhere.test', displayName: 'A Friend' }], { summary: 'Lunch' })];
  assert(await googlePush() === 200, 'the calendar push was refused');
  let appt;
  assert(await until(async () => { appt = await apptFor('ev-lunch'); return !!appt; }), 'the event never became an appointment');
  await sleep(1500);
  assert(appt.contactId === null, `attached to ${appt.contactId}`);
  assert((await list(`companies/${GCO}/contacts`)).length === before, 'a contact was created from an ordinary meeting');
});

// ── Purchases through Stripe ──────────────────────────────────────────────
await write('courses/icant', { title: 'The I Can\'t Course', status: 'live' });
function checkoutEvent({ id, eventId, uid, email: addr, amount, type = 'checkout.session.completed' }) {
  const session = {
    id, object: 'checkout.session', mode: 'payment', payment_status: 'paid',
    amount_total: amount, currency: 'usd', client_reference_id: uid,
    customer_details: { email: addr, name: 'Name On Card' }, customer_email: addr,
    metadata: { courseSlug: 'icant', uid, grantsBooks: '' }
  };
  return { id: eventId || `evt_${id}`, object: 'event', type, api_version: '2024-06-20', created: Math.floor(Date.now() / 1000), livemode: false, data: { object: session } };
}
async function post(event) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': header }, body: payload });
  return r.status;
}

await t('a paid checkout makes the buyer a customer and stops the selling sequence', async () => {
  await lead(CO, 'pam', { name: 'Pam Payer', email: 'pam@buyer.test' });
  assert(await post(checkoutEvent({ id: 'cs_pam', uid: 'uid-pam', email: 'pam@buyer.test', amount: 19700 })) === 200, 'the webhook refused the event');
  let c;
  assert(await until(async () => { c = await read(`companies/${CO}/contacts/pam`); return c.stage === 'customer'; }), 'still ' + (c && c.stage));
  assert(c.tags.includes('Customer') && c.lifetimeValue === 197 && c.purchaseCount === 1 && c.customerSince && c.lastPurchaseAt, JSON.stringify(c));
  assert(c.name === 'Pam Payer', `the name on the card replaced the contact's name: ${c.name}`);
  const rows = await enrollmentsOf(CO, 'pam');
  assert(one(rows, 'nurture').status === 'stopped' && one(rows, 'nurture').stoppedReason === 'made a purchase', JSON.stringify(one(rows, 'nurture')));
  assert(one(rows, 'onboarding').status === 'active', 'a sequence set to keep going was stopped');
  assert(one(rows, 'thanks') && one(rows, 'thanks').status === 'active', 'the after-purchase sequence did not start, or was stopped');
  assert(!one(rows, 'signed'), 'a course buyer got the hand-sale sequence');
  assert(await until(() => seqMail(CO, 'pam@buyer.test').some((m) => m.subject === 'Thank you for your order')), 'no thank-you');
  const acts = await list(`companies/${CO}/contacts/pam/activities`);
  assert(acts.some((a) => a.type === 'purchase' && a.description === 'Bought The I Can\'t Course ($197.00)'), JSON.stringify(acts.map((a) => a.description)));
});

await t('the same order reported a second time is counted once', async () => {
  // Stripe sends a second event type for the same session when a delayed
  // payment clears. It is a new event, so the event guard lets it through.
  const again = checkoutEvent({ id: 'cs_pam', eventId: 'evt_cs_pam_cleared', uid: 'uid-pam', email: 'pam@buyer.test', amount: 19700, type: 'checkout.session.async_payment_succeeded' });
  assert(await post(again) === 200, 'the webhook refused the event');
  await sleep(4000);
  const c = await read(`companies/${CO}/contacts/pam`);
  assert(c.lifetimeValue === 197 && c.purchaseCount === 1, JSON.stringify({ ltv: c.lifetimeValue, n: c.purchaseCount }));
  const rows = await enrollmentsOf(CO, 'pam');
  assert(rows.filter((e) => e.sequenceId === 'thanks').length === 1 && one(rows, 'thanks').status === 'active', 'the thank-you sequence was restarted or stopped');
  assert(seqMail(CO, 'pam@buyer.test').filter((m) => m.subject === 'Thank you for your order').length === 1, 'thanked twice');
});

await t('a deal being worked by hand keeps its stage', async () => {
  await lead(CO, 'ned', { name: 'Ned Negotiating', email: 'ned@buyer.test', stage: 'negotiating' });
  assert(await post(checkoutEvent({ id: 'cs_ned', uid: 'uid-ned', email: 'ned@buyer.test', amount: 1499 })) === 200, 'the webhook refused the event');
  let c;
  assert(await until(async () => { c = await read(`companies/${CO}/contacts/ned`); return (c.tags || []).includes('Customer'); }), 'not tagged');
  assert(c.stage === 'negotiating' && c.lifetimeValue === 14.99, JSON.stringify({ stage: c.stage, ltv: c.lifetimeValue }));
});

await t('a 100% coupon is not a purchase', async () => {
  await lead(CO, 'fay', { name: 'Fay Free', email: 'fay@buyer.test' });
  assert(await post(checkoutEvent({ id: 'cs_fay', uid: 'uid-fay', email: 'fay@buyer.test', amount: 0 })) === 200, 'the webhook refused the event');
  await sleep(4000);
  const c = await read(`companies/${CO}/contacts/fay`);
  assert(c.stage === 'new' && !(c.tags || []).includes('Customer') && !c.lifetimeValue, JSON.stringify(c));
  assert(one(await enrollmentsOf(CO, 'fay'), 'nurture').status === 'active', 'a free order stopped the sequence');
});

await t('a buyer the CRM has never seen becomes a customer contact', async () => {
  assert(await post(checkoutEvent({ id: 'cs_zed', uid: 'uid-zed', email: 'zed@buyer.test', amount: 4900 })) === 200, 'the webhook refused the event');
  let c;
  assert(await until(async () => {
    c = (await list(`companies/${CO}/contacts`)).find((x) => x.email === 'zed@buyer.test');
    return c && c.stage === 'customer';
  }), 'no customer contact: ' + JSON.stringify(c));
  assert(c.source === 'Purchase' && c.name === 'Name On Card' && c.lifetimeValue === 49, JSON.stringify(c));
});

// ── Books sold by hand ────────────────────────────────────────────────────
await write('products/book-i-cant', { name: "I Can't: Is Not A Strategy", type: 'book', status: 'live', price: 49, salePrice: 14.99, sellable: false, inventory: null });
const handOrder = (buyer, payment) => ({
  channel: 'in-person', buyer, items: [{ productId: 'book-i-cant', qty: 2, unitPrice: 20 }],
  delivery: 'hand', shippingFee: 0, payment
});

await t('a book paid for on the spot makes a customer, with the hand-sale sequence', async () => {
  const shelf = await call('adjustStock', { productId: 'book-i-cant', setTo: 20, reorderAt: 2, unitCost: 4.5 }, owner.token);
  assert(shelf.result && shelf.result.onHand === 20, JSON.stringify(shelf));
  const j = await call('manageHandSale', { action: 'create', order: handOrder({ name: 'Tess Table', email: 'tess@table.test' }, { status: 'paid', method: 'cash' }) }, owner.token);
  assert(j.result && j.result.id, JSON.stringify(j));
  const o = await read(`orders/${j.result.id}`);
  let c;
  assert(await until(async () => { c = await read(`companies/${CO}/contacts/${o.contactId}`); return c && c.stage === 'customer'; }), 'still ' + (c && c.stage));
  assert(c.tags.includes('Customer') && c.tags.includes('Book Buyer') && c.lifetimeValue === 40 && c.purchaseCount === 1, JSON.stringify(c));
  let rows;
  assert(await until(async () => { rows = await enrollmentsOf(CO, o.contactId); return one(rows, 'signed') && one(rows, 'thanks'); }),
    'sequences started: ' + JSON.stringify((rows || []).map((e) => e.sequenceId)));
});

await t('an invoice counts when it is paid, and paying it twice counts once', async () => {
  const j = await call('manageHandSale', { action: 'create', order: handOrder({ name: 'Ivy Invoice', email: 'ivy@table.test' }, { status: 'unpaid' }) }, owner.token);
  assert(j.result && j.result.id, JSON.stringify(j));
  const id = j.result.id;
  const o = await read(`orders/${id}`);
  await sleep(2500);
  let c = await read(`companies/${CO}/contacts/${o.contactId}`);
  assert(c.stage === 'new' && !c.lifetimeValue, 'an unpaid invoice made a customer: ' + JSON.stringify(c));
  const paid = await call('manageHandSale', { action: 'pay', id, method: 'cashapp', reference: '#1' }, owner.token);
  assert(paid.result, JSON.stringify(paid));
  assert(await until(async () => { c = await read(`companies/${CO}/contacts/${o.contactId}`); return c.stage === 'customer'; }), 'still ' + c.stage);
  await call('manageHandSale', { action: 'unpay', id }, owner.token);
  const again = await call('manageHandSale', { action: 'pay', id, method: 'cash' }, owner.token);
  assert(again.result, JSON.stringify(again));
  await sleep(3000);
  c = await read(`companies/${CO}/contacts/${o.contactId}`);
  assert(c.lifetimeValue === 40 && c.purchaseCount === 1, JSON.stringify({ ltv: c.lifetimeValue, n: c.purchaseCount }));
});

// ── Past buyers ───────────────────────────────────────────────────────────
// Orders from before purchases reached the CRM, as the store left them: a
// purchases record under the member's account and nothing on their contact.
const backThen = {};
const ago = (days) => (backThen[days] = backThen[days] || new Date(Date.now() - days * DAY));
const near = (stamp, when) => stamp && Math.abs(stamp.toMillis() - when.getTime()) < 5000;
let olive, nico;
await t('counting past buyers needs an admin of the academy CRM, and changes nothing', async () => {
  // A sequence on the Customer tag: the backfill adds that tag and must not start it.
  await write(`companies/${CO}/sequences/custtag`, {
    name: 'On the Customer tag', active: true, trigger: { type: 'tag_added', value: 'Customer' },
    steps: steps(email('Welcome, customer'))
  });
  await write('users/u-olive', { email: 'olive@past.test', displayName: 'Olive Past', role: 'user', companyId: null });
  await write('users/u-nico', { email: 'nico@past.test', displayName: 'Nico Past', role: 'user', companyId: null });
  assert(await until(async () => {
    olive = (await read('users/u-olive')).crmContactId; nico = (await read('users/u-nico')).crmContactId;
    return olive && nico;
  }, { tries: 120 }), 'the member accounts never reached the CRM');
  for (const seq of ['nurture', 'onboarding']) {
    await write(`companies/${CO}/enrollments/olive-${seq}`, {
      sequenceId: seq, sequenceName: seq, contactId: olive, contactName: 'Olive Past',
      status: 'active', currentStep: 0, nextRunAt: new Date(Date.now() + DAY),
      source: 'manual', enrolledBy: owner.uid, createdAt: new Date(), updatedAt: new Date()
    });
  }
  await write('users/u-olive/purchases/cs_old_course', { courseSlug: 'icant', amount: 197, mode: 'payment', status: 'paid', createdAt: ago(60) });
  await write('users/u-olive/purchases/cs_old_book', { productId: 'audiobook', productName: 'The Audiobook', amount: 14.99, mode: 'product', status: 'paid', createdAt: ago(30) });
  await write('users/u-olive/purchases/cs_old_refunded', { courseSlug: 'icant', amount: 50, mode: 'payment', status: 'refunded', createdAt: ago(45) });
  await write('users/u-olive/purchases/grant-icant-1', { courseSlug: 'icant', amount: 0, status: 'granted', createdAt: ago(90) });
  await write('users/u-nico/purchases/cs_old_member', { kind: 'membership', mode: 'membership', plan: 'founding', billing: 'month', amount: 29, status: 'canceled', createdAt: ago(20) });

  const anon = await call('syncPastBuyersToCrm', { companyId: CO, dryRun: true });
  assert(anon.error && anon.error.status === 'UNAUTHENTICATED', JSON.stringify(anon));
  const j = await call('syncPastBuyersToCrm', { companyId: CO, dryRun: true }, owner.token);
  assert(j.result && j.result.dryRun === true, JSON.stringify(j));
  assert(j.result.added === 3 && j.result.buyers === 2 && j.result.revenue === 240.99 && j.result.failed === 0, JSON.stringify(j.result));
  assert(j.result.skipped >= 2 && j.result.already >= 2, 'the refund, the grant and the hand sales were not sorted: ' + JSON.stringify(j.result));
  const c = await read(`companies/${CO}/contacts/${olive}`);
  assert(!(c.tags || []).includes('Customer') && !c.lifetimeValue && c.stage === 'new', 'a count changed the contact: ' + JSON.stringify(c));
});

await t('bringing them in makes each a customer, dated when they bought', async () => {
  const j = await call('syncPastBuyersToCrm', { companyId: CO, dryRun: false }, owner.token);
  assert(j.result && j.result.added === 3 && j.result.buyers === 2 && j.result.revenue === 240.99 && j.result.failed === 0, JSON.stringify(j));
  const c = await read(`companies/${CO}/contacts/${olive}`);
  assert(c.stage === 'customer' && c.tags.includes('Customer') && c.tags.includes('Member'), JSON.stringify({ stage: c.stage, tags: c.tags }));
  assert(c.lifetimeValue === 211.99 && c.purchaseCount === 2, JSON.stringify({ ltv: c.lifetimeValue, n: c.purchaseCount }));
  assert(near(c.customerSince, ago(60)), 'customer since ' + (c.customerSince && c.customerSince.toDate()));
  assert(near(c.lastPurchaseAt, ago(30)) && c.lastPurchaseLabel === 'The Audiobook', JSON.stringify({ last: c.lastPurchaseAt && c.lastPurchaseAt.toDate(), label: c.lastPurchaseLabel }));
  assert(c.name === 'Olive Past', `the name changed: ${c.name}`);
  const bought = (await list(`companies/${CO}/contacts/${olive}/activities`)).filter((a) => a.type === 'purchase');
  assert(bought.length === 2 && bought.some((a) => /\(\$197\.00\)$/.test(a.description) && near(a.createdAt, ago(60)))
    && bought.some((a) => a.description === 'Bought The Audiobook ($14.99)' && near(a.createdAt, ago(30))), JSON.stringify(bought.map((a) => a.description)));
  const n = await read(`companies/${CO}/contacts/${nico}`);
  assert(n.stage === 'customer' && n.lifetimeValue === 29 && n.purchaseCount === 1 && near(n.customerSince, ago(20)), JSON.stringify(n));
  assert(n.lastPurchaseLabel === 'Membership (Founding Member, monthly)' || /^Membership \(/.test(n.lastPurchaseLabel), n.lastPurchaseLabel);
});

await t('it starts no sequence, sends nothing, and stops only the selling', async () => {
  await sleep(5000); // long enough for a contact trigger to have enrolled someone
  const rows = await enrollmentsOf(CO, olive);
  assert(one(rows, 'nurture').status === 'stopped' && one(rows, 'nurture').stoppedReason === 'made a purchase', JSON.stringify(one(rows, 'nurture')));
  assert(one(rows, 'onboarding').status === 'active', 'a sequence set to keep going was stopped');
  assert(!one(rows, 'thanks') && !one(rows, 'custtag'), 'the backfill started: ' + rows.map((e) => e.sequenceId).join(', '));
  assert((await enrollmentsOf(CO, nico)).length === 0, 'a sequence started for a past buyer');
  for (const addr of ['olive@past.test', 'nico@past.test']) {
    assert(seqMail(CO, addr).length === 0, `sequence mail went to ${addr}`);
    assert(!emails.some((m) => /Thank you for your order|Welcome, customer/.test(m.subject || '') && JSON.stringify(m.to).includes(addr)), `mail went to ${addr}`);
  }
  assert(!(await list(`companies/${CO}/contacts`)).some((c) => c._automationSuppressed === true), 'a contact was left with automations switched off');
  assert(!(await list(`users/${owner.uid}/notifications`)).some((x) => /^New customer: (Olive|Nico)/.test(x.title || '')), 'the backfill rang the bell');
});

await t('running it again adds nothing, and a purchase after it behaves as a live one', async () => {
  const j = await call('syncPastBuyersToCrm', { companyId: CO, dryRun: false }, owner.token);
  assert(j.result && j.result.added === 0 && j.result.failed === 0 && j.result.already >= 5, JSON.stringify(j));
  const c = await read(`companies/${CO}/contacts/${olive}`);
  assert(c.lifetimeValue === 211.99 && c.purchaseCount === 2, JSON.stringify({ ltv: c.lifetimeValue, n: c.purchaseCount }));
  // Nico buys today: the live path counts it, thanks him, and keeps the old date.
  assert(await post(checkoutEvent({ id: 'cs_nico_new', uid: 'u-nico', email: 'nico@past.test', amount: 4900 })) === 200, 'the webhook refused the event');
  let n;
  assert(await until(async () => { n = await read(`companies/${CO}/contacts/${nico}`); return n.purchaseCount === 2; }), 'the new order was not counted');
  assert(n.lifetimeValue === 78 && near(n.customerSince, ago(20)), JSON.stringify({ ltv: n.lifetimeValue, since: n.customerSince && n.customerSince.toDate() }));
  assert(await until(async () => !!one(await enrollmentsOf(CO, nico), 'thanks')), 'a live purchase no longer starts the after-purchase sequence');
});

await t('a first paid order reaches the admins once; a repeat, a free order and a hand sale do not', async () => {
  const rows = (await list(`users/${owner.uid}/notifications`)).filter((n) => n.type === 'new_signup' && /^New customer/.test(n.title));
  const titles = rows.map((n) => n.title).sort();
  assert(titles.join(' | ') === 'New customer: Name On Card | New customer: Ned Negotiating | New customer: Pam Payer', `rows: ${titles.join(' | ')}`);
  const pam = rows.find((n) => /Pam/.test(n.title));
  assert(pam.preview === 'The I Can\'t Course ($197.00)' && pam.link === '/contact.html?id=pam' && pam.read === false, JSON.stringify(pam));
});

capture.close();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
