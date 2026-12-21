// Past buyers: orders from before purchases reached the CRM are filed on
// their buyer's contact, once, as history.
//
// The promise this protects: bringing in past buyers counts each paid order
// exactly once, leaves out money that came back or was never charged, dates
// everything when it happened, and contacts nobody.
//
// Run: node tests/purchase-backfill.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const b = require(path.join(ROOT, 'functions', 'purchase-backfill.js'));

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const ts = (ms) => ({ toMillis: () => ms });
const DAY = 86400000;
const T0 = Date.UTC(2026, 9, 1);

console.log('which stored orders are purchases');

ok('a course, a product, a membership and a renewal each count, under the live reference', () => {
  const course = b.pastPurchase('cs_1', { courseSlug: 'icant', amount: 197, mode: 'payment', status: 'paid', createdAt: ts(T0) });
  assert.deepStrictEqual(course, { ref: 'stripe_cs_1', amount: 197, kind: 'course', label: 'icant', courseSlug: 'icant', atMs: T0 });
  const product = b.pastPurchase('cs_2', { productId: 'p1', productName: 'The Audiobook', amount: 14.99, mode: 'product', status: 'paid' });
  assert.strictEqual(product.kind, 'product');
  assert.strictEqual(product.label, 'The Audiobook');
  assert.strictEqual(product.atMs, null);
  assert.strictEqual(b.pastPurchase('cs_3', { kind: 'membership', mode: 'membership', plan: 'founding', amount: 29, status: 'active' }).kind, 'membership');
  assert.strictEqual(b.pastPurchase('cs_4', { licenseRenewal: '1p-clc', amount: 99, mode: 'license-renewal', status: 'paid' }).label, 'Practitioner License renewal');
});
ok('a membership that also names a course is a membership, as the live path files it', () => {
  assert.strictEqual(b.pastPurchase('cs_5', { kind: 'membership', courseSlug: 'x', amount: 29, status: 'active' }).kind, 'membership');
});
ok('free access is not a purchase', () => {
  assert.deepStrictEqual(b.pastPurchase('grant-icant-1700000000000', { courseSlug: 'icant', amount: 0 }), { skip: 'free' });
  assert.deepStrictEqual(b.pastPurchase('comp-icant', { courseSlug: 'icant', amount: 197 }), { skip: 'free' });
  assert.deepStrictEqual(b.pastPurchase('cs_6', { courseSlug: 'icant', amount: 0, status: 'paid' }), { skip: 'free' });
  assert.deepStrictEqual(b.pastPurchase('cs_7', { courseSlug: 'icant', status: 'paid' }), { skip: 'free' });
});
ok('money that came back is not a purchase', () => {
  for (const status of ['refunded', 'disputed', 'failed', 'revoked', 'duplicate', 'duplicate_refunded', 'Refunded']) {
    assert.deepStrictEqual(b.pastPurchase('cs_8', { courseSlug: 'icant', amount: 197, status }), { skip: 'refunded' }, status);
  }
});
ok('a part refund counts what was kept', () => {
  assert.strictEqual(b.pastPurchase('cs_9', { courseSlug: 'icant', amount: 197, status: 'partially_refunded', refundedAmount: 50 }).amount, 147);
  assert.deepStrictEqual(b.pastPurchase('cs_10', { courseSlug: 'icant', amount: 197, status: 'partially_refunded', refundedAmount: 197 }), { skip: 'free' });
});
ok('a subscription that later ended still paid', () => {
  for (const status of ['canceled', 'canceling', 'past_due', 'paid_in_full', 'active']) {
    assert.strictEqual(b.pastPurchase('cs_11', { courseSlug: 'icant', amount: 49, status }).amount, 49, status);
  }
});
ok('a record that names nothing sold is left out', () => {
  assert.deepStrictEqual(b.pastPurchase('cs_12', { amount: 20, status: 'paid' }), { skip: 'not a sale' });
  assert.deepStrictEqual(b.pastPurchase('', { courseSlug: 'x', amount: 20 }), { skip: 'no order id' });
});

console.log('books sold by hand');

ok('a paid hand sale on a contact counts, under the live reference', () => {
  const o = { companyId: 'co', contactId: 'c1', amountTotal: 40, payment: { status: 'paid', paidAt: ts(T0 + DAY) }, createdAt: ts(T0) };
  assert.deepStrictEqual(b.pastHandSale('o1', o), { ref: 'handsale_o1', amount: 40, kind: 'hand-sale', companyId: 'co', contactId: 'c1', atMs: T0 + DAY });
  assert.strictEqual(b.pastHandSale('o1', { ...o, payment: { status: 'paid' } }).atMs, T0);
});
ok('an unpaid, refunded or comped one does not', () => {
  const o = { companyId: 'co', contactId: 'c1', amountTotal: 40, payment: { status: 'paid' } };
  assert.deepStrictEqual(b.pastHandSale('o2', { ...o, payment: { status: 'unpaid' } }), { skip: 'unpaid' });
  assert.deepStrictEqual(b.pastHandSale('o3', { ...o, refundStatus: 'refunded' }), { skip: 'refunded' });
  assert.deepStrictEqual(b.pastHandSale('o4', { ...o, amountTotal: 0 }), { skip: 'free' });
});
ok('a store order paid at checkout is not counted a second time here', () => {
  assert.deepStrictEqual(b.pastHandSale('o5', { uid: 'u1', productId: 'p1', amountTotal: 14.99, status: 'new' }), { skip: 'not a hand sale' });
});

console.log('the dates on the contact');

ok('the first purchase only moves earlier, the last only later', () => {
  assert.deepStrictEqual(b.backfillDates({}, T0), { customerSince: T0, lastPurchaseAt: T0, newest: true });
  const have = { customerSince: ts(T0 + 10 * DAY), lastPurchaseAt: ts(T0 + 10 * DAY) };
  assert.deepStrictEqual(b.backfillDates(have, T0), { customerSince: T0, lastPurchaseAt: null, newest: false });
  assert.deepStrictEqual(b.backfillDates(have, T0 + 20 * DAY), { customerSince: null, lastPurchaseAt: T0 + 20 * DAY, newest: true });
  assert.deepStrictEqual(b.backfillDates(have, T0 + 10 * DAY), { customerSince: null, lastPurchaseAt: null, newest: false });
});
ok('an order with no date changes no date', () => {
  assert.deepStrictEqual(b.backfillDates({ lastPurchaseAt: ts(T0) }, null), { customerSince: null, lastPurchaseAt: null, newest: false });
});
ok('the once-only key is the one the live path uses', () => {
  assert.strictEqual(b.purchaseKey('stripe_cs_test_a1'), 'purchase_stripe_cs_test_a1');
  assert.strictEqual(b.purchaseKey('handsale_a/b c'), 'purchase_handsale_a_b_c');
  const src = read('functions/index.js');
  assert(/const key = pastBuyers\.purchaseKey\(ref\);/.test(src), 'recordCrmPurchase builds its own key');
});

console.log('filing history contacts nobody');

const src = read('functions/index.js');
const fnStart = src.indexOf('async function recordCrmPurchase(');
const fn = src.slice(fnStart, src.indexOf('\n}\n', fnStart));
ok('a past order returns before any sequence, alert or recruiting move', () => {
  const stop = fn.indexOf("if (quiet) return { contactId: contactRef.id, added: true };");
  assert(stop > 0, 'the early return is gone');
  for (const call of ['await autoEnroll(', 'await alertAdminsOfSignup(', 'await advanceRecruit(']) {
    const at = fn.indexOf(call);
    assert(at > stop, `${call} runs for a past order`);
  }
});
ok('the tag and the stage are written with automations held, and the hold is always lifted', () => {
  assert(/_automationSuppressed: true,/.test(fn));
  assert(/publicForm: true,\s+quiet\s+\}\);/.test(fn), 'a contact made for a past buyer can start a sequence');
  assert(/\} finally \{[\s\S]+quietRef\.set\(\{ _automationSuppressed: admin\.firestore\.FieldValue\.delete\(\) \}/.test(fn));
});
ok('a past order does not read as recent activity', () => {
  const quietBranch = fn.slice(fn.indexOf('...(quiet\n'), fn.indexOf(': {\n          lastPurchaseAt: FV.serverTimestamp()'));
  assert(quietBranch.length > 0 && !/lastActivityAt/.test(quietBranch));
  assert(/createdAt: quiet && Number\(backfillAtMs\) > 0 \? TS\.fromMillis/.test(fn), 'the timeline line is dated today');
});
ok('the callable is for an admin of the academy CRM, and a count writes nothing', () => {
  const start = src.indexOf('exports.syncPastBuyersToCrm = ');
  const t = src.slice(start, src.indexOf('\n});', start));
  assert(start > 0 && /await assertCompanyAdmin\(db, String\(companyId\), request\);/.test(t));
  assert(/academy !== String\(companyId\)/.test(t));
  const dryBlocks = t.split('if (dry) {').slice(1).map((x) => x.slice(0, x.indexOf('continue;')));
  assert.strictEqual(dryBlocks.length, 2);
  for (const blk of dryBlocks) assert(!/recordCrmPurchase|\.set\(|\.add\(|\.create\(/.test(blk), 'a count writes');
  assert(!/sendEmail\(|sendTelnyxSms\(|notifyUser\(|pushToUser\(/.test(t), 'the backfill sends something');
  assert(/OWNER_EMAIL/.test(t), 'the owner testing the checkout becomes a customer');
});

console.log('the settings page');

ok('the past buyers card counts before it brings anyone in, and says nobody is contacted', () => {
  const s = read('public/js/crm-settings.js');
  assert(/id="buyer-sync-count"/.test(s) && /id="buyer-sync-run"/.test(s));
  assert(/runBuyerSync\(true\)/.test(s) && /runBuyerSync\(false\)/.test(s));
  assert(/if \(!dryRun && !confirm\('Bring every past paid order/.test(s), 'the run does not ask first');
  assert(/Nobody is emailed or texted and no sequence starts/.test(s));
  assert(/\$\{pastBuyersCardHtml\(\)\}/.test(s), 'the card is not on the page');
  assert(/syncPastBuyersToCrm/.test(read('public/js/crm.js')));
});

console.log(`\n${passed} passed`);
