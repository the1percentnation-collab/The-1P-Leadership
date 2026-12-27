// Possible duplicates and the weekly prospect list (functions/crm-duplicates.js).
//
// The three promises, each checked by running the real code against a small
// in-memory Firestore: nothing merges without an approval, an import starts and
// sends nothing, and a merge never loosens what may be sent. The stand-in keeps
// Firestore's rules that matter here: no undefined values, reads before writes
// in a transaction, create() fails on an existing document.
//
// Run: node tests/crm-duplicates.test.cjs   (no emulator, no packages)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const root = path.join(__dirname, '..');
const dup = require(path.join(root, 'functions/crm-duplicates.js'));
const { quietSkipReason } = require(path.join(root, 'functions/quiet-leads.js'));

// ── A small Firestore ──────────────────────────────────────────────────────
const NOW = Date.UTC(2026, 11, 27, 12);
const ts = (ms) => ({ toMillis: () => ms, _ts: ms });
const FV = {
  serverTimestamp: () => ({ _op: 'now' }), delete: () => ({ _op: 'delete' }),
  arrayRemove: (...v) => ({ _op: 'remove', v }), arrayUnion: (...v) => ({ _op: 'union', v })
};
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, { ...v }]));
  const events = []; // what the contact trigger would see: { id, before, after }
  const apply = (cur, data, merge) => {
    const out = merge ? { ...cur } : {};
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) throw new Error(`undefined value for ${k}`);
      if (v && v._op === 'now') out[k] = ts(NOW);
      else if (v && v._op === 'delete') delete out[k];
      else if (v && v._op === 'remove') out[k] = (cur[k] || []).filter((x) => !v.v.includes(x));
      else if (v && v._op === 'union') out[k] = [...new Set([...(cur[k] || []), ...v.v])];
      else out[k] = v;
    }
    return out;
  };
  const write = (p, next) => {
    const before = store.get(p) || null;
    if (next) store.set(p, next); else store.delete(p);
    if (/^companies\/[^/]+\/contacts\/[^/]+$/.test(p)) events.push({ id: p.split('/').pop(), before, after: next });
  };
  const docRef = (p) => ({
    id: p.split('/').pop(), path: p,
    collection: (n) => colRef(`${p}/${n}`),
    get: async () => snapOf(p),
    set: async (d, o) => write(p, apply(store.get(p) || {}, d, o && o.merge)),
    create: async (d) => { if (store.has(p)) throw Object.assign(new Error('ALREADY_EXISTS: already exists'), { code: 6 }); write(p, apply({}, d)); },
    delete: async () => write(p, null)
  });
  const snapOf = (p) => ({ exists: store.has(p), id: p.split('/').pop(), ref: docRef(p), data: () => (store.has(p) ? { ...store.get(p) } : undefined) });
  const colRef = (p, filters = [], max = Infinity) => ({
    doc: (id) => docRef(`${p}/${id}`),
    where: (f, op, v) => { assert.strictEqual(op, '=='); return colRef(p, [...filters, [f, v]], max); },
    limit: (n) => colRef(p, filters, n),
    get: async () => {
      const docs = [...store.keys()].filter((k) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes('/'))
        .filter((k) => filters.every(([f, v]) => store.get(k)[f] === v)).slice(0, max).map(snapOf);
      return { docs, empty: !docs.length, size: docs.length };
    }
  });
  const writer = () => {
    const ops = [];
    return {
      ops,
      set: (r, d, o) => ops.push(() => r.set(d, o)), create: (r, d) => ops.push(() => r.create(d)), delete: (r) => ops.push(() => r.delete()),
      commit: async () => { for (const op of ops) await op(); }
    };
  };
  return {
    store, events,
    collection: (n) => colRef(n),
    batch: writer,
    runTransaction: async (fn) => {
      const w = writer();
      const r = await fn({ ...w, get: async (ref) => { assert.strictEqual(w.ops.length, 0, 'a transaction read after a write'); return ref.get(); } });
      await w.commit();
      return r;
    }
  };
}
/** The tags and stages the real contact trigger would offer to a sequence. */
const automations = (db) => db.events.filter((e) => e.after && e.after._automationSuppressed !== true).flatMap((e) => [
  ...(!e.before || e.before.stage !== e.after.stage ? [`stage ${e.after.stage}`] : []),
  ...(e.after.tags || []).filter((t) => !((e.before && e.before.tags) || []).includes(t)).map((t) => `tag ${t}`)
]);
const C = 'companies/co/contacts';
const actor = { uid: 'owner', name: 'Owner' };
const contact = (o) => ({ stage: 'new', tags: [], createdAt: ts(NOW - 1e9), ...o });
const contacts = (db) => [...db.store.keys()].filter((k) => k.startsWith(`${C}/`) && k.split('/').length === 4).map((k) => ({ id: k.split('/')[3], ...db.store.get(k) }));
const cmp = (a, b) => { const r = dup.compareCards(dup.profile(a), dup.profile(b)); return r && r.level; };

const cases = [];
const ok = (name, run) => cases.push([name, run]);

// ── Matching ───────────────────────────────────────────────────────────────
ok('the same person written two ways is a sure match', () => {
  assert.strictEqual(cmp({ name: 'Robert J. Smith', phone: '(405) 555-0101' }, { name: 'Bob Smith', phone: '+14055550101' }), 'sure');
  assert.strictEqual(cmp({ name: 'SMITH, JANE, GRI', email: 'Jane@X.com' }, { name: 'Jane Smith', email: 'jane@x.com' }), 'sure');
  assert.strictEqual(cmp({ name: 'Ana Núñez', licenseNumber: '12-345' }, { name: 'Ana Nunez', licenseNumber: '12345' }), 'sure');
  assert.strictEqual(cmp({ name: '+14055550101', phone: '+14055550101' }, { name: 'Jane Smith', phone: '4055550101' }), 'maybe');
});
ok('a match on less than that is asked about, never assumed', () => {
  assert.strictEqual(cmp({ name: 'Jane Smith', email: 'a@x.com' }, { name: 'Jane Smith', email: 'b@y.com' }), 'maybe');
  assert.strictEqual(cmp({ name: 'Jane Smith', email: 'a@x.com' }, { name: 'Tom Jones', email: 'a@x.com' }), 'maybe');
  assert.strictEqual(cmp({ name: 'Sam Lee', phone: '4055550101' }, { name: 'Kay Lee', phone: '4055550101' }), 'maybe');
  assert.strictEqual(cmp({ name: 'John Smith Jr', phone: '4055550101' }, { name: 'John Smith Sr', phone: '4055550101' }), 'maybe');
});
ok('different people are not a pair', () => {
  assert.strictEqual(cmp({ name: 'Jane Smith', companyName: 'KW' }, { name: 'Tom Smith', companyName: 'KW' }), null);
  assert.strictEqual(cmp({ name: 'John Alan Smith' }, { name: 'John Brian Smith' }), null);
  assert.strictEqual(cmp({ name: 'Jane Smith', phone: '555-0101' }, { name: 'Tom Jones', phone: '555-0101' }), null);
});
ok('an office line shared by three names does not make them duplicates', () => {
  const cards = ['Ann Ash', 'Bo Birch', 'Cy Cedar'].map((name, i) => contact({ id: `x${i}`, name, phone: '4055550100' }));
  assert.strictEqual(dup.findPairs(cards.slice(0, 2)).pairs.length, 1);
  assert.strictEqual(dup.findPairs(cards).pairs.length, 0);
});
ok('contacts tagged by hand are picked up, with or without a match', () => {
  const cards = [
    contact({ id: 'a', name: 'Pat Oak', email: 'pat@x.com' }),
    contact({ id: 'b', name: 'Patsy Oakley', tags: [dup.REVIEW_TAG], sourceDetail: 'May be the same as Pat Oak, added in June' }),
    contact({ id: 'c', name: 'Lone Card', tags: [dup.REVIEW_TAG], sourceDetail: 'someone' })
  ];
  const r = dup.findPairs(cards);
  assert.deepStrictEqual(r.pairs.map((p) => [p.id, p.reasons]), [['a__b', ['Named in the source details']]]);
  assert.deepStrictEqual(r.flagged, ['c']);
});

// ── Deciding ───────────────────────────────────────────────────────────────
const pairSeed = () => ({
  [`${C}/a`]: contact({ name: 'Jane Smith', email: 'jane@x.com', phone: '4055550101', tags: ['Lead'], createdAt: ts(1), smsConsent: true, smsConsentText: 'yes' }),
  [`${C}/b`]: contact({ name: 'Jane Smith', email: 'js@y.com', phone: '9185550199', companyName: 'KW', tags: ['Agent prospect', dup.REVIEW_TAG], createdAt: ts(2), emailOptOut: true, emailOptOutSource: 'unsubscribe-link', unsubToken: 'T', marketingConsent: true, marketingConsentText: 'x' })
});
ok('listing the pairs changes nothing', async () => {
  const db = fakeDb(pairSeed());
  const before = JSON.stringify([...db.store]);
  const r = await dup.listDuplicates(db, 'co', { nowMs: NOW });
  assert.strictEqual(r.total, 1);
  assert.strictEqual(JSON.stringify([...db.store]), before);
});
ok('"not a duplicate" keeps both cards, drops the tag and never asks again', async () => {
  const db = fakeDb(pairSeed());
  await dup.keepSeparate(db, FV, 'co', { aId: 'b', bId: 'a', actor });
  assert.strictEqual(contacts(db).length, 2);
  assert.deepStrictEqual(db.store.get(`${C}/b`).tags, ['Agent prospect']);
  assert.strictEqual(db.store.get(`${C}/b`).email, 'js@y.com');
  assert.strictEqual((await dup.listDuplicates(db, 'co')).total, 0);
  assert.deepStrictEqual(automations(db), []);
});
ok('a merge fills blanks, replaces nothing, and keeps the rest beside it', async () => {
  const db = fakeDb(pairSeed());
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW });
  const [c, ...rest] = contacts(db);
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(c.email, 'jane@x.com'); assert.strictEqual(c.phone, '4055550101'); assert.strictEqual(c.companyName, 'KW');
  assert.deepStrictEqual(c.altEmails, ['js@y.com']); assert.deepStrictEqual(c.altPhones, ['9185550199']);
  assert.deepStrictEqual(c.tags, ['Lead', 'Agent prospect']);
});
ok('an opt-out survives a merge and a consent never moves', async () => {
  const db = fakeDb(pairSeed());
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW });
  const c = contacts(db)[0];
  assert.strictEqual(c.emailOptOut, true); assert.strictEqual(c.emailOptOutSource, 'unsubscribe-link');
  assert.strictEqual(c.smsConsent, true); assert.strictEqual(c.marketingConsent, undefined);
  const patch = dup.mergePatch({ name: 'A B', smsConsent: true }, { name: 'A B', phone: '4055550101', smsConsent: true, smsOptedOut: true, smsMarketingConsent: true });
  assert.ok(!('phone' in patch), 'a consent was stretched over a number it was not given for');
  assert.deepStrictEqual(Object.keys(patch).filter((k) => /consent|conversational/i.test(k)), []);
  assert.strictEqual(patch.smsOptedOut, true);
});
ok('a merge starts no automation, and leaves none switched off', async () => {
  const db = fakeDb(pairSeed());
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW });
  assert.deepStrictEqual(automations(db), []);
  assert.ok(!('_automationSuppressed' in contacts(db)[0]));
});
ok('history, texts and linked records follow; the removed card is saved whole', async () => {
  const db = fakeDb({
    ...pairSeed(), [`${C}/b/notes/n1`]: { text: 'hi' }, [`${C}/b/emails/e1`]: { subject: 's' }, [`${C}/a/notes/n0`]: { text: 'old' },
    'companies/co/conversations/b': { contactId: 'b' }, 'companies/co/conversations/b/messages/m1': { body: 'text' },
    'companies/co/tasks/t1': { contactId: 'b', contactName: 'JS' }, 'companies/co/enrollments/en1': { contactId: 'b', status: 'completed' },
    'companies/co/appointments/ap1': { contactId: 'b', status: 'completed', startAt: ts(NOW - 1) }, 'orders/o1': { contactId: 'b' }
  });
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, appointmentHash: () => 'H', nowMs: NOW });
  for (const p of [`${C}/a/notes/n1`, `${C}/a/notes/n0`, `${C}/a/emails/e1`, 'companies/co/conversations/a/messages/m1']) assert.ok(db.store.has(p), `${p} was lost`);
  assert.ok(![...db.store.keys()].some((k) => k.startsWith(`${C}/b`) || k.startsWith('companies/co/conversations/b')), 'something was left on the removed card');
  assert.deepStrictEqual(db.store.get('companies/co/tasks/t1'), { contactId: 'a', contactName: 'Jane Smith' });
  assert.strictEqual(db.store.get('orders/o1').contactId, 'a');
  assert.strictEqual(db.store.get('companies/co/enrollments/en1').status, 'completed');
  // The marker the booking trigger looks for, and the calendar's own hash.
  assert.ok(db.store.has('companies/co/appointments/ap1/automation/booked_a'));
  assert.strictEqual(db.store.get('companies/co/appointments/ap1').googleSyncHash, 'H');
  assert.strictEqual(db.store.get('companies/co/mergedContacts/b').removed.email, 'js@y.com');
});
ok('an unsubscribe link sent to the removed card still finds the person', async () => {
  const db = fakeDb(pairSeed());
  assert.strictEqual(await dup.mergedInto(db, 'co', 'b'), null);
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW });
  assert.deepStrictEqual(await dup.mergedInto(db, 'co', 'b'), { contactId: 'a', unsubToken: 'T' });
  assert.strictEqual(await dup.mergedInto(db, 'co', 'nobody'), null);
});
ok('a card in use must be the one kept, and two in use are refused', async () => {
  const seed = { ...pairSeed(), 'companies/co/enrollments/e': { contactId: 'b', status: 'active' } };
  let db = fakeDb(seed);
  assert.strictEqual((await dup.listDuplicates(db, 'co', { nowMs: NOW })).pairs[0].mustKeep, 'b');
  await assert.rejects(dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW }), /Keep Jane Smith instead/);
  assert.strictEqual(contacts(db).length, 2);
  db = fakeDb({ ...seed, 'companies/co/appointments/x': { contactId: 'a', status: 'scheduled', startAt: ts(NOW + 1e6) } });
  await assert.rejects(dup.mergeContacts(db, FV, 'co', { keepId: 'b', removeId: 'a', actor, nowMs: NOW }), /can't be merged yet/);
  assert.strictEqual(contacts(db).length, 2);
});
ok('a merge that stopped half way comes back and can be finished', async () => {
  const db = fakeDb({ ...pairSeed(), [`${C}/b/notes/n1`]: { text: 'hi' }, 'companies/co/tasks/t1': { contactId: 'b' } });
  const real = db.collection; let fail = true;
  db.collection = (n) => { if (n === 'orders' && fail) throw new Error('network'); return real(n); };
  await assert.rejects(dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW }), /network/);
  assert.strictEqual(contacts(db).length, 2);
  assert.strictEqual((await dup.listDuplicates(db, 'co', { nowMs: NOW })).total, 1);
  await assert.rejects(dup.mergeContacts(db, FV, 'co', { keepId: 'b', removeId: 'a', actor, nowMs: NOW }), /already started the other way/);
  await assert.rejects(dup.keepSeparate(db, FV, 'co', { aId: 'a', bId: 'b', actor }), /already started/);
  fail = false;
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor, nowMs: NOW });
  assert.strictEqual(contacts(db).length, 1);
  assert.ok(db.store.has(`${C}/a/notes/n1`));
  assert.strictEqual((await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: 'b', actor })).already, true);
});

// ── The weekly list ────────────────────────────────────────────────────────
const LIST = [
  { name: 'New Person', email: 'new@x.com', phone: '405-555-0111', companyName: 'KW' },
  { name: 'Jane Smith', email: 'jane@x.com' },
  { name: 'Jane Smith', email: 'third@z.com' },
  { name: 'Tom Jones', email: 'jane@x.com', phone: '4055550122' },
  { name: 'License Only', licenseNumber: '777' },
  { name: 'Company Only', companyName: 'Redbud' },
  { name: 'Nothing Else' }, { name: 'Bad Mail', email: 'nope' }, { name: 'Mono' }
];
const run = (db, extra) => dup.importProspects(db, FV, 'co', { rows: LIST, listTag: 'Public agent list', ...extra });
ok('each row is added, sent to review, skipped or refused', async () => {
  const db = fakeDb({ [`${C}/a`]: contact({ name: 'Jane Smith', email: 'Jane@x.com', phone: '4055550101' }) });
  const r = await run(db);
  assert.deepStrictEqual([r.added, r.addedForReview, r.alreadyInCrm, r.rejected], [3, 2, 1, 3]);
  assert.deepStrictEqual(r.review.map((x) => x.name), ['Jane Smith', 'Tom Jones']);
  const tom = contacts(db).find((c) => c.name === 'Tom Jones');
  assert.strictEqual(tom.email, null, 'two cards hold one address'); assert.strictEqual(tom.listedEmail, 'jane@x.com');
  assert.ok(tom.tags.includes(dup.REVIEW_TAG) && /Possible duplicate of Jane Smith/.test(tom.sourceDetail));
  assert.strictEqual((await dup.listDuplicates(db, 'co')).total, 2);
});
ok('an import starts no automation, records no consent and touches no existing contact', async () => {
  const jane = contact({ name: 'Jane Smith', email: 'jane@x.com' });
  const db = fakeDb({ [`${C}/a`]: jane });
  await run(db);
  assert.deepStrictEqual(automations(db), []);
  assert.deepStrictEqual(db.store.get(`${C}/a`), jane);
  assert.ok(!db.events.some((e) => e.id === 'a'));
  for (const c of contacts(db).filter((x) => x.id !== 'a')) {
    assert.deepStrictEqual(Object.keys(c).filter((k) => /consent|conversational|opted|suppressed/i.test(k)), []);
    assert.strictEqual(c.noOptIn, true); assert.strictEqual(c.lastContactedAt, null);
  }
  assert.ok(![...db.store.keys()].some((k) => /enrollments|conversations|emails|campaigns/.test(k)));
});
ok('sending the same list again adds nobody, even after a review', async () => {
  const db = fakeDb({ [`${C}/a`]: contact({ name: 'Jane Smith', email: 'jane@x.com', phone: '4055550101' }) });
  await run(db);
  let n = contacts(db).length;
  let again = await run(db);
  assert.deepStrictEqual([again.added, again.addedForReview, contacts(db).length], [0, 0, n]);
  const { pairs } = await dup.listDuplicates(db, 'co');
  const other = (p) => (p.a.id === 'a' ? p.b.id : p.a.id);
  await dup.mergeContacts(db, FV, 'co', { keepId: 'a', removeId: other(pairs[0]), actor });
  await dup.keepSeparate(db, FV, 'co', { aId: 'a', bId: other(pairs[1]), actor });
  n = contacts(db).length;
  again = await run(db);
  assert.deepStrictEqual([again.added, again.addedForReview, contacts(db).length], [0, 0, n]);
  assert.strictEqual((await dup.listDuplicates(db, 'co')).total, 0);
});
ok('a dry run writes nothing', async () => {
  const db = fakeDb();
  const r = await run(db, { dryRun: true });
  assert.ok(r.dryRun && r.added > 0);
  assert.strictEqual(db.store.size, 0);
});
ok('one office\'s agents are all added, none held for review', async () => {
  const db = fakeDb();
  const r = await run(db, { rows: ['Ann Ash', 'Bo Birch', 'Cy Cedar', 'Di Dogwood'].map((name) => ({ name, phone: '4055550100', email: 'info@office.com' })) });
  assert.deepStrictEqual([r.added, r.addedForReview], [4, 0]);
  assert.strictEqual(contacts(db).filter((c) => c.email === 'info@office.com').length, 1);
  assert.strictEqual((await dup.listDuplicates(db, 'co')).total, 0);
});
ok('a tag that a sequence uses is refused', async () => {
  const db = fakeDb({ 'companies/co/sequences/s': { active: false, trigger: { type: 'tag_added', value: 'Coaching lead' }, onlyIfTagged: ['Audit'] } });
  for (const listTag of ['coaching lead', 'Audit', 'Recruiting', 'Unsubscribed']) {
    await assert.rejects(run(db, { listTag, reservedTags: ['Recruiting'] }), /Nothing was added/);
  }
  assert.strictEqual(contacts(db).length, 0);
  await assert.rejects(run(db, { rows: Array(101).fill(LIST[0]) }), /at most 100/);
});
ok('someone from a list is skipped by the quiet-lead sequence until they opt in', () => {
  const seq = { trigger: { value: '7' } };
  const c = { id: 'x', email: 'x@x.com', stage: 'new', createdAt: ts(NOW - 10 * 864e5) };
  const why = (o) => quietSkipReason({ ...c, ...o }, seq, { nowMs: NOW });
  assert.strictEqual(why({}), null);
  assert.strictEqual(why({ noOptIn: true }), 'from a prospect list, has not opted in');
  assert.strictEqual(why({ noOptIn: true, marketingConsent: true }), null);
});

// ── The wiring ─────────────────────────────────────────────────────────────
const index = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
ok('a broad campaign leaves prospects out; one aimed at a tag does not', async () => {
  const start = index.indexOf('async function collectRecipients(');
  const collect = new Function('isEmailSuppressed', 'ensureUnsubToken', `${index.slice(start, index.indexOf('\n}\n', start) + 2)}\nreturn collectRecipients;`)(() => false, async () => 't');
  const rows = [{ id: 'l', email: 'l@x.com' }, { id: 'p', email: 'p@x.com', noOptIn: true }, { id: 'q', email: 'q@x.com', noOptIn: true, marketingConsent: true }];
  const got = { docs: rows.map((r) => ({ id: r.id, ref: {}, data: () => r })) };
  const col = { where: () => ({ get: async () => got }), get: async () => got };
  const db = { collection: () => ({ doc: () => ({ collection: () => col }) }) };
  const ids = async (f) => (await collect(db, 'co', f)).map((r) => r.contactId);
  assert.deepStrictEqual(await ids({ mode: 'all_contacts' }), ['l', 'q']);
  assert.deepStrictEqual(await ids({ mode: 'stages', stages: ['new'] }), ['l', 'q']);
  assert.deepStrictEqual(await ids({ mode: 'tags', tags: ['Agent prospect'] }), ['l', 'p', 'q']);
});
ok('both functions check for a company admin before anything else touches data', () => {
  for (const [name, use] of [['listCrmDuplicates', 'duplicates.listDuplicates('], ['resolveCrmDuplicate', 'duplicates.mergeContacts(']]) {
    const body = index.slice(index.indexOf(`exports.${name} = `)).split('\n});\n')[0];
    assert.ok(body.indexOf('await assertCompanyAdmin(') > 0 && body.indexOf('await assertCompanyAdmin(') < body.indexOf(use), name);
  }
});
ok('the made-up pairs can only show on a preview address', () => {
  const page = fs.readFileSync(path.join(root, 'public/js/crm-duplicates.js'), 'utf8');
  const re = new RegExp(page.match(/\/(--\S+?)\/\.test\(location\.hostname\)/)[1]);
  assert.ok(re.test('the-1p-leadership--pr1-x-abc.web.app'));
  for (const live of ['the1pnation.com', 'www.the1pnation.com', 'the-1p-leadership.web.app']) assert.ok(!re.test(live), live);
  assert.ok(page.indexOf('isPreviewHost() &&') < page.indexOf("import('./crm-duplicates-sample.js')"));
});
ok('the connector can import but not approve, and logs no names or numbers', async () => {
  const zod = new Proxy(() => zod, { get: (t, k) => (k === 'then' ? undefined : zod), apply: () => zod });
  const load = Module._load;
  Module._load = function (id, ...rest) { return id === 'zod' ? { z: zod } : load.call(this, id, ...rest); };
  let edit;
  try { edit = require(path.join(root, 'functions/mcp/edit.js')); } finally { Module._load = load; }
  const db = fakeDb();
  const tools = {};
  const auditRows = [];
  const col = db.collection;
  db.collection = (n) => (n === 'mcpAuditLog' ? { add: async (r) => auditRows.push(r) } : col(n));
  edit.registerEditTools({ registerTool: (n, c, f) => { tools[n] = { c, f }; } }, db, { admin: { firestore: { FieldValue: FV } }, getCompanyId: async () => 'co' });
  assert.deepStrictEqual(Object.keys(tools).filter((n) => /merge|duplicate/i.test(n)), []);
  assert.ok(!('logArgs' in tools.import_prospects.c));
  const lines = []; const log = console.log; console.log = (l) => lines.push(l);
  let out;
  try { out = await tools.import_prospects.f({ people: LIST, listTag: 'Public agent list' }); } finally { console.log = log; }
  const r = JSON.parse(out.content[0].text);
  assert.strictEqual(r.sequencesStarted + r.messagesSent, 0); assert.ok(r.added > 0);
  assert.strictEqual(auditRows.length, 1);
  assert.ok(!/@|555|Smith/.test(JSON.stringify(auditRows) + lines.join('')), 'a prospect\'s details reached a log');
  console.log = () => {};
  let refused;
  try { refused = await tools.import_prospects.f({ people: LIST, listTag: 'Recruiting' }); } finally { console.log = log; }
  assert.ok(refused.isError && /notDone/.test(refused.content[0].text));
});

(async () => {
  let passed = 0;
  for (const [name, fn] of cases) {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.stack)); process.exitCode = 1; }
  }
  console.log(`\n${passed} of ${cases.length} passed`);
})();
