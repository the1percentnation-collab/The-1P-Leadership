// Billing and abuse guards in the Stripe webhook and the rate limiter.
//
// Pins four fixes:
//   - an installment plan counts every payment, whichever Stripe event lands
//     first and whichever API version shapes the invoice;
//   - a full refund takes back what the purchase granted, and nothing that
//     another standing purchase still covers;
//   - each Stripe event is claimed before any side effect runs;
//   - the rate limiter keys on the address Google saw, not one the caller
//     typed into a header.
//
// Run: node tests/billing-guards.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

// Pull a top-level function out of index.js by name and evaluate it alone.
function fnSource(name) {
  const start = src.indexOf(`\nfunction ${name}(`);
  assert(start >= 0, `function ${name} not found`);
  const end = src.indexOf('\n}\n', start);
  return src.slice(start, end + 3);
}
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(
  "const ENDED_PURCHASE_STATUSES = ['canceled', 'refunded', 'disputed', 'failed', 'expired', 'pending'];\n"
    + ['invoiceSubscriptionDetails', 'invoiceSubscriptionId', 'invoiceSubscriptionMeta', 'refundRevocation', 'clientIp', 'otherPurchaseHolds']
    .map(fnSource).join('\n')
    + '\nthis.api = { invoiceSubscriptionId, invoiceSubscriptionMeta, refundRevocation, clientIp, otherPurchaseHolds };',
  sandbox
);
const { invoiceSubscriptionId, invoiceSubscriptionMeta, refundRevocation, clientIp } = sandbox.api;
const plain = (v) => JSON.parse(JSON.stringify(v));

console.log('billing guards');

ok('an older-shape invoice yields its subscription id and metadata', () => {
  const inv = { subscription: 'sub_1', subscription_details: { metadata: { installments: '6', uid: 'u1' } } };
  assert.strictEqual(invoiceSubscriptionId(inv), 'sub_1');
  assert.strictEqual(invoiceSubscriptionMeta(inv).installments, '6');
});

ok('a 2025-shape invoice (subscription under parent) yields the same', () => {
  const inv = { parent: { subscription_details: { subscription: 'sub_2', metadata: { kind: 'membership' } } } };
  assert.strictEqual(invoiceSubscriptionId(inv), 'sub_2');
  assert.strictEqual(invoiceSubscriptionMeta(inv).kind, 'membership');
});

ok('an expanded subscription object is reduced to its id', () => {
  assert.strictEqual(invoiceSubscriptionId({ subscription: { id: 'sub_3' } }), 'sub_3');
});

ok('a one-off invoice has no subscription', () => {
  assert.strictEqual(invoiceSubscriptionId({}), null);
  assert.strictEqual(invoiceSubscriptionMeta({}), null);
});

ok('the first installment is counted even when the invoice beats the checkout event', () => {
  const block = src.slice(src.indexOf("event.type === 'invoice.paid'"), src.indexOf("event.type === 'customer.subscription.updated'"));
  assert(/subMeta && subMeta\.installments/.test(block), 'plan length must fall back to subscription metadata');
  assert(/runTransaction/.test(block), 'the count must be transactional');
  // The checkout handler must not reset a count the invoice already made.
  assert(!/installments, paidCount: 0/.test(src), 'checkout must not write paidCount: 0');
});

ok('a refunded bundle loses the bundle, its course and its book', () => {
  const r = plain(refundRevocation({
    grantedSlugs: ['bundle-icant', 'icant'], grantedBooks: ['i-cant'], keptSlugs: [], keptBooks: []
  }));
  assert.deepStrictEqual(r, { slugs: ['bundle-icant', 'icant'], books: ['i-cant'] });
});

ok('a refund keeps whatever another purchase still covers', () => {
  const r = plain(refundRevocation({
    grantedSlugs: ['bundle-icant', 'icant'], grantedBooks: ['i-cant'],
    keptSlugs: ['icant'], keptBooks: ['i-cant']
  }));
  assert.deepStrictEqual(r, { slugs: ['bundle-icant'], books: [] });
});

ok('a refund with nothing granted removes nothing', () => {
  assert.deepStrictEqual(plain(refundRevocation({})), { slugs: [], books: [] });
});

ok('the webhook handles refunds and disputes', () => {
  assert(/event\.type === 'charge\.refunded' \|\| event\.type === 'charge\.dispute\.created'/.test(src));
});

ok('a Stripe event is claimed with create() before it is processed', () => {
  const hook = src.slice(src.indexOf('exports.stripeWebhook'), src.indexOf('exports.syncCoupon'));
  const claim = hook.indexOf('evRef.create(');
  const firstWork = hook.indexOf('isCheckoutEvent && !checkoutUnpaid');
  assert(claim > 0 && firstWork > claim, 'the claim must come before the handlers');
  assert(/evRef\.delete\(\)/.test(hook), 'a failed run must release the claim');
});

ok('an unpaid checkout grants nothing until it clears', () => {
  assert(/payment_status === 'unpaid'/.test(src));
  assert(/checkout\.session\.async_payment_succeeded/.test(src));
});

ok('the rate limiter uses the last forwarded hop, not a caller-supplied first one', () => {
  const req = { rawRequest: { headers: { 'x-forwarded-for': '1.2.3.4, 9.9.9.9' }, ip: '10.0.0.1' } };
  assert.strictEqual(clientIp(req), '9.9.9.9');
  assert.strictEqual(clientIp({ rawRequest: { headers: {}, ip: '10.0.0.1' } }), '10.0.0.1');
});

ok('the voicemail endpoint only serves the company\'s own voicemail files', () => {
  const fn = src.slice(src.indexOf('exports.voicemailAudio'), src.indexOf('exports.voicemailAudio') + 2500);
  assert(/startsWith\(`companies\/\$\{cid\}\/voicemails\/`\)/.test(fn));
});

ok('signup grants are matched on the Auth email, not the profile field', () => {
  const fn = src.slice(src.indexOf('exports.onUserCreated'), src.indexOf('exports.onUserCreated') + 1500);
  assert(/admin\.auth\(\)\.getUser\(event\.params\.uid\)/.test(fn));
  assert(fn.indexOf('getUser(') < fn.indexOf('applyPendingGrants('));
});

ok('a public form cannot overwrite an existing contact\'s phone or name', () => {
  const fn = src.slice(src.indexOf('async function upsertCrmContact'), src.indexOf('async function upsertCrmContact') + 1800);
  assert(/publicForm/.test(fn) && /may\('phone'\)/.test(fn) && /may\('name'\)/.test(fn));
  assert(/publicForm: true/.test(src.slice(src.indexOf('exports.submitLeadForm'))));
});

// A late "subscription ended" event must not take a course from someone who
// holds it another way (functions/index.js stillHoldsCourse).
const { otherPurchaseHolds } = sandbox.api;
const ended = { endedSubId: 'sub_old', endedSessionId: 'cs_old' };
ok('the ended subscription itself never counts', () => {
  assert.strictEqual(otherPurchaseHolds([{ id: 'cs_old', courseSlug: 'b', status: 'active', subscriptionId: 'sub_old' }], 'b', ended), false);
});
ok('a newer active subscription keeps the course', () => {
  assert.strictEqual(otherPurchaseHolds([{ id: 'cs_new', courseSlug: 'b', status: 'active', subscriptionId: 'sub_new' }], 'b', ended), true);
});
ok('an admin grant keeps the course', () => {
  assert.strictEqual(otherPurchaseHolds([{ id: 'grant-b-1', courseSlug: 'b', status: 'granted' }], 'b', ended), true);
});
ok('a canceled or refunded purchase does not', () => {
  assert.strictEqual(otherPurchaseHolds([
    { id: 'cs_a', courseSlug: 'b', status: 'canceled' }, { id: 'cs_r', courseSlug: 'b', status: 'refunded' }], 'b', ended), false);
});
ok('a purchase of another course does not', () => {
  assert.strictEqual(otherPurchaseHolds([{ id: 'cs_x', courseSlug: 'other', status: 'active' }], 'b', ended), false);
});
ok('the stripe webhook consults it before removing a course', () => {
  const at = src.indexOf("event.type === 'customer.subscription.deleted'");
  const removal = src.indexOf('arrayRemove(meta.courseSlug', at);
  const guard = src.indexOf('stillHoldsCourse(db, meta.uid', at);
  assert(guard > at && guard < removal, 'guard must come before the removal');
});

console.log(`\n${passed} checks passed.`);
