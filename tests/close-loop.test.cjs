// Bookings and purchases close the loop, against the shipped source.
//
// The pure rules are extracted from functions/index.js and run: what counts
// as a new booking, who on a calendar event is the guest, which events came
// from the booking page, and what a purchase changes on a contact. The wiring
// around them is pinned by reading the source, because those paths need
// Firestore, Stripe or Google to execute. tests/close-loop-e2e.test.mjs runs
// them for real on the emulators.
//
// Run: node tests/close-loop.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'functions', 'index.js'), 'utf8');
const pub = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');

function grabFrom(text, name) {
  let i = text.indexOf(`\nasync function ${name}(`);
  if (i < 0) i = text.indexOf(`\nfunction ${name}(`);
  if (i < 0) i = text.indexOf(`\nexport function ${name}(`);
  if (i < 0) throw new Error('not found: ' + name);
  const bodyStart = text.indexOf(') {', i) + 2;
  let d = 0, started = false;
  for (let j = bodyStart; j < text.length; j++) {
    if (text[j] === '{') { d++; started = true; }
    else if (text[j] === '}') { d--; if (started && d === 0) return text.slice(i + 1, j + 1).replace(/^export /, ''); }
  }
  throw new Error('unbalanced: ' + name);
}
const grab = (name) => grabFrom(src, name);
function block(text, from, to) {
  const a = text.indexOf(from);
  assert.ok(a >= 0, 'could not locate ' + JSON.stringify(from));
  const b = text.indexOf(to, a + from.length);
  assert.ok(b > a, 'could not locate ' + JSON.stringify(to) + ' after it');
  return text.slice(a, b);
}
const constLine = (name) => {
  const m = new RegExp(`\\nconst ${name} = [^\\n]+;`).exec(src);
  assert.ok(m, 'could not locate const ' + name);
  return m[0];
};

const newlyBookedContact = new Function(
  grab('bookedContactId') + '\n' + grab('newlyBookedContact') + '\nreturn newlyBookedContact;')();
const guestKit = new Function(
  constLine('EMAIL_RE') + '\n' + grab('normalizeEmail') + '\n' + grab('calendarGuests') + '\n'
  + constLine('BOOKING_PAGE_MARKERS_DEFAULT') + '\n' + grab('isBookingPageEvent')
  + '\nreturn { calendarGuests, isBookingPageEvent };')();
const purchaseContactPatch = new Function(
  constLine('STAGES_A_PURCHASE_LEAVES_ALONE') + '\n' + grab('purchaseContactPatch') + '\nreturn purchaseContactPatch;')();

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const NOW = Date.parse('2026-12-10T18:00:00Z');
const ts = (ms) => ({ toMillis: () => ms });
const appt = (over = {}) => ({ contactId: 'c1', status: 'scheduled', startAt: ts(NOW + 86400000), ...over });

console.log('what counts as a new booking');

ok('a new appointment for a contact, ahead of now', () => {
  assert.strictEqual(newlyBookedContact(null, appt(), NOW), 'c1');
});
ok('an appointment saved before the status field existed counts as scheduled', () => {
  assert.strictEqual(newlyBookedContact(null, appt({ status: undefined }), NOW), 'c1');
});
ok('an open slot is not a booking until a contact is on it', () => {
  assert.strictEqual(newlyBookedContact(null, appt({ contactId: null }), NOW), null);
  assert.strictEqual(newlyBookedContact(appt({ contactId: null }), appt(), NOW), 'c1');
});
ok('moving the time or editing the notes is not a new booking', () => {
  assert.strictEqual(newlyBookedContact(appt(), appt({ startAt: ts(NOW + 2 * 86400000), notes: 'moved' }), NOW), null);
});
ok('the Google sync stamping its ids is not a new booking', () => {
  assert.strictEqual(newlyBookedContact(appt(), appt({ googleEventId: 'ev1', googleSyncHash: 'abc' }), NOW), null);
});
ok('handing the slot to a different contact books that contact', () => {
  assert.strictEqual(newlyBookedContact(appt(), appt({ contactId: 'c2' }), NOW), 'c2');
});
ok('a cancelled or completed appointment books nobody', () => {
  assert.strictEqual(newlyBookedContact(null, appt({ status: 'canceled' }), NOW), null);
  assert.strictEqual(newlyBookedContact(appt(), appt({ status: 'completed' }), NOW), null);
});
ok('a meeting logged after the fact is not a booking', () => {
  assert.strictEqual(newlyBookedContact(null, appt({ startAt: ts(NOW - 3600000) }), NOW), null);
  assert.strictEqual(newlyBookedContact(null, appt({ startAt: null }), NOW), null);
});
ok('a deleted appointment books nobody', () => {
  assert.strictEqual(newlyBookedContact(appt(), null, NOW), null);
});

console.log('who a calendar event is with');

const { calendarGuests, isBookingPageEvent } = guestKit;
ok('the calendar\'s own account is never the guest, even when listed first', () => {
  const ev = { attendees: [{ email: 'host@cal.test', self: true }, { email: 'Lee@Lead.test', displayName: ' Lee Lead ' }] };
  assert.deepStrictEqual(calendarGuests(ev), [{ email: 'lee@lead.test', name: 'Lee Lead' }]);
});
ok('an address known to be the owner\'s is set aside without the self flag', () => {
  const ev = { attendees: [{ email: 'Owner@Cal.test' }, { email: 'lee@lead.test' }] };
  assert.deepStrictEqual(calendarGuests(ev, ['owner@cal.test', 'primary']).map((g) => g.email), ['lee@lead.test']);
});
ok('rooms, group calendars, blanks and repeats are dropped', () => {
  const ev = { attendees: [
    { email: 'room-1@resource.calendar.google.com' }, { email: 'boardroom@cal.test', resource: true },
    { email: 'team@group.calendar.google.com' }, { email: '' }, { email: 'not-an-address' },
    { email: 'lee@lead.test' }, { email: 'LEE@lead.test' }
  ] };
  assert.deepStrictEqual(calendarGuests(ev).map((g) => g.email), ['lee@lead.test']);
});
ok('an event with nobody else on it has no guest', () => {
  assert.deepStrictEqual(calendarGuests({ attendees: [{ email: 'host@cal.test', self: true }] }), []);
  assert.deepStrictEqual(calendarGuests({}), []);
  assert.deepStrictEqual(calendarGuests(null), []);
});
ok('a booking-page event is recognised by the scheduler address in it', () => {
  assert.strictEqual(isBookingPageEvent({ description: 'Manage: https://Scheduler.Zoom.us/d/abc/manage' }), true);
  assert.strictEqual(isBookingPageEvent({ location: 'https://scheduler.zoom.us/x' }, []), true);
});
ok('an ordinary meeting is not a booking-page event, Zoom link or not', () => {
  assert.strictEqual(isBookingPageEvent({ summary: 'Lunch', location: 'https://zoom.us/j/123456' }), false);
  assert.strictEqual(isBookingPageEvent({}), false);
  assert.strictEqual(isBookingPageEvent(null), false);
});
ok('config/booking.calendarMarkers replaces the built-in marker', () => {
  assert.strictEqual(isBookingPageEvent({ description: 'Booked via The 1P Nation page' }, ['the 1p nation page']), true);
  assert.strictEqual(isBookingPageEvent({ description: 'https://scheduler.zoom.us/x' }, ['the 1p nation page']), false);
});

console.log('what a purchase changes on a contact');

ok('a new lead becomes a customer', () => {
  assert.deepStrictEqual(purchaseContactPatch({ stage: 'new' }, 197),
    { tags: ['Customer'], purchaseCountBy: 1, lifetimeValueBy: 197, setCustomerSince: true, stage: 'customer' });
});
ok('contacted and lost leads become customers too', () => {
  assert.strictEqual(purchaseContactPatch({ stage: 'contacted' }, 15).stage, 'customer');
  assert.strictEqual(purchaseContactPatch({ stage: 'lost' }, 15).stage, 'customer');
  assert.strictEqual(purchaseContactPatch({}, 15).stage, 'customer');
});
ok('a deal being worked by hand keeps its stage', () => {
  assert.strictEqual('stage' in purchaseContactPatch({ stage: 'qualified' }, 15), false);
  assert.strictEqual('stage' in purchaseContactPatch({ stage: 'negotiating' }, 15), false);
});
ok('a repeat buyer keeps the date they first bought', () => {
  const p = purchaseContactPatch({ stage: 'customer', customerSince: ts(NOW) }, 14.99);
  assert.strictEqual(p.setCustomerSince, false);
  assert.strictEqual('stage' in p, false);
  assert.strictEqual(p.lifetimeValueBy, 14.99);
});
ok('money is kept to the cent', () => {
  assert.strictEqual(purchaseContactPatch({}, 19.999).lifetimeValueBy, 20);
  assert.strictEqual(purchaseContactPatch({}, 0.1 + 0.2).lifetimeValueBy, 0.3);
});

console.log('the wiring');

ok('a booking stops sequences, then starts the ones set to begin on a booking, once', () => {
  const b = block(src, 'exports.onAppointmentBooked = onDocumentWritten(', '\n);\n');
  const marker = b.indexOf(".collection('automation').doc('booked_' + contactId)");
  const stop = b.indexOf("stopEnrollmentsForContact(db, companyId, contactId, 'booked an appointment', { unlessFlag: 'stopOnBooking' })");
  // The contact's tags ride along, so a booking sequence can be for one kind
  // of lead (tests/lead-sequences.test.cjs).
  const enroll = b.indexOf("autoEnroll(db, companyId, booker, 'appointment_booked',");
  assert.ok(marker > 0 && stop > marker && enroll > stop, `marker ${marker}, stop ${stop}, enroll ${enroll}`);
  assert.ok(/\.create\(\{ contactId, at:/.test(b), 'the marker must be a create, so a second delivery fails');
  // The marker must not be written onto the appointment itself (see the
  // comment in the source: that would put the meeting on Google twice).
  assert.ok(!/event\.data\.after\.ref\.(set|update)\(/.test(b), 'the trigger writes to the appointment');
});

ok('a purchase is recorded once, and sequences stop before the contact changes', () => {
  const b = grab('recordCrmPurchase');
  const marker = b.indexOf(".collection('automation').doc(key).create(");
  const stop = b.indexOf("stopEnrollmentsForContact(db, cid, contactRef.id, 'made a purchase', { unlessFlag: 'stopOnPurchase' })");
  const patch = b.indexOf('await contactRef.set({');
  const enroll = b.indexOf("autoEnroll(db, cid, { id: contactRef.id, ...contact }, 'purchase', value,");
  assert.ok(marker > 0 && stop > marker && patch > stop && enroll > patch, `marker ${marker}, stop ${stop}, patch ${patch}, enroll ${enroll}`);
  assert.ok(/if \(!\(dollars > 0\) \|\| !ref\) return null;/.test(b), 'a free order must not count');
  assert.ok(/addr === OWNER_EMAIL\) return null;/.test(b), 'the owner is not a customer');
  assert.ok(/publicForm: true/.test(b), 'the name on a card must not replace the contact\'s name');
  assert.ok(/^async function recordCrmPurchase[\s\S]*\n  try \{[\s\S]*\} catch \(e\) \{\n    console\.warn\('\[recordCrmPurchase\] skipped:'/.test(b), 'it must never throw into the checkout');
});

ok('a per-sequence switch set to false keeps that sequence running', () => {
  const b = grab('stopEnrollmentsForContact');
  assert.ok(/s\.exists && s\.data\(\)\[unlessFlag\] === false\) keep\.add\(id\)/.test(b), 'only an explicit false keeps a sequence');
  assert.ok(/const sid = d\.data\(\)\.sequenceId;\n\s+if \(keep\.has\(sid\)[^\n]*\) continue;/.test(b), 'a kept sequence must be skipped');
});

ok('every paid path reports the purchase', () => {
  const hook = block(src, 'exports.stripeWebhook = onRequest(', "} else if (event.type === 'invoice.paid') {");
  assert.ok(/crmSale = \{ kind: 'course'/.test(hook) && /crmSale = \{ kind: 'product'/.test(hook) && /crmSale = \{ kind: 'license-renewal'/.test(hook), 'a checkout kind is not reported');
  assert.ok(/if \(crmSale\) \{[\s\S]*await recordCrmPurchase\(db, \{[\s\S]*ref: 'stripe_' \+ session\.id/.test(hook), 'the webhook does not record the sale');
  assert.ok(/kind: 'membership', amount:[\s\S]{0,120}ref: 'stripe_' \+ session\.id/.test(grab('handleMembershipCheckout')), 'the membership is not reported');
  assert.ok(/await recordHandSalePurchase\(db, order\);/.test(grab('handleInvoiceCheckout')), 'a card-paid invoice is not reported');
  const hand = block(src, 'exports.manageHandSale = onCall(', 'exports.adjustStock = onCall(');
  assert.strictEqual((hand.match(/await recordHandSalePurchase\(db, order\);/g) || []).length, 2, 'create-as-paid and pay must both report');
  const h = grab('recordHandSalePurchase');
  assert.ok(/order\.payment\.status !== 'paid'\) return null;/.test(h), 'a comped or unpaid order must not count');
  assert.ok(/ref: 'handsale_' \+ order\.id/.test(h) && /logActivity: false/.test(h));
});

ok('the calendar sync uses the guest list, for new and for late-attached events', () => {
  const b = grab('syncFromGoogle');
  assert.ok(!/ev\.attendees \|\| \[\]\)\.map\(\(a\) => \(a\.email/.test(b), 'the old every-attendee match is back');
  assert.strictEqual((b.match(/await contactForEvent\(ev\)/g) || []).length, 2);
  assert.ok(/if \(!isBookingPageEvent\(ev, markers\)\) return null;/.test(b), 'a stranger on an ordinary meeting must not become a contact');
  assert.ok(/source: 'Booking Page', publicForm: true/.test(b));
});

ok('the calendar stand-in is reachable from the emulator only', () => {
  assert.ok(/process\.env\.FUNCTIONS_EMULATOR === 'true' \? \(process\.env\.GOOGLE_CALENDAR_API_BASE \|\| ''\)\.trim\(\) : ''/.test(grab('gcal')));
});

ok('the audit form saves the organization on the contact', () => {
  const b = block(src, 'exports.submitLeadForm = onCall(', 'await recordFormConsent(db, ref, {');
  assert.ok(/formType === 'alignment-audit' && fields\.organization/.test(b));
  assert.ok(/name, email, phone, companyName, source: form\.source, tags, publicForm: true/.test(b));
});

console.log('the screens');

const crm = pub('js/crm.js');
const seqPage = pub('js/sequences-page.js');
ok('the editor offers the two new triggers and saves the two new switches', () => {
  assert.ok(/\{ id: 'appointment_booked', label: 'Books an appointment' \}/.test(crm));
  assert.ok(/\{ id: 'purchase',\s+label: 'Makes a purchase' \}/.test(crm));
  assert.ok(/stopOnBooking: data\.stopOnBooking !== false,/.test(crm) && /stopOnPurchase: data\.stopOnPurchase !== false,/.test(crm));
  assert.ok(/clean\.stopOnBooking = !!patch\.stopOnBooking/.test(crm) && /clean\.stopOnPurchase = !!patch\.stopOnPurchase/.test(crm));
  assert.ok(/id="seq-stop-booking"/.test(seqPage) && /id="seq-stop-purchase"/.test(seqPage));
  assert.ok(/d\.stopOnBooking = \$\('seq-stop-booking'\)\.checked;/.test(seqPage) && /d\.stopOnPurchase = \$\('seq-stop-purchase'\)\.checked;/.test(seqPage));
});
ok('the purchase kinds the editor offers are the ones the server reports', () => {
  const server = JSON.parse(constLine('PURCHASE_KINDS').replace(/^\nconst PURCHASE_KINDS = /, '').replace(/;$/, '').replace(/'/g, '"'));
  const list = block(crm, 'export const PURCHASE_KINDS = [', '];');
  const client = [...list.matchAll(/id: '([^']+)'/g)].map((m) => m[1]);
  assert.deepStrictEqual(client, server);
});

const embedSrc = pub('js/booking-embed.js');
const embed = new Function(
  /const DEFAULT_SCHEDULER_URL =\s*\n\s*'[^']+';/.exec(embedSrc)[0].replace('export ', '') + '\n'
  + /const ZOOM_URL = [^\n]+;/.exec(embedSrc)[0] + '\n'
  + grabFrom(embedSrc, 'pickSchedulerUrl') + '\n' + grabFrom(embedSrc, 'embedUrl')
  + '\nreturn { pickSchedulerUrl, embedUrl, DEFAULT_SCHEDULER_URL };')();
ok('the audit screen prefers its own event type, then the general booking page', () => {
  const keys = ['auditSchedulerUrl', 'schedulerUrl'];
  const cfg = { schedulerUrl: 'https://scheduler.zoom.us/a/general', auditSchedulerUrl: 'https://scheduler.zoom.us/a/audit-45' };
  assert.strictEqual(embed.pickSchedulerUrl(cfg, keys), 'https://scheduler.zoom.us/a/audit-45');
  assert.strictEqual(embed.pickSchedulerUrl({ schedulerUrl: cfg.schedulerUrl }, keys), cfg.schedulerUrl);
  assert.strictEqual(embed.pickSchedulerUrl(null, keys), embed.DEFAULT_SCHEDULER_URL);
  assert.strictEqual(embed.pickSchedulerUrl(cfg), cfg.schedulerUrl, 'the booking page itself ignores the audit link');
});
ok('only a Zoom address is ever framed', () => {
  for (const bad of ['https://evil.example/zoom.us/', 'http://scheduler.zoom.us/x', 'javascript:alert(1)', 'https://zoom.us.evil.example/x', 42, '']) {
    assert.strictEqual(embed.pickSchedulerUrl({ schedulerUrl: bad }), embed.DEFAULT_SCHEDULER_URL, String(bad));
  }
  assert.strictEqual(embed.embedUrl('https://scheduler.zoom.us/a/b?x=1'), 'https://scheduler.zoom.us/a/b?x=1&embed=true');
});
ok('the audit thank-you screen shows the scheduler, and the booking page still does', () => {
  const corp = pub('js/corporate.js');
  const html = pub('corporate.html');
  assert.ok(/mountScheduler\(\{\s*frame: \$\('audit-scheduler'\),\s*fallback: \$\('audit-scheduler-link'\),\s*keys: \['auditSchedulerUrl', 'schedulerUrl'\]/.test(corp));
  assert.ok(corp.indexOf("done.classList.add('show')") < corp.indexOf('mountScheduler({'), 'the calendar must load only after the request is saved');
  assert.ok(/<iframe id="audit-scheduler"[^>]*src=""/.test(html) && /id="audit-scheduler-link"/.test(html));
  assert.ok(!/[—–]/.test(block(html, 'id="audit-success"', '<form id="audit-form"')), 'no dashes in the copy a lead reads');
  assert.ok(/mountScheduler\(\{\s*frame: document\.getElementById\('scheduler-frame'\)/.test(pub('js/book-a-call.js')));
});

console.log(`\n${passed} checks passed`);
