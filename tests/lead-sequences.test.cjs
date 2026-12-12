// The lead and recruit sequences (scripts/seed-lead-sequences.js), against the
// shipped source.
//
// They only work if four things stay true: each one starts on the exact tag
// the site writes, each is created paused and stays the owner's to switch on,
// a re-run never overwrites copy the owner edited, and the copy keeps to the
// brand and compliance rules. The enrollment rules they lean on (a booking
// sequence limited to a tag, once per contact, skip if tagged) are extracted
// from functions/index.js and run. tests/lead-sequences-e2e.test.mjs runs the
// whole path on the emulators.
//
// Run: node tests/lead-sequences.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const src = read('functions/index.js');
const seed = require('../scripts/seed-lead-sequences.js');
const careers = require('../functions/careers.js');
const indeed = require('../functions/indeed-intake.js');
const {
  SEQUENCES, TAGS, RECRUIT_DISCLOSURE,
  AUDIT_BOOK_URL, AUDIT_FORM_URL, CALL_URL, CLC_URL, JOIN_URL,
  storedSteps, copyFingerprint, ownerEdited, schedule, renderCopy, seedInto
} = seed;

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
const triggerValueMatches = new Function(grab('triggerValueMatches') + '\nreturn triggerValueMatches;')();
const hasAnyTag = new Function(grab('hasAnyTag') + '\nreturn hasAnyTag;')();
const autoEnrollSrc = grab('autoEnroll');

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

// A stand-in for the one Firestore path the seed touches.
function fakeDb(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const merge = (a, b) => Object.assign({}, a, b);
  return {
    docs,
    collection: () => ({ doc: () => ({ collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: docs.has(id), data: () => docs.get(id) }),
      set: async (data) => { docs.set(id, merge(docs.get(id) || {}, data)); }
    }) }) }) })
  };
}
const NOW = () => 'now';

console.log('they start on the tags the site writes');

ok('eight sequences with fixed, unique ids', () => {
  assert.deepStrictEqual(SEQUENCES.map((s) => s.id), [
    'lead-audit-request', 'lead-audit-booked', 'lead-priority', 'lead-team-focus-tax',
    'recruit-coach', 'recruit-financial', 'recruit-not-sure', 'recruit-indeed'
  ]);
});
ok('the Audit tag is the one the /corporate form writes', () => {
  assert.ok(src.includes(`'alignment-audit': { source: 'Alignment Audit', tags: ['${TAGS.audit}', 'Corporate'] }`));
  assert.deepStrictEqual(byId('lead-audit-request').trigger, { type: 'tag_added', value: TAGS.audit });
});
ok('the Priority Lead tag is the one an assessment writes', () => {
  assert.ok(new RegExp(`isPriorityAssessmentLead\\([^)]*\\)[\\s\\S]{0,400}'${TAGS.priority}'`).test(src)
    || src.includes(`tags.push('${TAGS.priority}')`) || src.includes(`'${TAGS.priority}'`), 'Priority Lead tag not found in the backend');
  assert.deepStrictEqual(byId('lead-priority').trigger, { type: 'tag_added', value: TAGS.priority });
});
ok('the Team Focus Tax tag is the one the calculator writes in team mode', () => {
  assert.ok(src.includes(`if (formType === 'focus-tax' && fields.mode === 'team') tags.push('Corporate', '${TAGS.teamFocusTax}');`));
  const s = byId('lead-team-focus-tax');
  assert.deepStrictEqual(s.trigger, { type: 'tag_added', value: TAGS.teamFocusTax });
  // Someone who already asked for an Audit is not invited to one, running the
  // calculator twice does not restart it, and asking for an Audit ends it.
  assert.deepStrictEqual(s.skipIfTagged, [TAGS.audit]);
  assert.strictEqual(s.oncePerContact, true);
  assert.strictEqual(byId('lead-audit-request').stopOthersOnEnroll, true);
  assert.strictEqual(s.stopOnReply && s.stopOnBooking && s.stopOnPurchase, true);
});
ok('the Team Focus Tax emails call the number an estimate and promise nothing', () => {
  const s = byId('lead-team-focus-tax');
  const mail = emails(s);
  assert.strictEqual(mail.length, 3);
  assert.ok(/It is an estimate, built from your own inputs/.test(mail[0].body));
  mail.forEach((m) => {
    assert.ok(!/\$\s?\d|guarantee|studies show|on average|percent of|\d+%/i.test(m.body), 'a figure or a promise in: ' + m.subject);
    assert.ok(m.body.includes('https://the1pnation.com/corporate#audit'), 'no Audit link in: ' + m.subject);
  });
  // The report itself goes out at once, so the first email waits a day.
  assert.deepStrictEqual(s.steps.map((x) => x.channel), ['task', 'email', 'email', 'email']);
  assert.deepStrictEqual(s.steps.map((x) => x.delayHours), [0, 24, 72, 72]);
});
ok('the recruit tags are the ones /join and Indeed write', () => {
  assert.strictEqual(TAGS.coach, careers.CAREER_ROLE_TAGS.coach);
  assert.strictEqual(TAGS.notSure, careers.CAREER_ROLE_TAGS['not-sure']);
  assert.strictEqual(TAGS.financial, careers.ALIGNED_WEALTH_RECRUIT_TAG);
  assert.strictEqual(TAGS.indeed, indeed.INDEED_TAG);
  assert.strictEqual(byId('recruit-coach').trigger.value, TAGS.coach);
  assert.strictEqual(byId('recruit-financial').trigger.value, TAGS.financial);
  assert.strictEqual(byId('recruit-not-sure').trigger.value, TAGS.notSure);
  assert.strictEqual(byId('recruit-indeed').trigger.value, TAGS.indeed);
});
ok('a financial recruit gets one track, whichever financial role they chose', () => {
  // /join tags both financial roles with the Aligned Wealth recruit tag, and
  // no sequence starts on the per-role or the general Recruiting tag.
  const starts = SEQUENCES.map((s) => s.trigger.value);
  assert.ok(!starts.includes(careers.RECRUITING_TAG));
  assert.ok(!starts.includes(careers.CAREER_ROLE_TAGS['life-insurance']));
  assert.ok(!starts.includes(careers.CAREER_ROLE_TAGS.securities));
  assert.strictEqual(new Set(starts.filter((v, i) => SEQUENCES[i].trigger.type === 'tag_added')).size, 7);
});
ok('the one-time Audit note stands down for anyone the Priority Lead sequence enrolled', () => {
  const m = /const PRIORITY_LEAD_SEQUENCE_ID = '([^']+)';/.exec(src);
  assert.ok(m, 'PRIORITY_LEAD_SEQUENCE_ID not found');
  assert.strictEqual(m[1], 'lead-priority');
  const nudge = grab('sendAuditNudge');
  assert.ok(/where\('sequenceId', '==', PRIORITY_LEAD_SEQUENCE_ID\)/.test(nudge));
  assert.ok(/stamp\('in-sequence'\)/.test(nudge));
});

console.log('how they hand off');

ok('a booking sequence with a tag takes only contacts carrying it', () => {
  assert.strictEqual(triggerValueMatches('Alignment Audit', ['Corporate', 'Alignment Audit']), true);
  assert.strictEqual(triggerValueMatches('alignment audit', ['Alignment Audit ']), true);
  assert.strictEqual(triggerValueMatches('Alignment Audit', ['Recruiting', 'Recruit: 1P Coach']), false);
  assert.strictEqual(triggerValueMatches('Alignment Audit', []), false);
});
ok('a booking sequence with no tag still takes everyone who books', () => {
  assert.strictEqual(triggerValueMatches(null, ['Recruiting']), true);
  assert.strictEqual(triggerValueMatches(null, []), true);
});
ok('tag, stage and purchase triggers match exactly, as before', () => {
  assert.strictEqual(triggerValueMatches('Priority Lead', 'Priority Lead'), true);
  assert.strictEqual(triggerValueMatches('Priority Lead', 'priority lead'), false);
  assert.strictEqual(triggerValueMatches('course', 'product'), false);
  assert.strictEqual(triggerValueMatches(null, 'anything'), true);
});
ok('a booking passes the contact\'s tags to the enrollment check', () => {
  const booked = src.slice(src.indexOf('exports.onAppointmentBooked'), src.indexOf('// ── A purchase closes the loop'));
  assert.ok(/autoEnroll\(db, companyId, booker, 'appointment_booked',\s*Array\.isArray\(booker\.tags\) \? booker\.tags : \[\]/.test(booked));
});
ok('skipIfTagged and oncePerContact are read by the enrollment check', () => {
  assert.strictEqual(hasAnyTag({ tags: ['Corporate', 'Alignment Audit'] }, ['alignment audit']), true);
  assert.strictEqual(hasAnyTag({ tags: ['Priority Lead'] }, ['Alignment Audit']), false);
  assert.strictEqual(hasAnyTag({ tags: ['Priority Lead'] }, []), false);
  assert.strictEqual(hasAnyTag({}, ['Alignment Audit']), false);
  assert.ok(/if \(hasAnyTag\(contact, seq\.skipIfTagged\)\) continue;/.test(autoEnrollSrc));
  // Inside the transaction that also writes the enrollment (tests/quiet-leads.test.cjs).
  assert.ok(/if \(seq\.oncePerContact === true && !dupe\.empty\) return false;/.test(autoEnrollSrc));
});
ok('asking for an Audit replaces the Priority Lead emails, and is never invited twice', () => {
  assert.strictEqual(byId('lead-audit-request').stopOthersOnEnroll, true);
  assert.deepStrictEqual(byId('lead-priority').skipIfTagged, [TAGS.audit]);
});
ok('the prep sequence starts on a booking, for Audit leads only, once', () => {
  const s = byId('lead-audit-booked');
  assert.deepStrictEqual(s.trigger, { type: 'appointment_booked', value: TAGS.audit });
  assert.strictEqual(s.oncePerContact, true);
  // Started by a booking, so a booking must not end it.
  assert.strictEqual(s.stopOnBooking, false);
  assert.strictEqual(s.steps[0].channel, 'email');
  assert.strictEqual(s.steps[0].delayHours, 0);
});
ok('every chase ends on a reply, a booking or a purchase', () => {
  SEQUENCES.filter((s) => s.id !== 'lead-audit-booked').forEach((s) => {
    assert.ok(s.stopOnReply && s.stopOnBooking && s.stopOnPurchase, s.id);
  });
});
ok('a role track replaces the general recruiting notes', () => {
  assert.strictEqual(byId('recruit-coach').stopOthersOnEnroll, true);
  assert.strictEqual(byId('recruit-financial').stopOthersOnEnroll, true);
  assert.strictEqual(byId('recruit-not-sure').stopOthersOnEnroll, false);
  assert.strictEqual(byId('recruit-indeed').stopOthersOnEnroll, false);
});

console.log('seeding');

ok('created paused, with the owner as creator so tasks reach them', async () => {
  const db = fakeDb();
  const report = await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  assert.strictEqual(report.length, 8);
  SEQUENCES.forEach((s) => {
    const d = db.docs.get(s.id);
    assert.strictEqual(d.active, false, s.id + ' must be created paused');
    assert.strictEqual(d.createdBy, 'owner-1');
    assert.deepStrictEqual(d.trigger, s.trigger);
    assert.strictEqual(d.steps.length, s.steps.length);
    assert.deepStrictEqual(d.steps.map((x) => x.order), s.steps.map((_, i) => i));
    assert.strictEqual(d.stopOnBooking, s.stopOnBooking);
    assert.strictEqual(d.oncePerContact, s.oncePerContact);
  });
  assert.ok(report.every((r) => r.action === 'created' && r.active === false));
});
ok('a re-run never flips the switch, either way', async () => {
  const db = fakeDb();
  await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  db.docs.get('lead-audit-request').active = true;
  const report = await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  assert.strictEqual(db.docs.get('lead-audit-request').active, true);
  assert.strictEqual(db.docs.get('lead-priority').active, false);
  assert.strictEqual(report.find((r) => r.id === 'lead-audit-request').active, true);
  assert.ok(report.every((r) => r.action === 'updated'));
});
ok('a re-run keeps copy the owner edited, and the stop boxes they changed', async () => {
  const db = fakeDb();
  await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  const live = db.docs.get('recruit-coach');
  live.steps = live.steps.map((s, i) => (i === 0 ? Object.assign({}, s, { subject: 'My own subject' }) : s));
  live.name = 'Coach recruits (mine)';
  live.stopOnReply = false;
  const report = await seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  const after = db.docs.get('recruit-coach');
  assert.strictEqual(after.steps[0].subject, 'My own subject');
  assert.strictEqual(after.name, 'Coach recruits (mine)');
  assert.strictEqual(after.stopOnReply, false);
  assert.strictEqual(report.find((r) => r.id === 'recruit-coach').action, 'kept your edits');
  assert.strictEqual(report.find((r) => r.id === 'recruit-indeed').action, 'updated');
});
ok('a re-run never switches a trigger the owner changed back on', async () => {
  const db = fakeDb();
  const run = () => seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  await run();
  // Switched on, renamed, and set to start by hand so it stops enrolling on the tag.
  const live = db.docs.get('lead-team-focus-tax');
  live.active = true;
  live.name = 'Focus Tax follow-up (mine)';
  live.trigger = { type: 'manual', value: '' };
  await run();
  const after = db.docs.get('lead-team-focus-tax');
  assert.deepStrictEqual(after.trigger, { type: 'manual', value: '' }, 'the tag trigger came back');
  assert.strictEqual(after.name, 'Focus Tax follow-up (mine)');
  assert.strictEqual(after.active, true);
  // The copy was not touched, so it still follows the script.
  assert.strictEqual(after.seedFingerprint, copyFingerprint(after.steps));
  // An untouched sequence still takes the script's trigger and name.
  const plain = db.docs.get('lead-priority');
  assert.deepStrictEqual(plain.trigger, byId('lead-priority').trigger);
  assert.deepStrictEqual(plain.seedTrigger, byId('lead-priority').trigger);
  assert.strictEqual(plain.seedName, byId('lead-priority').name);
});
ok('a sequence seeded before the trigger was recorded keeps a trigger that no longer matches', async () => {
  const db = fakeDb();
  const run = () => seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  await run();
  // As the first deploy left them: no seedTrigger, no seedName.
  for (const d of db.docs.values()) { delete d.seedTrigger; delete d.seedName; }
  db.docs.get('recruit-indeed').trigger = { type: 'manual', value: '' };
  db.docs.get('recruit-indeed').name = 'Indeed (mine)';
  await run();
  assert.deepStrictEqual(db.docs.get('recruit-indeed').trigger, { type: 'manual', value: '' });
  assert.strictEqual(db.docs.get('recruit-indeed').name, 'Indeed (mine)');
  assert.strictEqual(db.docs.get('recruit-indeed').seedTrigger, undefined, 'a changed trigger must not be recorded as the script\'s');
  // One that still matched is adopted, so a later change by the owner is seen.
  assert.deepStrictEqual(db.docs.get('recruit-coach').seedTrigger, byId('recruit-coach').trigger);
  assert.ok(seed.sameTrigger({ value: 'x', type: 'tag_added' }, { type: 'tag_added', value: 'x' }), 'key order is not a change');
  assert.ok(!seed.ownerRetriggered({}, byId('recruit-coach')) && !seed.ownerRenamed({}, byId('recruit-coach')), 'a new sequence is nobody\'s edit');
});
ok('pointing a step at a saved template is an edit, and the re-run keeps it', async () => {
  const db = fakeDb();
  const run = () => seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: NOW });
  await run();
  const live = db.docs.get('lead-priority');
  const before = live.seedFingerprint;
  assert.strictEqual(copyFingerprint(live.steps), before, 'a step with no template changed its fingerprint');
  live.steps = live.steps.map((s, i) => (i === 1 ? Object.assign({}, s, { templateId: 'tpl-1' }) : s));
  assert.strictEqual(ownerEdited(live), true);
  const report = await run();
  assert.strictEqual(db.docs.get('lead-priority').steps[1].templateId, 'tpl-1', 'the template was wiped');
  assert.strictEqual(report.find((r) => r.id === 'lead-priority').action, 'kept your edits');
});
ok('opening and saving in the editor without changing the copy is not an edit', () => {
  const steps = storedSteps(byId('lead-priority').steps);
  const live = { steps, seedFingerprint: copyFingerprint(steps) };
  // What cleanSteps in public/js/crm.js writes back: same fields, trimmed.
  live.steps = steps.map((s) => ({ order: s.order, channel: s.channel, delayHours: s.delayHours, templateId: null, subject: s.subject, body: s.body }));
  assert.strictEqual(ownerEdited(live), false);
  live.steps[1].delayHours = 48;
  assert.strictEqual(ownerEdited(live), true);
});

console.log('timing');

ok('a new lead or recruit hears back the moment they arrive', () => {
  ['lead-audit-request', 'lead-audit-booked', 'recruit-coach', 'recruit-financial', 'recruit-not-sure', 'recruit-indeed'].forEach((id) => {
    assert.strictEqual(byId(id).steps[0].channel, 'email', id);
    assert.strictEqual(byId(id).steps[0].delayHours, 0, id);
  });
});
ok('a Priority Lead gets a day before the first email, and a task for the owner at once', () => {
  const s = byId('lead-priority');
  assert.deepStrictEqual([s.steps[0].channel, s.steps[0].delayHours], ['task', 0]);
  assert.deepStrictEqual([s.steps[1].channel, s.steps[1].delayHours], ['email', 24]);
});
ok('chases run day 0, 1, 3 and 7, with the call task on day 1', () => {
  ['lead-audit-request', 'recruit-coach', 'recruit-financial', 'recruit-indeed'].forEach((id) => {
    const s = byId(id);
    assert.deepStrictEqual(schedule(s.steps), [0, 24, 72, 168], id);
    assert.deepStrictEqual(s.steps.map((x) => x.channel), ['email', 'task', 'email', 'email'], id);
  });
  assert.deepStrictEqual(schedule(byId('lead-priority').steps), [0, 24, 96, 216]);
  assert.deepStrictEqual(schedule(byId('recruit-not-sure').steps), [0, 24, 96]);
});
ok('no texts: every sending step is an email', () => {
  allSteps.forEach(({ seq, step }) => assert.ok(['email', 'task'].includes(step.channel), seq.id));
});

console.log('copy');

ok('every email has a short subject and opens with the first name', () => {
  allEmails.forEach(({ seq, step }) => {
    assert.ok(step.subject && step.subject.length <= 60, `${seq.id}: subject "${step.subject}"`);
    assert.ok(step.body.startsWith('{{firstName}},\n\n'), `${seq.id}: "${step.subject}" opening`);
    assert.ok(/\n\nAnthony( Brown Sr\.)?(\n|$)/.test(step.body), `${seq.id}: "${step.subject}" is unsigned`);
  });
});
ok('a task is one line that fits a task title', () => {
  SEQUENCES.forEach((s) => tasks(s).forEach((t) => {
    assert.ok(!t.subject && t.body && !t.body.includes('\n'), s.id);
    // {{firstName}} becomes a name; leave room for a long one.
    assert.ok(t.body.length <= 150, `${s.id}: task is ${t.body.length} characters`);
  }));
  SEQUENCES.forEach((s) => assert.strictEqual(tasks(s).length, 1, s.id + ' has one task for the owner'));
});
ok('the only merge field is the first name', () => {
  // An empty merge field prints as its own braces. Every lead form requires
  // a name; a company or a phone can be missing.
  allSteps.forEach(({ seq, step }) => {
    const tokens = (`${step.subject || ''} ${step.body}`.match(/\{\{[^}]+\}\}/g) || []);
    tokens.forEach((t) => assert.strictEqual(t, '{{firstName}}', `${seq.id}: ${t}`));
  });
});
ok('links go only to the five pages these sequences use, and those pages exist', () => {
  const allowed = [AUDIT_BOOK_URL, AUDIT_FORM_URL, CALL_URL, CLC_URL, JOIN_URL];
  allEmails.forEach(({ seq, step }) => {
    (step.body.match(/https?:\/\/\S+/g) || []).forEach((u) => assert.ok(allowed.includes(u), `${seq.id}: ${u}`));
    // The prep email is the one with nothing left to click: they have booked.
    if (seq.id !== 'lead-audit-booked') assert.ok(/https:\/\/the1pnation\.com\//.test(step.body), `${seq.id}: "${step.subject}" has no next step`);
  });
  ['book-a-call.html', 'corporate.html', 'clc.html', 'join.html'].forEach((f) => assert.ok(fs.existsSync(path.join(root, 'public', f)), f));
  assert.ok(/<section id="audit"/.test(read('public/corporate.html')));
});
ok('the audit link opens the audit calendar', () => {
  const js = read('public/js/book-a-call.js');
  assert.ok(/get\('for'\) === 'audit'/.test(js));
  assert.ok(/keys: forAudit \? \['auditSchedulerUrl', 'schedulerUrl'\] : \['schedulerUrl'\]/.test(js));
  assert.ok(/id="book-lead"/.test(read('public/book-a-call.html')));
  assert.strictEqual(AUDIT_BOOK_URL, 'https://the1pnation.com/book-a-call?for=audit');
});
ok('client leads are sent to the right door', () => {
  emails(byId('lead-audit-request')).forEach((e) => assert.ok(e.body.includes(AUDIT_BOOK_URL)));
  // A Priority Lead has not filled in the form yet, and the form is what
  // tags them for the prep sequence.
  emails(byId('lead-priority')).forEach((e) => { assert.ok(e.body.includes(AUDIT_FORM_URL)); assert.ok(!e.body.includes(AUDIT_BOOK_URL)); });
});
ok('the Audit is described the way /corporate describes it', () => {
  const page = read('public/corporate.html');
  assert.ok(/Forty-five minutes on Zoom/.test(page) && /within 48 hours/.test(page) && /Not a sales call/.test(page));
  const first = emails(byId('lead-audit-request'))[0].body;
  assert.ok(/45-minute/.test(first) && /48 hours/.test(first) && /one-page Alignment Scorecard/.test(first));
  const second = emails(byId('lead-audit-request'))[1].body;
  assert.ok(/Twenty minutes of teaching/.test(second) && /Fifteen minutes of live diagnostic/.test(second) && /Ten minutes on what surfaced/.test(second));
  const part = (mins, title) => new RegExp(`>${mins}<[\\s\\S]{0,160}MIN[\\s\\S]{0,200}<div class="step-t">${title}</div>`).test(page);
  assert.ok(part(20, 'Teaching') && part(15, 'Live diagnostic') && part(10, 'What surfaced'), 'the page no longer splits the Audit 20 / 15 / 10');
});
ok('emails that may reach someone who already booked say so', () => {
  // A booking made on Zoom reaches the CRM through the calendar sync. If
  // that is late, these two can still arrive, so they cover it themselves.
  const [a, b] = emails(byId('lead-audit-request'));
  assert.ok(/you are set/.test(a.body) && /you are set/.test(b.body));
});
ok('no dashes, no pressure, no hype', () => {
  const banned = [
    /[—–]/, /act now/i, /limited time/i, /last chance/i, /don'?t miss/i, /hurry/i, /only \d+ (spots|seats)/i,
    /spots? (are )?(left|filling)/i, /\bASAP\b/i, /game.?chang/i, /crush(ing)? it/i, /hustle/i, /10x/i, /skyrocket/i,
    /guaranteed (results|returns)/i, /!!/, /\bFREE\b/
  ];
  allSteps.forEach(({ seq, step }) => {
    const text = `${step.subject || ''}\n${step.body}`;
    banned.forEach((re) => assert.ok(!re.test(text), `${seq.id}: ${re} in "${step.subject || step.body.slice(0, 40)}"`));
    assert.ok(!/!/.test(text), `${seq.id}: exclamation mark`);
  });
  SEQUENCES.forEach((s) => assert.ok(!/[—–]/.test(s.name + s.purpose), s.id));
});
ok('nothing claims a person wrote an automated email by hand', () => {
  allEmails.forEach(({ seq, step }) => {
    assert.ok(!/not (from )?a(n automated)? system|not automated|typed this|wrote this myself/i.test(step.body), seq.id);
  });
});
ok('Homestead is never mentioned', () => {
  allSteps.forEach(({ seq, step }) => assert.ok(!/homestead/i.test(`${step.subject || ''} ${step.body}`), seq.id));
});

console.log('recruiting rules');

const financialCopy = allEmails.filter(({ step }) => /Aligned Wealth|financial team/i.test(step.body));
ok('every email that mentions the financial team carries the disclosure', () => {
  assert.ok(financialCopy.length >= 5);
  financialCopy.forEach(({ seq, step }) => assert.ok(step.body.endsWith(RECRUIT_DISCLOSURE), `${seq.id}: "${step.subject}"`));
  emails(byId('recruit-financial')).forEach((e) => assert.ok(e.body.endsWith(RECRUIT_DISCLOSURE)));
});
ok('the disclosure says what the /join page says', () => {
  assert.ok(/separate company/i.test(RECRUIT_DISCLOSURE));
  assert.ok(/independent contractors/i.test(RECRUIT_DISCLOSURE));
  assert.ok(/no salary and no guaranteed income/i.test(RECRUIT_DISCLOSURE));
  assert.ok(/not an offer of employment/i.test(RECRUIT_DISCLOSURE));
  assert.ok(/offers or recommends any insurance or securities product/i.test(RECRUIT_DISCLOSURE));
});
ok('no pay, product or firm claims in any recruiting email', () => {
  SEQUENCES.filter((s) => s.side === 'licensed').forEach((s) => s.steps.forEach((step) => {
    const text = `${step.subject || ''}\n${step.body}`.replace(RECRUIT_DISCLOSURE, '');
    assert.ok(!/\$|commission|salary|income|earn(ings)? (up to|\d)|guarantee|unlimited|six.figure|residual|passive/i.test(text), `${s.id}: pay language in "${step.subject || 'task'}"`);
    assert.ok(!/primerica|pfs investments/i.test(text), `${s.id}: names the affiliated firm`);
    assert.ok(!/financial advis|wealth manag|financial planner|health insurance/i.test(text), `${s.id}: a title or product we do not use`);
    assert.ok(!/term life|whole life|annuit|mutual fund|IRA\b|401/i.test(text), `${s.id}: names a product`);
  }));
});
ok('the financial path in the email is the path on /join, in order', () => {
  const page = read('public/js/careers-data.js');
  const body = emails(byId('recruit-financial'))[1].body;
  ['background check', 'pre-licensing course', 'life insurance licensing exam', 'licensed field trainer'].forEach((p) => {
    assert.ok(page.includes(p), 'page lost: ' + p);
    assert.ok(body.includes(p), 'email lost: ' + p);
  });
  assert.ok(body.indexOf('background check') < body.indexOf('life insurance licensing exam'));
  assert.ok(body.indexOf('life insurance licensing exam') < body.indexOf('licensed field trainer'));
  assert.ok(/Any onboarding fee is explained in writing before you commit/.test(body));
});
ok('the Indeed emails name no role and no company', () => {
  // The script cannot see which posting the applicant answered.
  emails(byId('recruit-indeed')).forEach((e) => {
    assert.ok(!/Aligned Wealth|One Percent|coach|licens|insurance|securities|financial/i.test(`${e.subject} ${e.body}`), e.subject);
  });
  assert.ok(/your own email address/.test(emails(byId('recruit-indeed'))[0].body), 'asks them to leave the Indeed relay');
});
ok('the coach emails point to the certification', () => {
  const [first, , last] = emails(byId('recruit-coach'));
  assert.ok(first.body.includes(CLC_URL) && first.body.includes(CALL_URL));
  assert.ok(last.body.includes(CLC_URL));
  assert.ok(/16-week certification/.test(first.body) && /16-week certification/.test(read('public/js/careers-data.js')));
});

console.log('the pieces around them');

ok('the copy page is the script\'s copy, word for word', () => {
  assert.strictEqual(read('docs/crm-lead-sequence-copy.md'), renderCopy(),
    'run: node scripts/seed-lead-sequences.js --print > docs/crm-lead-sequence-copy.md');
});
ok('the workflow runs the seed on a merge that touches it, and by hand', () => {
  const wf = read('.github/workflows/seed-lead-sequences.yml');
  assert.ok(/run: node seed-lead-sequences\.js/.test(wf));
  assert.ok(/- 'scripts\/seed-lead-sequences\.js'/.test(wf));
  assert.ok(/workflow_dispatch:/.test(wf));
  assert.ok(/branches:\s*\n\s*- main/.test(wf));
});
ok('the editor can show and keep a booking sequence\'s tag', () => {
  const page = read('public/js/sequences-page.js');
  assert.ok(/if \(t === 'appointment_booked'\) return `<input class="c-input" id="seq-trigger-value"/.test(page));
  assert.ok(!/\['manual', 'appointment_booked'\]\.includes\(d\.trigger\.type\)/.test(page), 'the tag field is still hidden for a booking sequence');
  assert.ok(/Books an appointment, tagged #\$\{v\}/.test(page));
});
ok('the scripts list and the guide name the script', () => {
  assert.ok(/`seed-lead-sequences\.js`/.test(read('scripts/README.md')));
  const guide = read('docs/crm-lead-sequences.md');
  SEQUENCES.forEach((s) => assert.ok(guide.includes(s.name), 'guide is missing ' + s.name));
  assert.ok(!/[—–]/.test(guide));
});

Promise.all(pending).then(() => {
  console.log(`\n${passed} passed`);
});
