// Possible duplicate contacts: finding them, and carrying out the owner's
// decision on each pair. Also the weekly prospect list, which leans on the
// same matching so a list can be sent again without adding anyone twice.
//
// Three promises this file keeps, each pinned in tests/crm-duplicates.test.cjs:
//
//   1. Nothing is merged or deleted until an admin approves that pair.
//   2. A prospect import never starts a sequence, never sends anything and
//      never records a consent. Every write that adds a contact or a tag
//      carries _automationSuppressed, which the contact trigger honours.
//   3. A merge only ever tightens what may be sent. An opt-out on either card
//      survives; a consent never moves from one card to the other.
//
// Pairs are worked out from the contacts each time, not stored, so a card
// edited by hand cannot leave a stale pair behind. What is stored:
//
//   companies/{cid}/duplicateDecisions/{pairId}   what was decided, by whom
//   companies/{cid}/mergedContacts/{contactId}    the full card a merge removed
//
// Neither has a rule in firestore.rules, so both are Admin SDK only.
//
// No dependencies on purpose: the caller passes `db` and `FV` (FieldValue).

const crypto = require('crypto');

const REVIEW_TAG = 'Possible duplicate: review';
const PROSPECT_TAG = 'Agent prospect';
const DECISIONS = 'duplicateDecisions';
const ARCHIVE = 'mergedContacts';
const PROSPECT_MAX_ROWS = 100;
const MAX_PAIRS = 200;
// A phone or mailbox on this many differently named cards is an office line,
// not a person, and says nothing about two of them being the same.
const SHARED_BY = 3;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const str = (v, max = 500) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const arr = (v) => (Array.isArray(v) ? v : []);
const uniq = (list) => [...new Set(list.filter(Boolean))];
const toMs = (t) => {
  if (!t) return null;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (t instanceof Date) return t.getTime();
  return typeof t === 'number' ? t : null;
};

// ── Reading a card ─────────────────────────────────────────────────────────

const emailKey = (v) => str(v, 160).toLowerCase();

/** The last ten digits, so "(405) 555-0100" and "+14055550100" agree. */
function phoneKey(v) {
  let d = String(v == null ? '' : v).replace(/(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length >= 10 ? d.slice(-10) : '';
}

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
const CREDENTIALS = new Set(['realtor', 'broker', 'agent', 'gri', 'crs', 'abr', 'sres', 'srs', 'epro', 'cpa', 'mba',
  'phd', 'md', 'esq', 'clu', 'chfc', 'cfp', 'lutcf', 'pa', 'pc', 'llc', 'inc', 'mr', 'mrs', 'ms', 'dr']);
const NICKNAMES = [
  ['robert', 'bob', 'rob', 'bobby', 'robbie'], ['william', 'bill', 'will', 'billy', 'willie'], ['james', 'jim', 'jimmy', 'jamie'],
  ['john', 'johnny', 'jack'], ['michael', 'mike', 'mikey'], ['richard', 'rick', 'rich', 'dick', 'ricky'],
  ['thomas', 'tom', 'tommy'], ['charles', 'charlie', 'chuck'], ['joseph', 'joe', 'joey'], ['david', 'dave', 'davey'],
  ['daniel', 'dan', 'danny'], ['matthew', 'matt'], ['anthony', 'tony', 'ant'], ['christopher', 'chris', 'topher'],
  ['steven', 'stephen', 'steve'], ['edward', 'ed', 'eddie', 'ted'], ['kenneth', 'ken', 'kenny'], ['ronald', 'ron', 'ronnie'],
  ['timothy', 'tim'], ['gregory', 'greg'], ['jeffrey', 'jeff', 'geoffrey'], ['andrew', 'andy', 'drew'],
  ['nicholas', 'nick'], ['benjamin', 'ben'], ['samuel', 'sam'], ['alexander', 'alex'], ['jonathan', 'jon'],
  ['elizabeth', 'liz', 'beth', 'betsy', 'eliza'], ['jennifer', 'jen', 'jenny'], ['katherine', 'catherine', 'kathryn', 'kate', 'kathy', 'cathy', 'katie'],
  ['margaret', 'maggie', 'peggy', 'meg'], ['patricia', 'pat', 'patty', 'tricia'], ['susan', 'sue', 'susie'],
  ['deborah', 'debra', 'deb', 'debbie'], ['rebecca', 'becky', 'becca'], ['jessica', 'jess', 'jessie'],
  ['kimberly', 'kim'], ['pamela', 'pam'], ['cynthia', 'cindy'], ['victoria', 'vicky', 'tori'], ['amanda', 'mandy'],
  ['samantha', 'sammie'], ['christina', 'kristina', 'tina'], ['theresa', 'teresa', 'terri', 'terry']
];
const NICK = new Map();
NICKNAMES.forEach((group) => group.forEach((n) => NICK.set(n, group[0])));

/** "Smith, Robert J., GRI" → { first, last, middle, suffix }. Null when it is not a person's name. */
function nameParts(raw) {
  const clean = String(raw == null ? '' : raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/["“(][^"”)]*["”)]/g, ' ').replace(/['’`.]/g, '').replace(/[^\p{L}\p{N},\s-]/gu, ' ');
  if (!clean.trim() || /\d/.test(clean)) return null;
  const words = (s) => s.split(/[\s-]+/).filter(Boolean);
  let suffix = '';
  const strip = (list) => list.filter((w) => {
    if (SUFFIXES.has(w)) { suffix = suffix || w; return false; }
    return !CREDENTIALS.has(w);
  });
  const segments = clean.split(',').map((s) => strip(words(s))).filter((s) => s.length);
  if (!segments.length) return null;
  // "Last, First" only when something is left after the credentials are gone.
  const w = segments.length > 1 ? [...segments.slice(1).flat(), ...segments[0]] : segments[0];
  if (w.length < 2) return null;
  return { first: NICK.get(w[0]) || w[0], last: w[w.length - 1], middle: w.slice(1, -1), suffix };
}

const UNNAMED = new Set(['', 'member', 'unnamed contact', 'unknown']);

/** Everything about a card that matching looks at. */
function profile(c) {
  const emails = uniq([c.email, c.listedEmail, ...arr(c.altEmails)].map(emailKey).filter((e) => EMAIL_RE.test(e)));
  const rawNames = uniq([c.name, ...arr(c.altNames)].map((n) => str(n, 120)));
  const names = rawNames.map(nameParts).filter(Boolean);
  const own = str(c.name, 120).toLowerCase();
  return {
    emails,
    phones: uniq([c.phone, ...arr(c.altPhones)].map(phoneKey)),
    names,
    // A card made by a text or an email carries the number or the address as its name.
    unnamed: !names.length && (UNNAMED.has(own) || own.includes('@') || !!phoneKey(own)),
    plain: rawNames.map((n) => n.toLowerCase()),
    license: str(c.licenseNumber, 40).toLowerCase().replace(/[^a-z0-9]/g, ''),
    company: str(c.companyName, 120).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(llc|inc|co|company|realty|real estate|corp)\b/g, ' ').replace(/\s+/g, ' ').trim()
  };
}

/** 'same', 'close' (same first and last, but a middle name or a Jr./Sr. disagrees) or null. */
function compareNames(a, b) {
  let best = null;
  for (const x of a.names) {
    for (const y of b.names) {
      if (x.first !== y.first || x.last !== y.last) continue;
      const mx = x.middle[0]; const my = y.middle[0];
      const middleClash = !!(mx && my) && !(mx === my || (Math.min(mx.length, my.length) === 1 && mx[0] === my[0]));
      const suffixClash = !!(x.suffix && y.suffix) && x.suffix !== y.suffix;
      if (!middleClash && !suffixClash) return 'same';
      best = 'close';
    }
  }
  // One-word names ("Cher", a business) can only match exactly.
  if (!best && !a.names.length && !b.names.length && a.plain.some((n) => !UNNAMED.has(n) && b.plain.includes(n))) return 'same';
  return best;
}

const overlap = (a, b) => a.find((x) => b.includes(x)) || null;

/**
 * How two cards compare: null, or { level, reasons }.
 *   'sure'   the same person as far as the details can say
 *   'maybe'  worth asking about
 * `shared` holds the phones and mailboxes that belong to an office.
 */
function compareCards(a, b, shared = new Set()) {
  const name = compareNames(a, b);
  const email = overlap(a.emails, b.emails);
  const phone = overlap(a.phones, b.phones);
  const license = !!a.license && a.license === b.license;
  const company = !!a.company && a.company === b.company;
  const reasons = [];
  if (email) reasons.push('Same email address');
  if (phone) reasons.push('Same phone number');
  if (license) reasons.push('Same license number');

  if (name === 'same') {
    if (email || phone || license) return { level: 'sure', reasons: ['Same name', ...reasons] };
    return { level: 'maybe', reasons: company ? ['Same name', 'Same company'] : ['Same name'] };
  }
  if (email && (a.unnamed || b.unnamed)) return { level: 'sure', reasons };
  // Two people at one office share its phone and its mailbox.
  const strongEmail = email && !shared.has(email);
  const strongPhone = phone && !shared.has(phone);
  if (strongEmail || strongPhone) {
    return { level: 'maybe', reasons: [...(name === 'close' ? ['Nearly the same name'] : ['Different names']), ...reasons] };
  }
  if (name === 'close' && company) return { level: 'maybe', reasons: ['Nearly the same name', 'Same company'] };
  return null;
}

// ── Finding pairs ──────────────────────────────────────────────────────────

const pairId = (a, b) => [String(a), String(b)].sort().join('__');

/** An index of cards by everything two of them could share. */
function buildIndex(cards) {
  const byKey = new Map();
  const profiles = new Map();
  const add = (key, id) => { if (!byKey.has(key)) byKey.set(key, new Set()); byKey.get(key).add(id); };
  const keysOf = (p) => [
    ...p.emails.map((e) => `e:${e}`), ...p.phones.map((n) => `p:${n}`), ...(p.license ? [`l:${p.license}`] : []),
    ...p.names.map((n) => `n:${n.first} ${n.last}`), ...(p.names.length ? [] : p.plain.filter((n) => !UNNAMED.has(n)).map((n) => `n:${n}`))
  ];
  const put = (card) => {
    const p = profile(card);
    profiles.set(card.id, p);
    keysOf(p).forEach((k) => add(k, card.id));
    return p;
  };
  cards.forEach(put);
  return {
    put,
    profileOf: (id) => profiles.get(id),
    near: (p) => uniq(keysOf(p).flatMap((k) => [...(byKey.get(k) || [])])),
    /** Phones and mailboxes sitting on SHARED_BY or more differently named cards. */
    shared: () => {
      const out = new Set();
      byKey.forEach((ids, key) => {
        if (key[0] !== 'e' && key[0] !== 'p') return;
        const people = new Set([...ids].map((id) => {
          const n = profiles.get(id).names[0];
          return n ? `${n.first} ${n.last}` : profiles.get(id).plain[0] || id;
        }));
        if (people.size >= SHARED_BY) out.add(key.slice(2));
      });
      return out;
    }
  };
}

/**
 * Every pair still waiting for a decision, surest first, and the cards that
 * carry the review tag with no match anyone can find.
 *   decided  Set of pair ids already answered
 */
function findPairs(cards, decided = new Set()) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const index = buildIndex(cards);
  const shared = index.shared();
  const pairs = new Map();
  const matched = new Set();
  cards.forEach((c) => {
    const p = index.profileOf(c.id);
    index.near(p).forEach((other) => {
      if (other === c.id) return;
      const id = pairId(c.id, other);
      if (pairs.has(id)) return;
      const r = compareCards(p, index.profileOf(other), shared);
      if (!r) return;
      matched.add(c.id); matched.add(other);
      if (!decided.has(id)) pairs.set(id, { id, a: c.id < other ? c.id : other, b: c.id < other ? other : c.id, ...r });
    });
  });

  // Cards tagged by hand. Whoever tagged one wrote the match's name in Source
  // details, which is the only link when nothing else about the two agrees.
  // Not used when the details do agree: a name alone could be another person's.
  const flagged = [];
  cards.filter((c) => arr(c.tags).includes(REVIEW_TAG) && !matched.has(c.id)).forEach((c) => {
    const words = (v) => str(v, 500).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const detail = ` ${words(c.sourceDetail)} `;
    const own = words(c.name);
    const named = cards.filter((o) => o.id !== c.id && words(o.name).includes(' ') && words(o.name) !== own && detail.includes(` ${words(o.name)} `));
    const open = named.filter((o) => !decided.has(pairId(c.id, o.id)));
    open.forEach((o) => {
      const id = pairId(c.id, o.id);
      pairs.set(id, { id, a: c.id < o.id ? c.id : o.id, b: c.id < o.id ? o.id : c.id, level: 'maybe', reasons: ['Named in the source details'] });
    });
    if (!open.length) flagged.push(c.id);
  });

  const rank = (x) => (x.level === 'sure' ? 0 : 1);
  const newest = (x) => Math.max(toMs(byId.get(x.a).createdAt) || 0, toMs(byId.get(x.b).createdAt) || 0);
  const list = [...pairs.values()].sort((x, y) => rank(x) - rank(y) || newest(y) - newest(x) || (x.id < y.id ? -1 : 1));
  return { pairs: list, flagged };
}

// ── Which card to keep ─────────────────────────────────────────────────────

/**
 * What makes a card the one that must stay. A member's account points at its
 * card, and a sequence or an upcoming appointment on the removed card would
 * have to be moved, which starts and stops automations.
 */
function keepReasons(card, use = {}) {
  const out = [];
  if (card.memberUid) out.push('has a member account');
  if (use.sequences) out.push('is in an active sequence');
  if (use.appointments) out.push('has an upcoming appointment');
  return out;
}

const hasOptIn = (c) => c.smsConsent === true || c.marketingConsent === true || c.smsMarketingConsent === true || !!c.smsConversationalAt;

/** { suggested, mustKeep, blocked } for a pair. `useA`/`useB` as in keepReasons. */
function chooseKeeper(a, b, useA, useB) {
  const ra = keepReasons(a, useA); const rb = keepReasons(b, useB);
  if (ra.length && rb.length) {
    return {
      suggested: null, mustKeep: null,
      blocked: `These two can't be merged yet: ${a.name || 'the first card'} ${ra.join(' and ')}, and ${b.name || 'the second card'} ${rb.join(' and ')}.`
        + (a.memberUid && b.memberUid ? ' Two member accounts can only be sorted out by hand.' : ' Finish or stop that on one card first.')
    };
  }
  const must = ra.length ? a : (rb.length ? b : null);
  const score = (c) => (hasOptIn(c) ? 16 : 0) + (toMs(c.lastContactedAt) ? 8 : 0) + (c.noOptIn === true ? 0 : 4)
    + (arr(c.tags).includes(REVIEW_TAG) ? 0 : 2) + (c.email ? 1 : 0);
  const older = (toMs(a.createdAt) || Infinity) <= (toMs(b.createdAt) || Infinity) ? a : b;
  const sa = score(a); const sb = score(b);
  return { suggested: (must || (sa === sb ? older : (sa > sb ? a : b))).id, mustKeep: must ? must.id : null, blocked: null };
}

// ── Merging two cards ──────────────────────────────────────────────────────

const OPT_OUTS = [
  ['emailOptOut', ['emailOptOutAt', 'emailOptOutSource']],
  ['smsOptedOut', ['smsOptedOutAt']],
  ['doNotCall', ['doNotCallAt']]
];

/**
 * The change to the kept card. Blanks are filled, nothing it already says is
 * replaced, and what differs is kept beside it (altEmails, altPhones,
 * altNames). Consent fields never appear here.
 */
function mergePatch(keep, gone) {
  const patch = {};
  const blank = (v) => v == null || str(v) === '';
  ['companyName', 'address', 'licenseNumber', 'ownerUid', 'recruitTrack', 'recruitStage', 'attribution'].forEach((k) => {
    if (blank(keep[k]) && !blank(gone[k])) patch[k] = gone[k];
  });
  const kp = profile(keep); const gp = profile(gone);
  if (kp.unnamed && !gp.unnamed && !blank(gone.name)) patch.name = gone.name;

  // An address or number the kept card consented without must not become one
  // it consented for, so with an opt-in on record it goes beside, not in.
  const optedIn = hasOptIn(keep);
  if (blank(keep.email) && EMAIL_RE.test(emailKey(gone.email)) && !optedIn) patch.email = emailKey(gone.email);
  if (blank(keep.phone) && !blank(gone.phone) && !optedIn) patch.phone = gone.phone;
  const email = emailKey(patch.email || keep.email);
  const phone = phoneKey(patch.phone || keep.phone);
  const altEmails = uniq([...kp.emails, ...gp.emails]).filter((e) => e !== email);
  const altPhones = uniq([...arr(keep.altPhones), keep.phone, ...arr(gone.altPhones), gone.phone].map((v) => str(v, 40)))
    .filter((v, i, all) => phoneKey(v) && phoneKey(v) !== phone && all.findIndex((x) => phoneKey(x) === phoneKey(v)) === i);
  const altNames = uniq([...arr(keep.altNames), ...arr(gone.altNames), gp.unnamed ? '' : str(gone.name, 120)])
    .filter((n) => n.toLowerCase() !== str(patch.name || keep.name, 120).toLowerCase());
  if (altEmails.length) patch.altEmails = altEmails;
  if (altPhones.length) patch.altPhones = altPhones;
  if (altNames.length) patch.altNames = altNames;

  patch.tags = uniq([...arr(keep.tags), ...arr(gone.tags)]).filter((t) => t !== REVIEW_TAG);
  const kd = String(keep.sourceDetail || '').trim(); const gd = String(gone.sourceDetail || '').trim();
  if (gd && !kd.includes(gd)) patch.sourceDetail = (kd ? `${kd}\n${gd}` : gd).slice(0, 500);

  OPT_OUTS.forEach(([flag, extra]) => {
    if (gone[flag] === true && keep[flag] !== true) {
      patch[flag] = true;
      extra.forEach((k) => { if (gone[k] != null) patch[k] = gone[k]; });
    }
  });

  if ((toMs(gone.lastContactedAt) || 0) > (toMs(keep.lastContactedAt) || 0)) {
    ['lastContactedAt', 'lastContactChannel', 'lastContactDirection'].forEach((k) => { patch[k] = gone[k] == null ? null : gone[k]; });
  }
  if (Number(gone.emailUnreadCount) > 0) patch.emailUnreadCount = (Number(keep.emailUnreadCount) || 0) + Number(gone.emailUnreadCount);
  return patch;
}

/** A refusal to show the person, as opposed to a fault. */
class DuplicateError extends Error {}

const companyRef = (db, companyId) => db.collection('companies').doc(companyId);
const contactsOf = (db, companyId) => companyRef(db, companyId).collection('contacts');

async function loadCards(db, companyId) {
  const snap = await contactsOf(db, companyId).get();
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
}

/** Which cards are in a running sequence, or have an appointment still to come. */
async function loadUse(db, companyId, nowMs) {
  const co = companyRef(db, companyId);
  const [en, ap] = await Promise.all([
    co.collection('enrollments').where('status', '==', 'active').get(),
    co.collection('appointments').where('status', '==', 'scheduled').get()
  ]);
  const sequences = new Set(en.docs.map((d) => String(d.data().contactId || '')));
  const appointments = new Set(ap.docs.map((d) => d.data()).filter((a) => (toMs(a.startAt) || 0) > nowMs).map((a) => String(a.contactId || '')));
  return (id) => ({ sequences: sequences.has(id), appointments: appointments.has(id) });
}

async function loadDecided(db, companyId) {
  const snap = await companyRef(db, companyId).collection(DECISIONS).get();
  // A merge that stopped half way is not decided: it comes back to be finished.
  return new Set(snap.docs.filter((d) => ['separate', 'merged'].includes(d.data().decision)).map((d) => d.id));
}

/** What the review page shows of one card. */
function cardView(c, use) {
  return {
    id: c.id, name: c.name || 'Unnamed contact', email: c.email || c.listedEmail || null, phone: c.phone || null,
    companyName: c.companyName || null, licenseNumber: c.licenseNumber || null,
    source: c.source || null, sourceDetail: c.sourceDetail || null, stage: c.stage || 'new',
    tags: arr(c.tags).filter((t) => t !== REVIEW_TAG).slice(0, 12),
    addedMs: toMs(c.createdAt), lastContactedMs: toMs(c.lastContactedAt),
    optedIn: hasOptIn(c),
    optedOut: c.emailOptOut === true || c.smsOptedOut === true || c.doNotCall === true || arr(c.tags).includes('Unsubscribed'),
    inUse: keepReasons(c, use)
  };
}

/** Everything the review page needs. Reads only. */
async function listDuplicates(db, companyId, { nowMs = Date.now() } = {}) {
  const [cards, decided, use] = await Promise.all([loadCards(db, companyId), loadDecided(db, companyId), loadUse(db, companyId, nowMs)]);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const { pairs, flagged } = findPairs(cards, decided);
  const view = (id) => cardView(byId.get(id), use(id));
  return {
    total: pairs.length + flagged.length,
    pairs: pairs.slice(0, MAX_PAIRS).map((p) => ({
      id: p.id, level: p.level, reasons: p.reasons, a: view(p.a), b: view(p.b),
      ...chooseKeeper(byId.get(p.a), byId.get(p.b), use(p.a), use(p.b))
    })),
    flagged: flagged.slice(0, MAX_PAIRS).map(view)
  };
}

/** Take the review tag off cards that have nothing left to review. */
async function clearSettledTags(db, FV, companyId, ids) {
  const [cards, decided] = await Promise.all([loadCards(db, companyId), loadDecided(db, companyId)]);
  const { pairs } = findPairs(cards, decided);
  for (const id of ids) {
    const c = cards.find((x) => x.id === id);
    if (!c || !arr(c.tags).includes(REVIEW_TAG) || pairs.some((p) => p.a === id || p.b === id)) continue;
    await contactsOf(db, companyId).doc(id).set({ tags: FV.arrayRemove(REVIEW_TAG), updatedAt: FV.serverTimestamp() }, { merge: true });
  }
}

function checkIds(...ids) {
  if (ids.some((id) => typeof id !== 'string' || !id || id.length > 200 || /[/]/.test(id)) || new Set(ids).size !== ids.length) {
    throw new DuplicateError('Choose two different contacts.');
  }
}

/** "Not a duplicate". Both cards stay exactly as they are; the pair is not asked about again. */
async function keepSeparate(db, FV, companyId, { aId, bId, actor }) {
  checkIds(aId, bId);
  const id = pairId(aId, bId);
  const ref = companyRef(db, companyId).collection(DECISIONS).doc(id);
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    if (cur.exists && cur.data().decision !== 'separate') {
      throw new DuplicateError('A merge of these two has already started. Refresh the page.');
    }
    tx.set(ref, { contacts: [aId, bId].sort(), decision: 'separate', decidedBy: actor.uid, decidedByName: actor.name || null, decidedAt: FV.serverTimestamp() });
  });
  await clearSettledTags(db, FV, companyId, [aId, bId]);
  return { ok: true, decision: 'separate' };
}

/** A card tagged for review with no match: "not a duplicate" takes the tag off. */
async function clearFlag(db, FV, companyId, { contactId }) {
  checkIds(contactId);
  const ref = contactsOf(db, companyId).doc(contactId);
  if (!(await ref.get()).exists) throw new DuplicateError('That contact is no longer in the CRM. Refresh the page.');
  await ref.set({ tags: FV.arrayRemove(REVIEW_TAG), updatedAt: FV.serverTimestamp() }, { merge: true });
  return { ok: true, decision: 'cleared' };
}

/** Move every document of one collection into another, keeping ids. */
async function moveDocs(db, from, to, movedFrom) {
  let moved = 0;
  for (;;) {
    const snap = await from.limit(200).get();
    if (snap.empty) return moved;
    const batch = db.batch();
    snap.docs.forEach((d) => { batch.set(to.doc(d.id), { ...d.data(), mergedFrom: movedFrom }); batch.delete(d.ref); });
    await batch.commit();
    moved += snap.size;
  }
}

/**
 * Merge one card into the other. Called only for a pair the admin approved.
 *
 * The removed card is saved whole in mergedContacts before anything moves, and
 * its document goes last, in one transaction with the change to the kept card.
 * A run that stops half way leaves both cards in place and can be run again:
 * every step is safe to repeat.
 */
async function mergeContacts(db, FV, companyId, { keepId, removeId, actor, appointmentHash = null, nowMs = Date.now() }) {
  checkIds(keepId, removeId);
  const co = companyRef(db, companyId);
  const contacts = co.collection('contacts');
  const keepRef = contacts.doc(keepId); const goneRef = contacts.doc(removeId);
  const decisionRef = co.collection(DECISIONS).doc(pairId(keepId, removeId));
  const archiveRef = co.collection(ARCHIVE).doc(removeId);

  const before = await decisionRef.get();
  if (before.exists && before.data().decision === 'merged') return { ok: true, decision: 'merged', keptId: before.data().keptId, already: true };

  const [k, g, use] = await Promise.all([keepRef.get(), goneRef.get(), loadUse(db, companyId, nowMs)]);
  if (!k.exists || !g.exists) throw new DuplicateError('One of these contacts is no longer in the CRM. Refresh the page.');
  const choice = chooseKeeper({ ...k.data(), id: keepId }, { ...g.data(), id: removeId }, use(keepId), use(removeId));
  if (choice.blocked) throw new DuplicateError(choice.blocked);
  if (choice.mustKeep && choice.mustKeep !== keepId) {
    throw new DuplicateError(`Keep ${g.data().name || 'the other card'} instead: it ${keepReasons(g.data(), use(removeId)).join(' and ')}.`);
  }

  // Claimed before anything moves, so two taps or two tabs cannot merge the
  // same pair in opposite directions.
  await db.runTransaction(async (tx) => {
    const d = await tx.get(decisionRef);
    const gone = await tx.get(goneRef);
    const kept = await tx.get(keepRef);
    if (!gone.exists || !kept.exists) throw new DuplicateError('One of these contacts is no longer in the CRM. Refresh the page.');
    if (d.exists && d.data().decision === 'merging' && d.data().keptId !== keepId) {
      throw new DuplicateError(`This merge already started the other way round. Keep ${gone.data().name || 'the other card'} to finish it.`);
    }
    tx.set(decisionRef, {
      contacts: [keepId, removeId].sort(), decision: 'merging', keptId: keepId, removedId: removeId,
      decidedBy: actor.uid, decidedByName: actor.name || null, decidedAt: FV.serverTimestamp()
    });
    tx.set(archiveRef, { keptId: keepId, removed: gone.data(), keptBefore: kept.data(), mergedBy: actor.uid, mergedAt: FV.serverTimestamp() });
  });

  // The history. Texts live on conversations/{contactId}, not under the card.
  for (const sub of ['notes', 'activities', 'emails']) await moveDocs(db, goneRef.collection(sub), keepRef.collection(sub), removeId);
  const goneConv = co.collection('conversations').doc(removeId);
  const conv = await goneConv.get();
  if (conv.exists) {
    const keepConv = co.collection('conversations').doc(keepId);
    await moveDocs(db, goneConv.collection('messages'), keepConv.collection('messages'), removeId);
    if (!(await keepConv.get()).exists) await keepConv.set({ ...conv.data(), contactId: keepId });
    await goneConv.delete();
  }

  // Everything that names the removed card now names the kept one. No active
  // enrollment and no upcoming appointment can be among them (see above).
  const keptName = k.data().name || null;
  for (const name of ['enrollments', 'opportunities', 'tasks', 'appointments', 'calls']) {
    const snap = await co.collection(name).where('contactId', '==', removeId).get();
    for (const d of snap.docs) {
      // The booking trigger treats a new contact on an appointment as a new
      // booking. Its own once-only marker, written first, keeps it still.
      if (name === 'appointments') {
        await d.ref.collection('automation').doc(`booked_${keepId}`).set({ contactId: keepId, at: FV.serverTimestamp(), merged: true });
      }
      await d.ref.set({
        contactId: keepId,
        ...(d.data().contactName !== undefined ? { contactName: keptName } : {}),
        // An old meeting is not news to Google Calendar either: marked as in
        // step, so the push neither recreates it nor invites anyone.
        ...(name === 'appointments' && appointmentHash ? { googleSyncHash: appointmentHash(d.data()) } : {})
      }, { merge: true });
    }
  }
  for (const [name, field] of [['betaTesters', 'crmContactId'], ['arcReaders', 'crmContactId'], ['orders', 'contactId'], ['messengerThreads', 'contactId']]) {
    const snap = await db.collection(name).where(field, '==', removeId).get();
    for (const d of snap.docs) await d.ref.set({ [field]: keepId }, { merge: true });
  }

  await db.runTransaction(async (tx) => {
    const kept = await tx.get(keepRef);
    const gone = await tx.get(goneRef);
    if (!kept.exists || !gone.exists) throw new DuplicateError('One of these contacts was removed while merging. Refresh the page.');
    tx.set(keepRef, {
      ...mergePatch(kept.data(), gone.data()),
      // The kept card gains the other card's tags. That is filing, not news,
      // so no tag sequence may start from it.
      _automationSuppressed: true,
      updatedAt: FV.serverTimestamp(), lastActivityAt: FV.serverTimestamp()
    }, { merge: true });
    tx.delete(goneRef);
    tx.set(decisionRef, { decision: 'merged', mergedAt: FV.serverTimestamp() }, { merge: true });
    tx.set(keepRef.collection('activities').doc(`merge_${removeId}`), {
      type: 'contact_merged', description: `Merged with a duplicate card: ${gone.data().name || 'Unnamed contact'}`,
      actorUid: actor.uid, actorName: actor.name || 'CRM', createdAt: FV.serverTimestamp(), meta: { removedId: removeId }
    });
  });
  await keepRef.set({ _automationSuppressed: FV.delete() }, { merge: true });
  return { ok: true, decision: 'merged', keptId: keepId };
}

/**
 * Where a removed card went: { contactId, unsubToken }, or null when the id
 * was never merged. An unsubscribe link or a reply address in an email sent
 * before the merge still names the old card, and has to keep working.
 */
async function mergedInto(db, companyId, contactId) {
  let id = String(contactId || ''); let unsubToken = null;
  // Still there: never merged, or a merge that has not finished.
  if (!id || (await contactsOf(db, companyId).doc(id).get()).exists) return null;
  for (let hop = 0; hop < 5; hop++) {
    const s = await companyRef(db, companyId).collection(ARCHIVE).doc(id).get();
    if (!s.exists) return null;
    if (hop === 0) unsubToken = (s.data().removed || {}).unsubToken || null;
    id = s.data().keptId;
    if ((await contactsOf(db, companyId).doc(id).get()).exists) return { contactId: id, unsubToken };
  }
  return null;
}

// ── The weekly prospect list ───────────────────────────────────────────────

/** Added from a list and never opted in to anything since. */
function isUnsolicited(c) {
  return !!(c && c.noOptIn === true && c.marketingConsent !== true && !c.memberUid);
}

/** One row of the list, cleaned. { row } or { error }. */
function cleanRow(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const name = str(r.name, 120);
  const email = emailKey(r.email);
  const phone = str(r.phone, 40);
  const licenseNumber = str(r.licenseNumber, 40);
  const companyName = str(r.companyName, 120);
  if (!nameParts(name)) return { error: 'Needs a first and last name' };
  if (email && !EMAIL_RE.test(email)) return { error: 'The email address is not valid' };
  if (phone && !phoneKey(phone)) return { error: 'The phone number is not a full number' };
  if (!email && !phone && !licenseNumber && !companyName) {
    return { error: 'Needs an email, phone, license number or company, or the same person could be added every week' };
  }
  return { row: { name, email: email || null, phone: phone || null, licenseNumber: licenseNumber || null, companyName: companyName || null, note: str(r.note, 200) || null } };
}

/**
 * Decide what each row would do. Pure: nothing is read or written.
 * Every row ends in exactly one of add, review, already, rejected.
 */
function planProspects(rows, cards) {
  const out = { add: [], review: [], already: [], rejected: [] };
  const byId = new Map(cards.map((c) => [c.id, c]));
  const index = buildIndex(cards);
  const cleaned = rows.map(cleanRow);
  // Judged over the whole list, so the first agents of an office are not
  // taken for each other because the rest have not been read yet.
  const shared = buildIndex([...cards, ...cleaned.filter((c) => c.row).map((c, i) => ({ ...c.row, id: `row ${i}` }))]).shared();
  cleaned.forEach(({ row, error }, i) => {
    const raw = rows[i];
    const rowNumber = i + 1;
    if (error) { out.rejected.push({ row: rowNumber, name: str(raw && raw.name, 120) || null, reason: error }); return; }
    const p = profile(row);
    const hits = index.near(p).map((id) => {
      const other = index.profileOf(id);
      let r = compareCards(p, other, shared);
      // A row with only a name and a company says nothing that could tell it
      // apart from a card with both, so it is that card again.
      if (r && r.level === 'maybe' && !p.emails.length && !p.phones.length && !p.license
        && compareNames(p, other) === 'same' && p.company && p.company === other.company) r = { ...r, level: 'sure' };
      return r && { id, ...r };
    }).filter(Boolean);
    const sure = hits.find((h) => h.level === 'sure');
    if (sure) {
      out.already.push({ row: rowNumber, name: row.name, contactId: sure.id, matches: byId.get(sure.id).name || null, reasons: sure.reasons });
      return;
    }
    // Lead forms, member sync and replies all find a card by its email, so two
    // cards must never hold the same one. The address is kept beside the card
    // until the pair is decided.
    const holder = row.email && cards.concat(out.add, out.review).find((c) => emailKey(c.email) === row.email);
    const card = {
      ...row,
      id: 'list_' + crypto.createHash('sha256').update([p.names[0].first, p.names[0].last, p.names[0].suffix, p.names[0].middle.join(' '),
        row.email || '', phoneKey(row.phone), p.license, p.company].join('|')).digest('hex').slice(0, 24),
      rowNumber,
      ...(holder ? { email: null, listedEmail: row.email } : {})
    };
    byId.set(card.id, card);
    index.put(card);
    if (hits.length) {
      out.review.push({ ...card, possible: hits.slice(0, 3).map((h) => ({ contactId: h.id, name: byId.get(h.id).name || null, reasons: h.reasons })) });
    } else {
      out.add.push(card);
    }
  });
  return out;
}

/**
 * Put a prospect list into the CRM. Never enrolls, never sends, never records
 * a consent, and never changes a contact that is already there.
 */
async function importProspects(db, FV, companyId, { rows, listTag, source, sourceDetail, dryRun = false, reservedTags = [] }) {
  if (!Array.isArray(rows) || !rows.length) throw new DuplicateError('There are no rows to import.');
  if (rows.length > PROSPECT_MAX_ROWS) throw new DuplicateError(`Send at most ${PROSPECT_MAX_ROWS} people at a time.`);
  const tag = str(listTag, 40);
  // A tag that starts a sequence, or puts someone in its audience, says they
  // asked for something. Nobody on a list did.
  const seqs = await companyRef(db, companyId).collection('sequences').get();
  const taken = new Set([...reservedTags, 'Unsubscribed', REVIEW_TAG, ...seqs.docs.flatMap((d) => {
    const s = d.data(); const v = s.trigger && s.trigger.value;
    return [...(Array.isArray(v) ? v : [v]), ...arr(s.onlyIfTagged)];
  })].filter(Boolean).map((t) => String(t).trim().toLowerCase()));
  for (const t of uniq([tag, PROSPECT_TAG])) {
    if (taken.has(t.toLowerCase())) throw new DuplicateError(`The tag "${t}" is used by a sequence or by the CRM itself, so it can't go on a prospect list. Nothing was added.`);
  }

  const plan = planProspects(rows, await loadCards(db, companyId));
  const summary = {
    received: rows.length, dryRun: !!dryRun,
    added: plan.add.length, addedForReview: plan.review.length, alreadyInCrm: plan.already.length, rejected: plan.rejected.length,
    review: plan.review.map((c) => ({ row: c.rowNumber, name: c.name, possible: c.possible })),
    already: plan.already, rejectedRows: plan.rejected,
    sequencesStarted: 0, messagesSent: 0
  };
  if (dryRun) return summary;

  const col = contactsOf(db, companyId);
  const list = str(source, 40) || 'Prospect list';
  for (const c of [...plan.add, ...plan.review]) {
    const ref = col.doc(c.id);
    const dup = c.possible
      ? `Possible duplicate of ${c.possible.map((x) => `${x.name || 'an unnamed contact'} (${x.reasons.join(', ').toLowerCase()})`).join('; ')}.` : '';
    const detail = [str(sourceDetail, 200), c.licenseNumber ? `License ${c.licenseNumber}.` : '', c.note || '',
      c.listedEmail ? `Listed with ${c.listedEmail}, which is already on another contact.` : '', dup].filter(Boolean).join(' ').slice(0, 500);
    const batch = db.batch();
    // create, not set: the id comes from the row, so a list sent twice at the
    // same moment, or again after a timeout, cannot add anyone twice.
    batch.create(ref, {
      name: c.name, email: c.email, phone: c.phone, companyName: c.companyName, address: null,
      ...(c.licenseNumber ? { licenseNumber: c.licenseNumber } : {}), ...(c.listedEmail ? { listedEmail: c.listedEmail } : {}),
      source: list, sourceDetail: detail || null, stage: 'new',
      tags: uniq([PROSPECT_TAG, tag, c.possible ? REVIEW_TAG : null]),
      ownerUid: null, memberUid: null,
      noOptIn: true, _automationSuppressed: true,
      createdAt: FV.serverTimestamp(), updatedAt: FV.serverTimestamp(), createdBy: 'prospect-import', lastActivityAt: FV.serverTimestamp(),
      lastContactedAt: null, lastContactChannel: null, lastContactDirection: null
    });
    batch.create(ref.collection('activities').doc('import'), {
      type: 'import', description: `Added from a prospect list${tag ? ` (${tag})` : ''}. Has not opted in to anything.`,
      actorUid: 'prospect-import', actorName: 'Prospect list', createdAt: FV.serverTimestamp()
    });
    try {
      await batch.commit();
    } catch (e) {
      if (!(e && (e.code === 6 || /already exists/i.test(e.message || '')))) throw e;
      summary[c.possible ? 'addedForReview' : 'added'] -= 1;
      summary.alreadyInCrm += 1;
      continue;
    }
    await ref.set({ _automationSuppressed: FV.delete() }, { merge: true });
  }
  return summary;
}

module.exports = {
  REVIEW_TAG, PROSPECT_TAG, PROSPECT_MAX_ROWS, DuplicateError,
  phoneKey, nameParts, profile, compareCards, pairId, findPairs, chooseKeeper, mergePatch, planProspects, isUnsolicited,
  listDuplicates, keepSeparate, clearFlag, mergeContacts, mergedInto, importProspects
};
