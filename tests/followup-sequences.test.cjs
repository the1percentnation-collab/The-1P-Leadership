// The five follow-up sequences (scripts/seed-followup-sequences.js), against
// the shipped source.
//
// They only work if four things stay true: each one starts on the exact tag
// (or trigger) the product writes, each is created paused and stays the
// owner's to switch on, a re-run never overwrites what the owner changed, and
// the copy keeps to the brand rules and, for the insurance emails, the
// Aligned Wealth ones. tests/followup-e2e.test.mjs runs the whole path on the
// emulators; tests/quiet-leads.test.cjs holds the quiet-lead rules.
//
// Run: node tests/followup-sequences.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const src = read('functions/index.js');
const lead = require('../scripts/seed-lead-sequences.js');
const seed = require('../scripts/seed-followup-sequences.js');
const careers = require('../functions/careers.js');
const quiet = require('../functions/quiet-leads.js');
const { SEQUENCES, TAGS, QUIET_AUDIENCE, QUIET_DAYS, RECRUIT_TAGS, INSURANCE_DISCLOSURE, DASHBOARD_URL, renderCopy } = seed;
const { AUDIT_FORM_URL, CALL_URL, AUDIT_BOOK_URL, schedule, seedInto, storedSteps } = lead;

function grab(name) {
  let i = src.indexOf(`\nasync function ${name}(`);
  if (i < 0) i = src.indexOf(`\nfunction ${name}(`);
  if (i < 0) throw new Error('not found: ' + name);
  const bodyStart = src.indexOf(') {', i) + 2;
  let d = 0, started = false;
  for (let j = bodyStart; j < src.length; j++) {
    if (src[j] === '{') { d++; started = true; }
    else if (src[j] === '}') { d--; if (started && d === 0) return src.slice(i + 1, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

let passed = 0;
const pending = [];
function ok(name, run) {
  const done = () => { passed++; console.log('  ✓ ' + name); };
  const fail = (e) => { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; };
  try {
    const r = run();
    if (r && typeof r.then === 'function') pending.push(r.then(done, fail));
    else done();
  } catch (e) { fail(e); }
}

const byId = (id) => SEQUENCES.find((s) => s.id === id);
const emails = (s) => s.steps.filter((x) => x.channel === 'email');
const tasks = (s) => s.steps.filter((x) => x.channel === 'task');
const allEmails = SEQUENCES.flatMap((s) => emails(s).map((e) => ({ seq: s, step: e })));
const allSteps = SEQUENCES.flatMap((s) => s.steps.map((e) => ({ seq: s, step: e })));
const INS = 'client-insurance-inquiry';

// A stand-in for the one Firestore path the seed touches.
function fakeDb(initial = {}) {
  const docs = new Map(Object.entries(initial));
  return {
    docs,
    collection: () => ({ doc: () => ({ collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: docs.has(id), data: () => docs.get(id) }),
      set: async (data) => { docs.set(id, Object.assign({}, docs.get(id) || {}, data)); }
    }) }) }) })
  };
}
const NOW = () => 'now';
const run = (db) => seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW, sequences: SEQUENCES, seededBy: 'seed-followup-sequences' });

console.log('they start on what the product writes');

ok('five sequences with fixed, unique ids, none shared with the other seeds', () => {
  assert.deepStrictEqual(SEQUENCES.map((s) => s.id), [
    'lead-scorecard-delivered', 'lead-speaking-request', 'customer-welcome', 'lead-went-quiet', 'client-insurance-inquiry'
  ]);
  const others = [...lead.SEQUENCES, ...require('../scripts/seed-recruit-stage-sequences.js').SEQUENCES].map((s) => s.id);
  SEQUENCES.forEach((s) => assert.ok(!others.includes(s.id), s.id));
});
ok('the scorecard tag is the one "Mark delivered" writes', () => {
  assert.strictEqual(/const SCORECARD_DELIVERED_TAG = '([^']+)';/.exec(src)[1], TAGS.scorecard);
  assert.deepStrictEqual(byId('lead-scorecard-delivered').trigger, { type: 'tag_added', value: TAGS.scorecard });
  const fn = src.slice(src.indexOf('exports.onScorecardDelivered'), src.indexOf('// ── The recruiting pipeline'));
  assert.ok(/onDocumentWritten\('auditScorecards\/\{scorecardId\}'/.test(fn));
  assert.ok(/tags: FV\.arrayUnion\(SCORECARD_DELIVERED_TAG\)/.test(fn));
  // The page sets the status this trigger waits for.
  assert.ok(/current\.sc\.status = 'delivered'/.test(read('public/js/scorecards.js')));
});
ok('only the write that marks it delivered counts, once', () => {
  const newly = new Function(grab('scorecardNewlyDelivered') + '\nreturn scorecardNewlyDelivered;')();
  assert.strictEqual(newly(null, { status: 'delivered' }), true);
  assert.strictEqual(newly({ status: 'draft' }, { status: 'delivered' }), true);
  assert.strictEqual(newly({ status: 'delivered' }, { status: 'delivered' }), false, 'an edit after delivery');
  assert.strictEqual(newly({ status: 'draft' }, { status: 'draft' }), false);
  assert.strictEqual(newly({ status: 'delivered' }, null), false, 'a deleted scorecard');
});
ok('the speaking tag is the one the /speaking form writes', () => {
  assert.ok(new RegExp(`'speaking': \\{ source: 'Speaking Request', tags: \\['${TAGS.speaking}'\\] \\}`).test(src));
  assert.deepStrictEqual(byId('lead-speaking-request').trigger, { type: 'tag_added', value: TAGS.speaking });
});
ok('the insurance tag is the one the insurance form writes, and no other form writes it', () => {
  const services = /const FIN_SERVICES = \{([\s\S]*?)\n\};/.exec(src)[1];
  const line = (key) => services.split('\n').find((l) => l.includes(`'${key}':`));
  assert.ok(line('insurance').includes(`'${TAGS.insurance}'`));
  // The investments waitlist offers nothing, so it must never start this.
  assert.ok(!line('investments-waitlist').includes(`'${TAGS.insurance}'`));
  assert.ok(!line('bookkeeping').includes(`'${TAGS.insurance}'`));
  assert.deepStrictEqual(byId(INS).trigger, { type: 'tag_added', value: TAGS.insurance });
});
ok('insurance emails go only to people who ticked the contact box', () => {
  assert.deepStrictEqual(byId(INS).onlyIfTagged, [TAGS.optIn]);
  const fn = src.slice(src.indexOf('exports.registerServiceInterest'), src.indexOf('// Native lead capture'));
  assert.ok(new RegExp(`if \\(consent\\) tags\\.push\\('${TAGS.optIn}'\\)`).test(fn));
  // Tag and consent land in one write, so the check sees both.
  assert.ok(fn.indexOf("tags.push('" + TAGS.optIn) < fn.indexOf('upsertCrmContact('));
  assert.ok(/It is okay to contact me by phone or email about this request/.test(read('public/financial-services.html')));
});
ok('the customer tag is the one a purchase writes, and recruits are skipped', () => {
  assert.ok(new RegExp(`tags: \\['${TAGS.customer}'\\]`).test(grab('purchaseContactPatch')));
  const s = byId('customer-welcome');
  assert.deepStrictEqual(s.trigger, { type: 'tag_added', value: TAGS.customer });
  assert.deepStrictEqual(s.skipIfTagged, careers.RECRUIT_SEQUENCE_TAGS);
  assert.deepStrictEqual(RECRUIT_TAGS, careers.RECRUIT_SEQUENCE_TAGS);
});
ok('the quiet-lead sequence waits 30 days and takes the four kinds of lead worth a note', () => {
  const s = byId('lead-went-quiet');
  assert.deepStrictEqual(s.trigger, { type: 'went_quiet', value: '30' });
  assert.strictEqual(quiet.quietDays(s.trigger.value), QUIET_DAYS);
  assert.deepStrictEqual(s.onlyIfTagged, [lead.TAGS.audit, lead.TAGS.priority, lead.TAGS.teamFocusTax, TAGS.speaking]);
  assert.deepStrictEqual(QUIET_AUDIENCE, s.onlyIfTagged);
  assert.strictEqual(s.oncePerContact, true);
});

console.log('how they hand off');

ok('the scorecard sequence ends whatever Audit sequence was still running, once', () => {
  const s = byId('lead-scorecard-delivered');
  assert.strictEqual(s.stopOthersOnEnroll, true);
  assert.strictEqual(s.oncePerContact, true);
  SEQUENCES.filter((x) => x.id !== s.id).forEach((x) => assert.strictEqual(x.stopOthersOnEnroll, false, x.id));
});
ok('every one of them ends on a reply', () => {
  SEQUENCES.forEach((s) => assert.strictEqual(s.stopOnReply, true, s.id));
});
ok('the four that ask for a conversation end on a booking or a purchase', () => {
  SEQUENCES.filter((s) => s.id !== 'customer-welcome').forEach((s) => assert.ok(s.stopOnBooking && s.stopOnPurchase, s.id));
});
ok('the customer welcome survives a booking and a second order, and never repeats', () => {
  const s = byId('customer-welcome');
  assert.strictEqual(s.stopOnBooking, false);
  assert.strictEqual(s.stopOnPurchase, false);
  assert.strictEqual(s.oncePerContact, true);
  // A purchase stops sequences before it tags, so this one is not stopped by
  // the purchase that starts it.
  const fn = src.slice(src.indexOf('// ── A purchase closes the loop'), src.indexOf('exports.onEnrollmentCreated'));
  assert.ok(/Sequences stop before the contact changes/.test(fn));
});
ok('a delivered scorecard counts as contact, so a quiet-lead note does not follow it', () => {
  const fn = src.slice(src.indexOf('exports.onScorecardDelivered'), src.indexOf('// ── The recruiting pipeline'));
  assert.ok(/lastContactedFields\('email', 'out'\)/.test(fn));
});

console.log('seeding');

ok('created paused, with the owner as creator so tasks reach them', async () => {
  const db = fakeDb();
  const report = await run(db);
  assert.strictEqual(report.length, 5);
  report.forEach((r) => { assert.strictEqual(r.action, 'created'); assert.strictEqual(r.active, false); });
  SEQUENCES.forEach((s) => {
    const d = db.docs.get(s.id);
    assert.strictEqual(d.active, false, s.id);
    assert.strictEqual(d.createdBy, 'owner-1', s.id);
    assert.strictEqual(d.seededBy, 'seed-followup-sequences');
    assert.deepStrictEqual(d.trigger, s.trigger, s.id);
    assert.deepStrictEqual(d.steps, storedSteps(s.steps), s.id);
  });
  assert.deepStrictEqual(db.docs.get('lead-went-quiet').onlyIfTagged, QUIET_AUDIENCE);
  assert.deepStrictEqual(db.docs.get(INS).onlyIfTagged, [TAGS.optIn]);
  assert.deepStrictEqual(db.docs.get('customer-welcome').skipIfTagged, RECRUIT_TAGS);
  // A seed-only instruction is not stored on the sequence.
  assert.ok(!('keepOwnerTrigger' in db.docs.get('lead-went-quiet')));
});
ok('a re-run never flips the switch, either way', async () => {
  const db = fakeDb();
  await run(db);
  db.docs.get('lead-speaking-request').active = true;
  const report = await run(db);
  assert.strictEqual(db.docs.get('lead-speaking-request').active, true);
  assert.strictEqual(report.find((r) => r.id === 'lead-speaking-request').active, true);
  SEQUENCES.filter((s) => s.id !== 'lead-speaking-request').forEach((s) => assert.strictEqual(db.docs.get(s.id).active, false, s.id));
});
ok('a re-run keeps the days and the audience the owner set on the quiet-lead sequence', async () => {
  const db = fakeDb();
  await run(db);
  Object.assign(db.docs.get('lead-went-quiet'), { trigger: { type: 'went_quiet', value: '45' }, onlyIfTagged: ['Alignment Audit'] });
  await run(db);
  assert.deepStrictEqual(db.docs.get('lead-went-quiet').trigger, { type: 'went_quiet', value: '45' });
  assert.deepStrictEqual(db.docs.get('lead-went-quiet').onlyIfTagged, ['Alignment Audit']);
});
ok('a re-run restores the consent rule on the insurance sequence', async () => {
  // Not the owner's to remove by accident: it is what keeps the emails to
  // people who agreed to them.
  const db = fakeDb();
  await run(db);
  db.docs.get(INS).onlyIfTagged = [];
  await run(db);
  assert.deepStrictEqual(db.docs.get(INS).onlyIfTagged, [TAGS.optIn]);
});
ok('a re-run keeps copy the owner edited', async () => {
  const db = fakeDb();
  await run(db);
  const d = db.docs.get('customer-welcome');
  d.steps = d.steps.map((s, i) => (i === 0 ? { ...s, subject: 'Welcome in' } : s));
  const report = await run(db);
  assert.strictEqual(db.docs.get('customer-welcome').steps[0].subject, 'Welcome in');
  assert.strictEqual(report.find((r) => r.id === 'customer-welcome').action, 'kept your edits');
});
ok('the seven lead sequences are seeded exactly as before', async () => {
  const db = fakeDb();
  await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  lead.SEQUENCES.forEach((s) => {
    assert.deepStrictEqual(db.docs.get(s.id).trigger, s.trigger, s.id);
    assert.ok(!('onlyIfTagged' in db.docs.get(s.id)), s.id + ' gained an audience filter');
  });
});

console.log('timing');

ok('the schedules are the ones the guide describes', () => {
  assert.deepStrictEqual(schedule(byId('lead-scorecard-delivered').steps), [0, 48, 168, 336]);
  assert.deepStrictEqual(schedule(byId('lead-speaking-request').steps), [0, 0, 96, 192, 336]);
  assert.deepStrictEqual(schedule(byId('customer-welcome').steps), [24, 168, 720, 720]);
  assert.deepStrictEqual(schedule(byId('lead-went-quiet').steps), [0, 720, 720]);
  assert.deepStrictEqual(schedule(byId(INS).steps), [0, 0, 48, 120, 168]);
});
ok('a request is answered the moment it arrives, with a task for the owner at once', () => {
  ['lead-speaking-request', INS].forEach((id) => {
    const s = byId(id);
    assert.deepStrictEqual([s.steps[0].channel, s.steps[0].delayHours], ['email', 0], id);
    assert.deepStrictEqual([s.steps[1].channel, s.steps[1].delayHours], ['task', 0], id);
  });
});
ok('a delivered scorecard puts the call on the owner\'s list before any email goes', () => {
  const s = byId('lead-scorecard-delivered');
  assert.deepStrictEqual([s.steps[0].channel, s.steps[0].delayHours], ['task', 0]);
  assert.strictEqual(s.steps[1].delayHours, 48);
});
ok('the customer welcome waits a day, so it never lands on top of the receipt', () => {
  assert.strictEqual(byId('customer-welcome').steps[0].delayHours, 24);
});
ok('the quiet-lead closing note is 30 days after the first, then a decision for the owner', () => {
  const s = byId('lead-went-quiet');
  assert.deepStrictEqual(s.steps.map((x) => x.channel), ['email', 'email', 'task']);
  assert.ok(/Lost/.test(s.steps[2].body));
});
ok('no texts: every step is an email or a task, and every sequence has a task', () => {
  allSteps.forEach(({ seq, step }) => assert.ok(['email', 'task'].includes(step.channel), seq.id));
  SEQUENCES.forEach((s) => assert.ok(tasks(s).length >= 1, s.id));
});

console.log('copy');

ok('every email has a short subject, opens with the first name and is signed', () => {
  allEmails.forEach(({ seq, step }) => {
    assert.ok(step.subject && step.subject.length <= 60, `${seq.id}: subject "${step.subject}"`);
    assert.ok(step.body.startsWith('{{firstName}},\n\n'), `${seq.id}: "${step.subject}" opening`);
    assert.ok(/\n\nAnthony( Brown Sr\.)?(\n|$)/.test(step.body), `${seq.id}: "${step.subject}" is unsigned`);
  });
  SEQUENCES.forEach((s) => assert.ok(/\n\nAnthony Brown Sr\.\n/.test(emails(s)[0].body), s.id + ': the first email carries the full name'));
});
ok('a task is one line that fits a task title', () => {
  SEQUENCES.forEach((s) => tasks(s).forEach((t) => {
    assert.ok(!t.subject && t.body && !t.body.includes('\n'), s.id);
    assert.ok(t.body.length <= 150, `${s.id}: task is ${t.body.length} characters`);
    assert.ok(t.body.includes('{{firstName}}'), s.id + ': the task does not say who');
  }));
});
ok('the only merge field is the first name', () => {
  allSteps.forEach(({ seq, step }) => {
    (`${step.subject || ''} ${step.body}`.match(/\{\{[^}]+\}\}/g) || []).forEach((t) => assert.strictEqual(t, '{{firstName}}', `${seq.id}: ${t}`));
  });
});
ok('links go only to three pages, and those pages exist', () => {
  const allowed = [CALL_URL, AUDIT_FORM_URL, DASHBOARD_URL];
  allEmails.forEach(({ seq, step }) => {
    (step.body.match(/https?:\/\/\S+/g) || []).forEach((u) => assert.ok(allowed.includes(u), `${seq.id}: ${u}`));
  });
  ['book-a-call.html', 'corporate.html', 'dashboard.html'].forEach((f) => assert.ok(fs.existsSync(path.join(root, 'public', f)), f));
  assert.ok(/<section id="audit"/.test(read('public/corporate.html')));
});
ok('every client email leaves a next step: a link, or a reply that is asked for', () => {
  allEmails.filter(({ seq }) => seq.id !== INS).forEach(({ seq, step }) => {
    assert.ok(/https:\/\/the1pnation\.com\//.test(step.body), `${seq.id}: "${step.subject}" has no link`);
  });
  emails(byId(INS)).forEach((e) => assert.ok(/reply with/i.test(e.body), `"${e.subject}" does not ask for a reply`));
});
ok('the Audit is invited through its form, never the calendar, so the request is prepared for', () => {
  allEmails.forEach(({ seq, step }) => assert.ok(!step.body.includes(AUDIT_BOOK_URL), seq.id));
  ['lead-speaking-request', 'customer-welcome', 'lead-went-quiet'].forEach((id) => {
    assert.ok(emails(byId(id)).some((e) => e.body.includes(AUDIT_FORM_URL)), id + ' never offers the Audit');
  });
});
ok('the Audit is described the way /corporate describes it', () => {
  const page = read('public/corporate.html');
  assert.ok(/Forty-five minutes on Zoom/.test(page) && /within 48 hours/.test(page) && /Not a sales call/.test(page));
  allEmails.filter(({ step }) => step.body.includes(AUDIT_FORM_URL)).forEach(({ seq, step }) => {
    assert.ok(/45[- ]minute/.test(step.body), `${seq.id}: "${step.subject}" length`);
    assert.ok(/one-page Alignment Scorecard/.test(step.body), `${seq.id}: "${step.subject}" scorecard`);
  });
  assert.ok(/within 48 hours/.test(emails(byId('lead-speaking-request'))[2].body));
  assert.ok(/It is not a sales call/.test(emails(byId('lead-speaking-request'))[2].body));
});
ok('the scorecard emails point at the step the scorecard itself recommends', () => {
  assert.ok(/Recommended next step/.test(read('public/js/scorecard-core.js')));
  assert.ok(/recommended next step/.test(emails(byId('lead-scorecard-delivered'))[0].body));
});
ok('the speaking emails repeat what /speaking promises, and no more', () => {
  const page = read('public/speaking.html');
  assert.ok(/within one business day/.test(page) && /availability and a recommendation/.test(page));
  const first = emails(byId('lead-speaking-request'))[0].body;
  assert.ok(/within one business day/.test(first) && /availability/.test(first) && /recommendation/.test(first));
  assert.ok(/reply with availability and a recommendation within one business day/.test(tasks(byId('lead-speaking-request'))[0].body));
});
ok('emails that may reach someone the owner has already spoken to say so', () => {
  assert.ok(/If we have already spoken about it, you are set\./.test(emails(byId('lead-scorecard-delivered'))[0].body));
  assert.ok(/If we have already spoken, you are set\./.test(emails(byId('lead-speaking-request'))[1].body));
});
ok('every sequence that chases ends by saying it is the last note', () => {
  ['lead-scorecard-delivered', 'lead-speaking-request', 'lead-went-quiet', INS].forEach((id) => {
    const last = emails(byId(id)).slice(-1)[0];
    assert.ok(/This is my last note/.test(last.body), id);
  });
});
ok('no dashes, no pressure, no hype', () => {
  const banned = [
    /[—–]/, /act now/i, /limited time/i, /last chance/i, /don'?t miss/i, /hurry/i, /only \d+ (spots|seats)/i,
    /spots? (are )?(left|filling)/i, /\bASAP\b/i, /game.?chang/i, /crush(ing)? it/i, /hustle/i, /10x/i, /skyrocket/i,
    /guaranteed (results|returns)/i, /!!/, /\bFREE\b/, /before it'?s too late/i, /running out/i
  ];
  allSteps.forEach(({ seq, step }) => {
    const text = `${step.subject || ''}\n${step.body}`;
    banned.forEach((re) => assert.ok(!re.test(text), `${seq.id}: ${re} in "${step.subject || step.body.slice(0, 40)}"`));
    assert.ok(!/!/.test(text), `${seq.id}: exclamation mark`);
  });
  SEQUENCES.forEach((s) => assert.ok(!/[—–]/.test(s.name + s.purpose), s.id));
});
ok('no prices, and no results claimed for other clients', () => {
  allSteps.forEach(({ seq, step }) => {
    const text = `${step.subject || ''}\n${step.body}`;
    assert.ok(!/\$\s?\d/.test(text), `${seq.id}: a price`);
    // There are no case studies yet, so nothing may imply them.
    assert.ok(!/(my|our|other) clients|case stud|leaders like you have|teams? (I|we) (have )?worked with|\d+\s?%/i.test(text), `${seq.id}: "${step.subject}"`);
  });
});
ok('the day 30 note asks before sharing a customer\'s words', () => {
  const ask = emails(byId('customer-welcome'))[2].body;
  assert.ok(/I will ask before sharing any of it/.test(ask));
  assert.ok(/Both are optional/.test(ask));
});
ok('nothing claims a person wrote an automated email by hand', () => {
  allEmails.forEach(({ seq, step }) => {
    assert.ok(!/not (from )?a(n automated)? system|not automated|typed this|wrote this myself/i.test(step.body), seq.id);
  });
});
ok('Homestead is never mentioned, and the A.L.I.G.N. letters are never spelled out', () => {
  allSteps.forEach(({ seq, step }) => {
    const text = `${step.subject || ''} ${step.body}`;
    assert.ok(!/homestead/i.test(text), seq.id);
    assert.ok(!/A\.L\.I\.G\.N/.test(text), seq.id);
  });
});

console.log('Aligned Wealth rules');

ok('every insurance email ends with the statement the insurance form carries', () => {
  emails(byId(INS)).forEach((e) => assert.ok(e.body.endsWith('\n\n' + INSURANCE_DISCLOSURE), e.subject));
  const page = read('public/financial-services.html').replace(/\s+/g, ' ');
  [
    'Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation.',
    'Products and availability vary by state.',
    'not an application for coverage'
  ].forEach((part) => {
    assert.ok(page.includes(part), 'the page no longer says: ' + part);
    assert.ok(INSURANCE_DISCLOSURE.includes(part), 'the emails no longer say: ' + part);
  });
  assert.ok(/tax, legal or investment advice/.test(INSURANCE_DISCLOSURE));
});
ok('they are signed for Aligned Wealth, with the approved title', () => {
  const [first, ...rest] = emails(byId(INS));
  assert.ok(/\n\nAnthony Brown Sr\.\nLicensed Financial Services Professional\nAligned Wealth\n/.test(first.body));
  rest.forEach((e) => assert.ok(/\n\nAnthony\nAligned Wealth\n/.test(e.body), e.subject));
  // The One Percent appears only where the statement says the two are separate.
  emails(byId(INS)).forEach((e) => assert.ok(!/The One Percent/.test(e.body.replace(INSURANCE_DISCLOSURE, '')), e.subject));
});
ok('no restricted title, no promise, no product, carrier or price', () => {
  const banned = [
    /financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i, /fiduciary/i,
    /guarantee/i, /you (will|\'ll) (qualify|be approved|save)/i, /lowest|cheapest|best rate/i, /risk.?free/i,
    /term life|whole life|universal life|\bIUL\b|annuit|index(ed)? /i, /premium/i, /\bquote\b/i,
    /invest(ing|ment)s? (in|with)|returns?\b/i, /\$\s?\d/
  ];
  byId(INS).steps.forEach((step) => {
    const text = `${step.subject || ''}\n${step.channel === 'email' ? step.body.replace(INSURANCE_DISCLOSURE, '') : step.body}`;
    banned.forEach((re) => assert.ok(!re.test(text), `${re} in "${step.subject || step.body.slice(0, 40)}"`));
  });
});
ok('they carry no link: the booking page belongs to The One Percent', () => {
  emails(byId(INS)).forEach((e) => assert.ok(!/https?:\/\//.test(e.body), e.subject));
});
ok('the first email says the conversation is not a decision', () => {
  assert.ok(/You will not be asked to decide anything on that call/.test(emails(byId(INS))[0].body));
});
ok('the owner\'s task names the lead as an Aligned Wealth client, not a recruit', () => {
  assert.ok(/Aligned Wealth client/.test(tasks(byId(INS))[0].body));
});
ok('no other sequence mentions insurance or Aligned Wealth', () => {
  allSteps.filter(({ seq }) => seq.id !== INS).forEach(({ seq, step }) => {
    assert.ok(!/insurance|aligned wealth|coverage/i.test(`${step.subject || ''} ${step.body}`), seq.id);
  });
});

console.log('kept in step');

ok('the copy page is the script\'s copy, word for word', () => {
  assert.strictEqual(read('docs/crm-followup-sequence-copy.md'), renderCopy());
});
ok('the workflow runs the seed on a merge that touches it, and by hand', () => {
  const wf = read('.github/workflows/seed-followup-sequences.yml');
  assert.ok(/- 'scripts\/seed-followup-sequences\.js'/.test(wf));
  assert.ok(/- 'scripts\/seed-lead-sequences\.js'/.test(wf), 'the shared seeding rules');
  assert.ok(/workflow_dispatch:/.test(wf));
  assert.ok(/run: node seed-followup-sequences\.js/.test(wf));
  assert.ok(/branches:\s*\n\s*- main/.test(wf));
});
ok('the scripts list and the guide name the script', () => {
  assert.ok(/`seed-followup-sequences\.js`/.test(read('scripts/README.md')));
  const guide = read('docs/crm-followup-sequences.md');
  assert.ok(/scripts\/seed-followup-sequences\.js/.test(guide));
  SEQUENCES.forEach((s) => assert.ok(guide.includes(s.name), 'the guide does not list ' + s.name));
  assert.ok(!/[—–]/.test(guide + read('docs/crm-followup-sequence-copy.md')));
});
ok('the guide states the quiet-lead numbers the code uses', () => {
  const guide = read('docs/crm-followup-sequences.md');
  assert.ok(new RegExp(`between ${QUIET_DAYS} and ${QUIET_DAYS + quiet.QUIET_WINDOW_DAYS} days`).test(guide));
  assert.ok(new RegExp(`Up to ${quiet.QUIET_DAILY_CAP_DEFAULT} leads a day`).test(guide));
  assert.ok(/between 9am and 5pm/.test(guide));
});

Promise.all(pending).then(() => console.log(`\n${passed} passed`));
