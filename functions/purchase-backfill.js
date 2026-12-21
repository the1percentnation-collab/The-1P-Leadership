// purchase-backfill.js: the rules for bringing past buyers into the CRM.
//
// Pure: no Firestore, no network. functions/index.js does the reading and
// writing; this file decides which stored orders count as a purchase and
// what dates they carry.
//
// Since the "bookings and purchases close the loop" work, every paid order
// lands on the buyer's CRM contact as it happens (recordCrmPurchase). Orders
// from before that left no mark: the buyer is still a "new" lead with no
// Customer tag and no lifetime value. Two stores hold that history:
//   - users/{uid}/purchases/{stripeSessionId}: courses, store products, the
//     membership and license renewals paid through Stripe checkout
//   - orders/{id}: books sold by hand, once they are paid
// Each becomes the same once-only reference the live path uses ("stripe_" +
// session id, "handsale_" + order id), so an order recorded live is never
// counted again by the backfill, and the backfill can be run twice.

// The money came back, or never arrived.
const DEAD_STATUSES = ['refunded', 'disputed', 'failed', 'revoked', 'void', 'duplicate', 'duplicate_refunded'];

const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const millis = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (Number.isFinite(v) && v > 0 ? v : null));

/**
 * One users/{uid}/purchases doc. Returns { skip: reason } or what to record:
 * { ref, amount, kind, label, courseSlug, atMs }. `label` is a fallback; the
 * caller swaps a course slug for its title.
 */
function pastPurchase(id, data) {
  const d = data || {};
  const docId = String(id || '');
  if (!docId) return { skip: 'no order id' };
  // Receipts for access that was given away.
  if (/^(grant|comp)-/.test(docId)) return { skip: 'free' };
  const status = String(d.status || '').toLowerCase();
  if (DEAD_STATUSES.includes(status)) return { skip: 'refunded' };
  const back = status === 'partially_refunded' ? cents(d.refundedAmount) : 0;
  const amount = cents(cents(d.amount) - back);
  if (!(amount > 0)) return { skip: 'free' };

  let kind = null;
  let label = '';
  if (d.kind === 'membership' || d.mode === 'membership') {
    kind = 'membership';
    label = 'Membership';
  } else if (d.licenseRenewal || d.mode === 'license-renewal') {
    kind = 'license-renewal';
    label = 'Practitioner License renewal';
  } else if (d.productId) {
    kind = 'product';
    label = String(d.productName || 'a store product');
  } else if (d.courseSlug) {
    kind = 'course';
    label = String(d.courseSlug);
  } else {
    return { skip: 'not a sale' };
  }
  return {
    ref: 'stripe_' + docId,
    amount, kind, label: label.slice(0, 160),
    courseSlug: kind === 'course' ? String(d.courseSlug) : null,
    atMs: millis(d.createdAt)
  };
}

/**
 * One orders doc. Only a book sold by hand to a known contact, and only once
 * it is paid. Store orders paid at checkout are counted from the buyer's
 * purchases instead, so they are not counted here.
 */
function pastHandSale(id, data) {
  const o = data || {};
  const docId = String(id || '');
  if (!docId || !o.companyId || !o.contactId) return { skip: 'not a hand sale' };
  if (!o.payment || o.payment.status !== 'paid') return { skip: 'unpaid' };
  if (o.refundStatus === 'refunded' || o.status === 'void') return { skip: 'refunded' };
  const amount = cents(o.amountTotal);
  if (!(amount > 0)) return { skip: 'free' };
  return {
    ref: 'handsale_' + docId,
    amount, kind: 'hand-sale',
    companyId: String(o.companyId), contactId: String(o.contactId),
    atMs: millis(o.payment.paidAt) || millis(o.createdAt)
  };
}

/**
 * The dates a past order puts on a contact. Orders can be filed in any
 * order, and newer ones may already be there from the live path: the first
 * purchase date only ever moves earlier, and the last only ever later.
 */
function backfillDates(contact, atMs) {
  const have = contact || {};
  const since = millis(have.customerSince);
  const last = millis(have.lastPurchaseAt);
  const at = millis(atMs);
  if (!at) return { customerSince: null, lastPurchaseAt: null, newest: !last };
  return {
    customerSince: !since || at < since ? at : null,
    lastPurchaseAt: !last || at > last ? at : null,
    newest: !last || at > last
  };
}

/** The key the live path files an order under, on the contact. */
function purchaseKey(ref) {
  return 'purchase_' + String(ref).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
}

module.exports = { DEAD_STATUSES, pastPurchase, pastHandSale, backfillDates, purchaseKey };
