// The catalog contract — one shape for courses and products, and the rules
// every surface reads through it. These pin the model rather than any one
// page: if a rule here changes, the homepage, /upcoming, the member store
// and the dashboard all change together, which is the point.
import assert from 'node:assert';
import { loadPure } from './_load-pure.mjs';

const {
  normalizeCourse, normalizeProduct, isEmptyCourse, isOnSale, visibleOn, hrefFor, isExternal,
  ctaFor, nextLaunch, filterByTab, sortForDisplay
} = await loadPure('catalog-core.js');
const { priceInfo, saleEnded, freeJoinNote } = await loadPure('pricing.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2027, 2, 1, 12, 0).getTime();
const at = (d) => new Date(2027, 2, d).getTime();

const course = (over = {}) => ({ slug: 'c1', title: 'Course One', status: 'live', price: 100, ...over });
const product = (over = {}) => ({ id: 'p1', name: 'Book One', type: 'book', status: 'live', price: 20, ...over });

console.log('catalog — the shared publishing contract');

// ── Pricing ───────────────────────────────────────────────────────────────

ok('a sale price below the price is on sale, with both labels', () => {
  const p = priceInfo({ price: 49, salePrice: 14.99 }, { now: NOW });
  assert.strictEqual(p.onSale, true);
  assert.strictEqual(p.label, '$14.99');
  assert.strictEqual(p.originalLabel, '$49');
  assert.strictEqual(p.amount, 14.99);
});

ok('a one-time price of zero reads Free, a $0 subscription keeps its interval', () => {
  assert.strictEqual(priceInfo({ price: 0 }).label, 'Free');
  assert.strictEqual(priceInfo({ price: 0 }).isFree, true);
  assert.strictEqual(priceInfo({ price: 20, salePrice: 0 }, { now: NOW }).label, 'Free');
  assert.strictEqual(priceInfo({ price: 20, salePrice: 0 }, { now: NOW }).originalLabel, '$20');
  assert.strictEqual(priceInfo({ price: 0, pricing: { mode: 'subscription' } }).label, '$0/mo');
  assert.strictEqual(priceInfo({ price: 0, priceLabel: 'Gift' }).label, 'Gift', 'an explicit label still wins');
});

ok('a sale price equal to or above the price is not a sale', () => {
  assert.strictEqual(priceInfo({ price: 20, salePrice: 20 }).onSale, false);
  assert.strictEqual(priceInfo({ price: 20, salePrice: 25 }).onSale, false);
});

ok('a sale ends itself on its end date', () => {
  const live = { price: 20, salePrice: 10, saleEndsAt: new Date(NOW + DAY) };
  const over = { price: 20, salePrice: 10, saleEndsAt: new Date(NOW - DAY) };
  assert.strictEqual(priceInfo(live, { now: NOW }).onSale, true);
  assert.strictEqual(priceInfo(over, { now: NOW }).onSale, false);
  assert.strictEqual(priceInfo(over, { now: NOW }).label, '$20', 'reverts to the regular price');
  assert.strictEqual(saleEnded(over, { now: NOW }), true);
});

ok('no end date means the sale is open-ended', () => {
  assert.strictEqual(saleEnded({ saleEndsAt: null }, { now: NOW }), false);
  assert.strictEqual(priceInfo({ price: 20, salePrice: 10 }, { now: NOW }).onSale, true);
});

ok('a Firestore Timestamp end date is read through toMillis', () => {
  const ts = { toMillis: () => NOW - 1 };
  assert.strictEqual(priceInfo({ price: 20, salePrice: 10, saleEndsAt: ts }, { now: NOW }).onSale, false);
});

// The One Percent Brief launch offer: $12/mo struck through, Free, and a note
// naming the deadline and the regular plan.
const brief = (over = {}) => ({
  price: 12, salePrice: 0, saleEndsAt: new Date(2027, 3, 15, 23, 59),
  pricing: { mode: 'subscription', interval: 'month', annualPrice: 99 }, ...over
});

ok('a membership on sale for $0 reads Free with the regular plan struck through', () => {
  const p = priceInfo(brief(), { now: NOW });
  assert.strictEqual(p.label, 'Free');
  assert.strictEqual(p.originalLabel, '$12/mo');
  assert.strictEqual(p.isFree, true);
  assert.strictEqual(p.isSubscription, true);
});

ok('the free-join note names the deadline and the regular plan', () => {
  assert.strictEqual(freeJoinNote(brief(), { now: NOW }),
    'Join by April 15 and it stays free for you for good. After that it is $12/mo or $99/yr.');
  assert.strictEqual(freeJoinNote(brief({ pricing: { mode: 'subscription', interval: 'month' } }), { now: NOW }),
    'Join by April 15 and it stays free for you for good. After that it is $12/mo.');
});

ok('the free-join note only shows during a free membership sale', () => {
  assert.strictEqual(freeJoinNote(brief({ saleEndsAt: new Date(NOW - DAY) }), { now: NOW }), null, 'sale over');
  assert.strictEqual(freeJoinNote(brief({ salePrice: 6 }), { now: NOW }), null, 'discounted, not free');
  assert.strictEqual(freeJoinNote(brief({ salePrice: null }), { now: NOW }), null, 'no sale');
  assert.strictEqual(freeJoinNote({ price: 20, salePrice: 0 }, { now: NOW }), null, 'one-time course');
  const after = priceInfo(brief({ saleEndsAt: new Date(NOW - DAY) }), { now: NOW });
  assert.strictEqual(after.label, '$12/mo', 'back to the regular price once the sale ends');
});

ok('products get the identical pricing rule without a pricing map', () => {
  const p = priceInfo(product({ salePrice: 15 }), { now: NOW });
  assert.strictEqual(p.onSale, true);
  assert.strictEqual(p.isSubscription, false);
  assert.strictEqual(p.intervalSuffix, '');
});

// ── Normalisation ─────────────────────────────────────────────────────────

ok('a product normalises to the shared shape', () => {
  const i = normalizeProduct(product({ imageUrl: 'x.jpg', externalUrl: 'https://a.co/x', interestCount: 3 }), { now: NOW });
  assert.strictEqual(i.kind, 'product');
  assert.strictEqual(i.id, 'p1');
  assert.strictEqual(i.title, 'Book One');
  assert.strictEqual(i.category, 'Book');
  assert.strictEqual(i.status, 'live');
  assert.strictEqual(i.externalUrl, 'https://a.co/x');
  assert.strictEqual(i.interestCount, 3);
  assert.strictEqual(i.showOnSite, true);
  assert.strictEqual(i.showInDashboard, true);
});

ok('product status aliases map to the shared lifecycle', () => {
  const s = (status) => normalizeProduct(product({ status })).status;
  assert.strictEqual(s('interest'), 'coming-soon');
  assert.strictEqual(s('preorder'), 'preorder');
  assert.strictEqual(s('live'), 'live');
  assert.strictEqual(s('planned'), 'hidden');
  assert.strictEqual(s('archived'), 'hidden');
  assert.strictEqual(s('garbage'), 'hidden', 'an unknown status is never shown');
});

ok('a course normalises to the shared shape, reading the cover the builder writes', () => {
  const i = normalizeCourse(course({ coverImage: 'cover.jpg', short: 'Short', category: 'Mindset' }), { now: NOW });
  assert.strictEqual(i.kind, 'course');
  assert.strictEqual(i.id, 'c1');
  assert.strictEqual(i.imageUrl, 'cover.jpg');
  assert.strictEqual(i.summary, 'Short');
  assert.strictEqual(i.category, 'Mindset');
  assert.strictEqual(i.status, 'live');
});

ok('course status aliases: inactive hides, bundle reads as live with the flag', () => {
  assert.strictEqual(normalizeCourse(course({ status: 'inactive' })).status, 'hidden');
  const b = normalizeCourse(course({ status: 'bundle', bundleHref: '/bundle.html' }));
  assert.strictEqual(b.status, 'live');
  assert.strictEqual(b.isBundle, true);
});

ok('a beta course is hidden on every catalog surface', () => {
  const i = normalizeCourse(course({ status: 'beta' }));
  assert.strictEqual(i.status, 'hidden', 'beta never normalizes to something visible');
  assert.strictEqual(visibleOn(i, 'site'), false, 'not on the marketing site');
  assert.strictEqual(visibleOn(i, 'dashboard'), false, 'not in the member store or rails');
});

ok('a beta course stays hidden even with both channel switches on', () => {
  // The switches are the admin's usual lever, so the one state that must not
  // be overridable by them is worth pinning: an unreleased course cannot be
  // published by a stray toggle.
  const i = normalizeCourse(course({ status: 'beta', showOnSite: true, showInDashboard: true }));
  assert.strictEqual(visibleOn(i, 'site'), false);
  assert.strictEqual(visibleOn(i, 'dashboard'), false);
});

ok('a beta course a member holds opens in the library, not the sales page', () => {
  const i = normalizeCourse(course({ status: 'beta' }));
  assert.strictEqual(hrefFor(i, 'dashboard', { enrolled: true }), '/courses.html?course=c1');
  assert.strictEqual(ctaFor(i, { enrolled: true }).kind, 'open');
});

ok('sold out is derived from a tracked inventory of zero, and only then', () => {
  assert.strictEqual(normalizeProduct(product({ inventory: 0 })).soldOut, true);
  assert.strictEqual(normalizeProduct(product({ inventory: 3 })).soldOut, false);
  assert.strictEqual(normalizeProduct(product({ inventory: null })).soldOut, false, 'untracked is never sold out');
});

ok('junk input yields null rather than a half-item', () => {
  assert.strictEqual(normalizeCourse(null), null);
  assert.strictEqual(normalizeCourse({}), null);
  assert.strictEqual(normalizeProduct({ name: 'no id' }), null);
});

// ── Channels ──────────────────────────────────────────────────────────────

ok('a live item with both switches default-on shows on both channels', () => {
  const i = normalizeProduct(product());
  assert.strictEqual(visibleOn(i, 'site'), true);
  assert.strictEqual(visibleOn(i, 'dashboard'), true);
});

ok('each switch controls only its own channel', () => {
  const siteOff = normalizeProduct(product({ showOnSite: false }));
  assert.strictEqual(visibleOn(siteOff, 'site'), false);
  assert.strictEqual(visibleOn(siteOff, 'dashboard'), true);
  const dashOff = normalizeCourse(course({ showInDashboard: false }));
  assert.strictEqual(visibleOn(dashOff, 'site'), true);
  assert.strictEqual(visibleOn(dashOff, 'dashboard'), false);
});

ok('hidden never shows, whatever the switches say', () => {
  const i = normalizeProduct(product({ status: 'archived', showOnSite: true, showInDashboard: true }));
  assert.strictEqual(visibleOn(i, 'site'), false);
  assert.strictEqual(visibleOn(i, 'dashboard'), false);
});

ok('a bundle-only course is never listed on its own', () => {
  const i = normalizeCourse(course({ sellable: false }));
  assert.strictEqual(visibleOn(i, 'site'), false);
  assert.strictEqual(visibleOn(i, 'dashboard'), false);
});

ok('a Toolkit item is listed in the Toolkit, never on a catalog channel', () => {
  // The Focus Tax runs on the course player but is a free series, not a
  // course, so it must not sit in the course grid, the store or the rails.
  const i = normalizeCourse(course({ shelf: 'toolkit', showOnSite: true, showInDashboard: true }));
  assert.strictEqual(i.shelf, 'toolkit');
  assert.strictEqual(visibleOn(i, 'site'), false);
  assert.strictEqual(visibleOn(i, 'dashboard'), false);
  assert.strictEqual(normalizeCourse(course()).shelf, null, 'a plain course has no shelf');
});

ok('an unknown channel shows nothing', () => {
  assert.strictEqual(visibleOn(normalizeProduct(product()), 'email'), false);
});

// ── Links and calls to action ─────────────────────────────────────────────

ok('a product with an off-site link goes off-site, otherwise to its anchor', () => {
  assert.strictEqual(hrefFor(normalizeProduct(product({ externalUrl: 'https://a.co/x' })), 'site'), 'https://a.co/x');
  assert.strictEqual(hrefFor(normalizeProduct(product()), 'site'), '/upcoming.html#p-p1');
  assert.strictEqual(isExternal('https://a.co/x'), true);
  assert.strictEqual(isExternal('/upcoming.html#p-p1'), false);
});

ok('a product with its own page sends every button there, labelled by the product', () => {
  const i = normalizeProduct(product({ sellable: true, pageUrl: '/listen?book=i-cant-audio', pageCta: 'Get the audiobook', grantsBooks: ['i-cant-audio'] }));
  assert.strictEqual(hrefFor(i, 'site'), '/listen?book=i-cant-audio');
  assert.strictEqual(hrefFor(i, 'dashboard'), '/listen?book=i-cant-audio');
  assert.deepStrictEqual(ctaFor(i), { kind: 'view', label: 'Get the audiobook' });
  assert.deepStrictEqual(i.grantsBooks, ['i-cant-audio']);
  // Its own page wins over an off-site link; a missing label still reads well.
  assert.strictEqual(hrefFor(normalizeProduct(product({ pageUrl: '/x', externalUrl: 'https://a.co' })), 'site'), '/x');
  assert.strictEqual(ctaFor(normalizeProduct(product({ pageUrl: '/x' }))).label, 'Buy now');
  assert.strictEqual(ctaFor(normalizeProduct(product({ pageUrl: '/x', price: 0 }))).label, 'See details');
});

ok('a paid product with a page never shows a "free" button', () => {
  assert.strictEqual(ctaFor(normalizeProduct(product({ pageUrl: '/x', pageCta: 'Listen free' }))).label, 'Buy now');
  assert.strictEqual(ctaFor(normalizeProduct(product({ pageUrl: '/x', pageCta: 'Listen free', price: 0 }))).label, 'Listen free');
});

ok('a product page must be on this site', () => {
  for (const bad of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '']) {
    assert.strictEqual(normalizeProduct(product({ pageUrl: bad })).pageUrl, null, bad);
  }
});

ok('a coming-soon product with a page still offers the waitlist', () => {
  assert.strictEqual(ctaFor(normalizeProduct(product({ status: 'interest', pageUrl: '/x' }))).kind, 'notify');
});

ok('a course goes to its sales page on the site and the library in the dashboard', () => {
  const i = normalizeCourse(course());
  assert.strictEqual(hrefFor(i, 'site'), '/course.html?course=c1');
  assert.strictEqual(hrefFor(i, 'dashboard'), '/courses.html?course=c1');
  assert.strictEqual(hrefFor(i, 'dashboard', { enrolled: true }), '/courses.html?course=c1');
});

ok('a coming-soon course sends a member to the sales page, not an empty library', () => {
  const i = normalizeCourse(course({ status: 'coming-soon' }));
  assert.strictEqual(hrefFor(i, 'dashboard'), '/course.html?course=c1');
});

ok('a live bundle goes to its bundle page', () => {
  const i = normalizeCourse(course({ kind: 'bundle', bundleHref: '/bundle.html' }));
  assert.strictEqual(hrefFor(i, 'site'), '/bundle.html');
});

ok('the call to action follows the state', () => {
  assert.strictEqual(ctaFor(normalizeCourse(course()), { enrolled: true }).kind, 'open');
  assert.strictEqual(ctaFor(normalizeCourse(course({ status: 'coming-soon' }))).kind, 'notify');
  assert.strictEqual(ctaFor(normalizeProduct(product({ externalUrl: 'https://a.co' }))).kind, 'external');
  assert.strictEqual(ctaFor(normalizeProduct(product({ sellable: true }))).kind, 'buy');
  assert.strictEqual(ctaFor(normalizeProduct(product({ sellable: true, inventory: 0 }))).kind, 'soldout');
  assert.strictEqual(ctaFor(normalizeProduct(product({ sellable: false }))).kind, 'notify');
  assert.strictEqual(ctaFor(normalizeProduct(product({ status: 'preorder', sellable: true }))).label, 'Pre-order');
});

// ── Next launch, across kinds ─────────────────────────────────────────────

ok('the soonest future launch wins, whichever kind it is', () => {
  const items = [
    normalizeCourse(course({ status: 'coming-soon', launchDate: new Date(at(20)) }), { now: NOW }),
    normalizeProduct(product({ status: 'interest', launchDate: new Date(at(10)) }), { now: NOW })
  ];
  const n = nextLaunch(items, { now: NOW });
  assert.strictEqual(n.item.kind, 'product');
  assert.strictEqual(n.ms, at(10));
});

ok('a pre-order with a ship date counts as a launch', () => {
  const n = nextLaunch([normalizeProduct(product({ status: 'preorder', launchDate: new Date(at(5)) }), { now: NOW })], { now: NOW });
  assert.ok(n && n.item.status === 'preorder');
});

ok('the launch respects the channel it is asked about', () => {
  const items = [normalizeProduct(product({ status: 'interest', launchDate: new Date(at(5)), showOnSite: false }), { now: NOW })];
  assert.strictEqual(nextLaunch(items, { channel: 'site', now: NOW }), null);
  assert.ok(nextLaunch(items, { channel: 'dashboard', now: NOW }));
});

ok('a passed date, a live item and an undated item are all skipped', () => {
  const items = [
    normalizeCourse(course({ status: 'coming-soon', launchDate: new Date(NOW - 3 * DAY) }), { now: NOW }),
    normalizeCourse(course({ slug: 'c2', status: 'live', launchDate: new Date(at(9)) }), { now: NOW }),
    normalizeCourse(course({ slug: 'c3', status: 'coming-soon' }), { now: NOW })
  ];
  assert.strictEqual(nextLaunch(items, { now: NOW }), null);
});

// ── Store tabs and ordering ───────────────────────────────────────────────

ok('the store tabs slice the list as labelled', () => {
  const items = [
    normalizeProduct(product({ id: 'a', status: 'live' }), { now: NOW }),
    normalizeProduct(product({ id: 'b', status: 'preorder' }), { now: NOW }),
    normalizeProduct(product({ id: 'c', status: 'interest' }), { now: NOW }),
    normalizeProduct(product({ id: 'd', status: 'live', salePrice: 5 }), { now: NOW })
  ];
  assert.deepStrictEqual(filterByTab(items, 'all').map((i) => i.id), ['a', 'b', 'c', 'd']);
  assert.deepStrictEqual(filterByTab(items, 'live').map((i) => i.id), ['a', 'b', 'd']);
  assert.deepStrictEqual(filterByTab(items, 'coming-soon').map((i) => i.id), ['c']);
  assert.deepStrictEqual(filterByTab(items, 'on-sale').map((i) => i.id), ['d']);
});

ok('a product that ships shows its shipping next to the price', () => {
  assert.strictEqual(normalizeProduct(product({ requiresShipping: true })).shippingLabel, '+ $5.99 shipping');
  assert.strictEqual(normalizeProduct(product({ type: 'physical' })).shippingLabel, '+ $5.99 shipping');
  assert.strictEqual(normalizeProduct(product({ requiresShipping: true, shippingCents: 0 })).shippingLabel, 'Free shipping');
  assert.strictEqual(normalizeProduct(product({ requiresShipping: true, shippingCents: 799 })).shippingLabel, '+ $7.99 shipping');
  assert.strictEqual(normalizeProduct(product({ type: 'physical', requiresShipping: false })).shippingLabel, null);
  assert.strictEqual(normalizeProduct(product()).shippingLabel, null);
});

ok('display order is live first, then the owner\'s sort order', () => {
  const items = [
    normalizeProduct(product({ id: 'soon', status: 'interest', sortOrder: 0 })),
    normalizeProduct(product({ id: 'live2', status: 'live', sortOrder: 2 })),
    normalizeProduct(product({ id: 'live1', status: 'live', sortOrder: 1 }))
  ];
  assert.deepStrictEqual(sortForDisplay(items).map((i) => i.id), ['live1', 'live2', 'soon']);
});

// ── Empty courses stay off every listing ─────────────────────────────────

ok('a course with no published lesson is hidden, and comes back with its first lesson', () => {
  const empty = course({ publishedModuleCount: 0 });
  assert.strictEqual(isEmptyCourse(empty, { now: NOW }), true);
  assert.strictEqual(normalizeCourse(empty, { now: NOW }).status, 'hidden');
  assert.strictEqual(visibleOn(normalizeCourse(empty, { now: NOW }), 'site'), false);
  assert.strictEqual(visibleOn(normalizeCourse(empty, { now: NOW }), 'dashboard'), false);
  const one = course({ publishedModuleCount: 1 });
  assert.strictEqual(isEmptyCourse(one, { now: NOW }), false);
  assert.strictEqual(normalizeCourse(one, { now: NOW }).status, 'live');
});

ok('coming soon with nothing in it is hidden too', () => {
  assert.strictEqual(normalizeCourse(course({ status: 'coming-soon', publishedModuleCount: 0 }), { now: NOW }).status, 'hidden');
});

ok('a course that was never counted is left alone', () => {
  // No count yet (the tick has not run, or the record predates it): never hide.
  assert.strictEqual(isEmptyCourse(course(), { now: NOW }), false);
  // moduleCount is the author's total and includes drafts; it is not the signal.
  assert.strictEqual(isEmptyCourse(course({ moduleCount: 0 }), { now: NOW }), false);
  assert.strictEqual(normalizeCourse(course(), { now: NOW }).status, 'live');
});

ok('a registry course with no database record has no lessons, so it is hidden', () => {
  assert.strictEqual(isEmptyCourse(course({ status: 'coming-soon', _noDoc: true }), { now: NOW }), true);
  // ...unless the record says otherwise.
  assert.strictEqual(isEmptyCourse(course({ _noDoc: true, publishedModuleCount: 3 }), { now: NOW }), false);
});

ok('a future launch date keeps an empty course listed as coming soon', () => {
  const announced = course({ status: 'coming-soon', publishedModuleCount: 0, launchDate: new Date(NOW + 5 * DAY) });
  assert.strictEqual(isEmptyCourse(announced, { now: NOW }), false);
  assert.strictEqual(normalizeCourse(announced, { now: NOW }).status, 'coming-soon');
  // Once the date passes with nothing published, it drops off.
  const missed = course({ status: 'live', publishedModuleCount: 0, launchDate: new Date(NOW - DAY) });
  assert.strictEqual(isEmptyCourse(missed, { now: NOW }), true);
});

ok('bundles and code-rendered courses are never treated as empty', () => {
  assert.strictEqual(isEmptyCourse(course({ slug: 'bundle-icant', status: 'bundle', _noDoc: true }), { now: NOW }), false);
  assert.strictEqual(isEmptyCourse(course({ slug: 'b', bundleHref: '/bundle', publishedModuleCount: 0 }), { now: NOW }), false);
  assert.strictEqual(isEmptyCourse(course({ slug: 'icant', publishedModuleCount: 0 }), { now: NOW }), false);
  assert.strictEqual(isEmptyCourse(course({ slug: '1p-clc-leader', _noDoc: true }), { now: NOW }), false);
  // Moved to the database, a code course is counted like any other.
  assert.strictEqual(isEmptyCourse(course({ slug: 'icant', contentSource: 'firestore', publishedModuleCount: 0 }), { now: NOW }), true);
});

console.log(`\n${passed} checks passed.`);
