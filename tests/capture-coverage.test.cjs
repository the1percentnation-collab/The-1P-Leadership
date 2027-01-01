// Capture coverage: every way a person can hand over a name or an email ends
// in a CRM contact that says where they came from.
//
// The promise this protects: a new public form cannot quietly drop the lead's
// source. Any callable that writes a contact for the public must clean and
// keep how the visitor arrived, and any page that calls one must send it.
// A class sign-up, which another codebase stores, becomes a contact with its
// class, its stage and its source (functions/capture-core.js).
//
// Run: node tests/capture-coverage.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const c = require(path.join(ROOT, 'functions', 'capture-core.js'));
const { cleanAttribution, channelOf } = require(path.join(ROOT, 'functions', 'attribution.js'));

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const src = read('functions/index.js');

/** The source of one exported function: from its export to its closing line. */
function body(name) {
  const start = src.indexOf(`exports.${name} = `);
  assert(start >= 0, `exports.${name} is gone`);
  const end = src.indexOf('\n});', start);
  assert(end > start, `exports.${name} has no closing line`);
  return src.slice(start, end);
}

console.log('a class sign-up becomes a contact');

ok('only the class backend\'s second write is acted on', () => {
  assert.strictEqual(c.classSignupReady({ email: 'a@b.co', stage: 'interest', ghlSynced: false }), false);
  assert.strictEqual(c.classSignupReady({ email: 'a@b.co', portalCreated: false, portalUid: null }), true);
  assert.strictEqual(c.classSignupReady({ email: 'a@b.co', portalCreated: true, portalUid: 'u1' }), true);
  assert.strictEqual(c.classSignupReady(null), false);
});
ok('the stage reads as interest, waitlist or student', () => {
  assert.strictEqual(c.classStageKind('interest'), 'interest');
  assert.strictEqual(c.classStageKind('waitlist'), 'waitlist');
  assert.strictEqual(c.classStageKind('paid'), 'student');
  assert.strictEqual(c.classStageKind('Enrolled'), 'student');
  assert.strictEqual(c.classStageKind(''), 'interest');
  assert.strictEqual(c.classStageKind(undefined), 'interest');
});
ok('the tags name the class and the stage, inside the CRM\'s 40 characters', () => {
  assert.deepStrictEqual(c.classSignupTags('The Social Media Matrix', 'social-media-matrix', 'interest'),
    ['Class: The Social Media Matrix', 'Class Interest']);
  assert.deepStrictEqual(c.classSignupTags('', 'social-media-matrix', 'paid'), ['Class: social-media-matrix', 'Class Student']);
  const long = c.classSignupTags('A Very Long Class Name That Runs Well Past The Limit', 'x', 'waitlist');
  assert(long[0].length <= 40 && long[0].startsWith('Class: A Very Long'), long[0]);
  assert.strictEqual(long[1], 'Class Waitlist');
});
ok('the name is the two fields the form asks for', () => {
  assert.strictEqual(c.classSignupName({ firstName: ' Dana ', lastName: 'Reyes' }), 'Dana Reyes');
  assert.strictEqual(c.classSignupName({ firstName: 'Dana' }), 'Dana');
  assert.strictEqual(c.classSignupName({}), '');
});
ok('what the class form remembered reads as the same channels as every other form', () => {
  const ad = cleanAttribution(c.classAttribution({
    utm: { utm_source: 'Facebook', utm_medium: 'paid', utm_campaign: 'matrix-jan' },
    referrer: 'https://l.facebook.com/', landingPath: '/matrix?utm_source=facebook'
  }));
  assert.strictEqual(channelOf(ad), 'Paid social');
  assert.strictEqual(ad.campaign, 'matrix-jan');
  assert.strictEqual(ad.landing, '/matrix');
  const search = cleanAttribution(c.classAttribution({ utm: {}, referrer: 'https://www.google.com/', landingPath: '/matrix' }));
  assert.strictEqual(channelOf(search), 'Organic search');
  assert.strictEqual(channelOf(cleanAttribution(c.classAttribution({}))), 'Direct');
  assert.strictEqual(channelOf(cleanAttribution(c.classAttribution({ utm: 'nonsense', referrer: 7 }))), 'Direct');
});
ok('each event is noted once: the ids are fixed', () => {
  const a = c.classActivities('social-media-matrix', 'The Social Media Matrix', 'interest');
  assert.deepStrictEqual(a.map((x) => x.id), ['class-social-media-matrix-signup']);
  assert.strictEqual(a[0].description, 'Signed up for The Social Media Matrix');
  const w = c.classActivities('social-media-matrix', 'The Social Media Matrix', 'waitlist');
  assert.deepStrictEqual(w.map((x) => x.id), ['class-social-media-matrix-waitlist']);
  const s = c.classActivities('Social Media/Matrix', '', 'paid');
  assert.deepStrictEqual(s.map((x) => x.id), ['class-social-media-matrix-signup', 'class-social-media-matrix-enrolled']);
  assert.strictEqual(s[1].description, 'Enrolled in Social Media/Matrix');
});

console.log('the class mirror in the backend');

ok('it waits for the second write and ignores rewrites that change nothing', () => {
  const t = body('onClassSignupWritten');
  assert(/onDocumentWritten\('classes\/\{slug\}\/signups\/\{signupId\}'/.test(t), 'wrong path');
  assert(/if \(!captureRules\.classSignupReady\(after\)\) return;/.test(t), 'acts on the first write');
  assert(/before\.stage === after\.stage/.test(t) && /if \(same\) return;/.test(t), 'reruns on every email log write');
});
ok('it reads the sign-up and never writes to it', () => {
  const t = src.slice(src.indexOf('async function mirrorClassSignup'), src.indexOf('exports.onClassSignupWritten'));
  assert(!/collection\('signups'\)[^;]*\.(set|update|delete)\(/.test(t), 'writes to the class record');
  assert(!/sendEmail\(|sendTelnyxSms\(|notifyOwnerOfLead\(/.test(t), 'the mirror sends something');
  assert(/publicForm: true/.test(t), 'a public form could replace a name or phone');
  assert(/if \(email === OWNER_EMAIL\)/.test(t), 'the owner becomes a contact');
  assert(/emailOptOut: true/.test(t) && /d\.unsubscribed === true/.test(t), 'an unsubscribe is lost on the way in');
  assert(/recordFirstTouch\(ref, attribution\)/.test(t), 'the source is dropped');
  assert(/\.doc\(a\.id\)\.create\(/.test(t), 'the timeline entry repeats');
});
ok('bringing in the earlier sign-ups needs an admin of the academy CRM', () => {
  const t = body('syncClassSignupsToCrm');
  assert(/assertCompanyAdmin\(db, String\(companyId\), request\)/.test(t), 'anyone can run it');
  assert(/academy !== String\(companyId\)/.test(t), 'another company can pull the class list');
  assert(/dryRun: dryRun === true/.test(t), 'a count writes');
});
ok('bringing in the earlier sign-ups starts no sequence, and the live mirror still does', () => {
  const t = body('syncClassSignupsToCrm');
  assert(/mirrorClassSignup\(db, cls\.id, s\.data\(\), \{ dryRun: dryRun === true, quiet: true \}\)/.test(t), 'the backfill is not quiet');
  const mirror = src.slice(src.indexOf('async function mirrorClassSignup'), src.indexOf('exports.onClassSignupWritten'));
  assert(/quiet = false/.test(mirror), 'quiet is the default');
  assert(/if \(quiet\) await ref\.set\(\{ _automationSuppressed: FV\.delete\(\) \}/.test(mirror), 'the flag is never cleared');
  const live = src.slice(src.indexOf('exports.onClassSignupWritten'), src.indexOf('exports.syncClassSignupsToCrm'));
  assert(!/quiet/.test(live), 'a live sign-up was silenced too');
  const upsert = src.slice(src.indexOf('async function upsertCrmContact'), src.indexOf('async function syncMemberToCrm'));
  assert(/if \(quiet\) patch\._automationSuppressed = true;/.test(upsert) && /\.\.\.\(quiet \? \{ _automationSuppressed: true \} : \{\}\)/.test(upsert), 'a new or known contact is written without the flag');
});

console.log('every public capture point keeps the source');

// A callable that writes a CRM contact. Each must clean and keep how the
// visitor arrived, or say here why it has none to keep.
const NO_ARRIVAL = {
  importContacts: 'an admin uploading a spreadsheet',
  registerCourseInterest: 'signed-in members only; their first touch is kept at signup',
  syncMembersToCrm: 'an admin tool that re-links members',
  grantCourseAccess: 'an admin granting access',
  setBetaTesterStatus: 'an admin action',
  createMembershipCheckout: 'a purchase; the buyer never types into a lead form',
  syncClassSignupsToCrm: 'reads the source the class form stored (mirrorClassSignup)'
};
ok('a callable that writes a contact cleans and keeps the arrival', () => {
  const names = [...src.matchAll(/^exports\.(\w+) = onCall/gm)].map((m) => m[1]);
  assert(names.length > 100, 'the export list did not parse');
  const writers = names.filter((n) => /upsertCrmContact\(|upsertEventContact\(/.test(body(n)));
  for (const must of ['submitLeadForm', 'registerServiceInterest', 'registerForEvent', 'registerProductInterest', 'joinEarlyAccess', 'claimArcCopy', 'submitOnboarding']) {
    assert(writers.includes(must), `${must} no longer writes a contact`);
  }
  const leaks = writers.filter((n) => !NO_ARRIVAL[n] && !/cleanAttribution\(/.test(body(n)));
  assert.deepStrictEqual(leaks, [], 'these write a contact and drop where the lead came from');
  const unkept = writers.filter((n) => !NO_ARRIVAL[n] && !/recordFirstTouch\(/.test(body(n)));
  assert.deepStrictEqual(unkept, [], 'these clean the arrival and never store it');
});
ok('an advance copy keeps the visit that filled in the form, not the tap in the inbox', () => {
  assert(/attribution: pending \? \(pending\.attribution \|\| null\) : cleanAttribution\(data\.attribution\)/.test(body('requestArcLink')));
  assert(/cleanAttribution\(pending && pending\.attribution\) \|\| cleanAttribution\(data\.attribution\)/.test(body('claimArcCopy')));
});
ok('a writer that races a brand new account waits for the account\'s contact', () => {
  assert(/memberContact\(db, companyId, uid, email, \{ tries: 5, gapMs: 1000 \}\)/.test(body('claimArcCopy')), 'an advance copy claim can make a second contact');
  assert(/contactId: member\.contactId/.test(body('claimArcCopy')));
  const mirror = src.slice(src.indexOf('async function mirrorClassSignup'), src.indexOf('exports.onClassSignupWritten'));
  assert(/memberContact\(db, companyId, uid, email, waitForMember \? \{ tries: 6, gapMs: 1500 \} : \{ tries: 1 \}\)/.test(mirror), 'a class sign-up can make a second contact');
});
ok('an insurance inquiry tells the owner where it came from and rings the bell', () => {
  const t = body('registerServiceInterest');
  assert(/'Came from': describeAttribution\(attribution\)/.test(t), 'the alert does not say where they came from');
  assert(/if \(service\.hot\)/.test(t) && /alertOwnerOfHotLead\(db, companyId/.test(t), 'no hot lead alert');
  assert(/linkCompanyId: companyId/.test(t), 'the alert link loses the company the lead was routed to');
  assert(/'insurance': \{[^}]*hot: 'Insurance inquiry'/.test(src), 'insurance is not marked hot');
  assert(!/'bookkeeping': \{[^}]*hot:/.test(src), 'a partner firm\'s lead alerts the academy owner');
  assert(!/'investments-waitlist': \{[^}]*hot:/.test(src), 'a waitlist signup is not a request for a call');
});
ok('the public forms may only fill blanks on a contact that already exists', () => {
  for (const n of ['registerServiceInterest', 'registerProductInterest', 'joinEarlyAccess', 'submitLeadForm']) {
    assert(/publicForm: true/.test(body(n)), `${n} can replace a name or phone`);
  }
});

console.log('every page sends it');

const CALLERS = {
  registerServiceInterest: ['public/js/financial-services.js'],
  registerForEvent: ['public/js/events-page.js', 'public/js/webinar-register.js', 'public/js/agent-training-signup.js'],
  registerProductInterest: ['public/js/products.js'],
  joinEarlyAccess: ['public/js/products.js'],
  requestArcLink: ['public/js/arc-page.js'],
  claimArcCopy: ['public/js/arc-page.js'],
  submitOnboarding: ['public/onboarding.html']
};
ok('each page that calls a capture point sends how the visitor arrived', () => {
  for (const [fn, files] of Object.entries(CALLERS)) {
    for (const f of files) {
      const t = read(f);
      const at = t.indexOf(`'${fn}')`);
      assert(at >= 0, `${f} no longer calls ${fn}`);
      const call = t.slice(at, at + 160);
      assert(/withArrival\(/.test(call), `${f} calls ${fn} without the arrival`);
      assert(/import \{[^}]*withArrival[^}]*\} from '\.\/(js\/)?lead-submit\.js'/.test(t), `${f} does not import withArrival`);
    }
  }
});
ok('no other page calls one of them directly', () => {
  const dir = path.join(ROOT, 'public', 'js');
  const known = new Set(Object.values(CALLERS).flat());
  const stray = [];
  // lead-submit.js is the helper itself; its header shows the calls as examples.
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'lead-submit.js')) {
    const rel = `public/js/${f}`;
    const t = read(rel);
    for (const fn of Object.keys(CALLERS)) {
      if (t.includes(`httpsCallable(functions, '${fn}')`) && !known.has(rel)) stray.push(`${rel}: ${fn}`);
    }
    if (t.includes("httpsCallable(functions, 'submitLeadForm')")) stray.push(`${rel}: submitLeadForm`);
  }
  assert.deepStrictEqual(stray, []);
});
ok('withArrival adds the arrival and nothing else', () => {
  const t = read('public/js/lead-submit.js');
  assert(/export function withArrival\(payload = \{\}\) \{\n  return \{ \.\.\.payload, attribution: leadAttribution\(\) \};\n\}/.test(t));
  assert(/export function leadSent\(kind\) \{\n  trackLead\(kind\);\n\}/.test(t));
});
ok('the class pages, the toolkit and the audiobook page remember the arrival too', () => {
  const pages = ['class', 'matrix', 'toolkit', 'listen'];
  const missing = pages.filter((p) => !read(`public/${p}.html`).includes('<script type="module" src="/js/attribution.js"></script>'));
  assert.deepStrictEqual(missing, []);
});
ok('a public page without the arrival script is one a visitor cannot land on from an ad', () => {
  // Signed-in tools, admin screens and one-off links (unsubscribe, invoices,
  // agreements). A new public page must load the script or be listed here.
  const PRIVATE = new Set(['404', 'admin', 'agreements', 'beta-admin', 'bug-reports', 'calendar', 'campaigns', 'certificate',
    'certification-admin', 'chatbot-kb', 'class-admin', 'commit', 'community', 'contact', 'conversations', 'course',
    'crm-ai-log', 'crm-dashboard', 'crm-import', 'crm-settings', 'crm', 'dashboard', 'dialer', 'digest-unsubscribe',
    'enrolled', 'invite', 'invoice', 'library', 'manage-affiliates', 'manage-announcements', 'manage-courses',
    'manage-library', 'manage-products', 'manage-store', 'members', 'onboarding', 'opportunities', 'owner', 'plan',
    'profile', 'recruiting', 'review', 'scorecards', 'sequences', 'sign', 'tasks', 'unsubscribe']);
  const without = fs.readdirSync(path.join(ROOT, 'public')).filter((f) => f.endsWith('.html'))
    .map((f) => f.replace(/\.html$/, ''))
    .filter((p) => !read(`public/${p}.html`).includes('/js/attribution.js'));
  const unexpected = without.filter((p) => !PRIVATE.has(p));
  assert.deepStrictEqual(unexpected, [], 'public pages that forget how the visitor arrived');
});

console.log('the settings page');

ok('the class sign-ups card counts before it brings anyone in, and says nobody is contacted', () => {
  const s = read('public/js/crm-settings.js');
  assert(/id="class-sync-count"/.test(s) && /id="class-sync-run"/.test(s));
  assert(/runClassSync\(true\)/.test(s) && /runClassSync\(false\)/.test(s));
  assert(/if \(!dryRun && !confirm\(/.test(s), 'the run does not ask first');
  assert(/Nobody is emailed or texted/.test(s));
  assert(/an insurance inquiry/.test(s), 'the alerts card does not list the insurance inquiry');
  assert(/syncClassSignupsToCrm/.test(read('public/js/crm.js')));
});

console.log('a sign-up reaches the admins');

ok('a member, a class sign-up and a first purchase each have a bell row', () => {
  const a = c.signupAlert('member', { name: 'Dana Reyes', detail: '', contactId: 'c1' });
  assert.deepStrictEqual(a, { id: 'signup_c1_member', type: 'new_signup', title: 'New member: Dana Reyes', preview: '', pushTitle: 'New member', pushBody: 'Dana Reyes' });
  const b = c.signupAlert('customer', { name: 'Dana Reyes', detail: 'I Can\'t: The Course ($197.00)', contactId: 'c1' });
  assert.strictEqual(b.title, 'New customer: Dana Reyes');
  assert.strictEqual(b.pushBody, 'Dana Reyes · I Can\'t: The Course ($197.00)');
  assert.strictEqual(c.signupAlert('student', { name: '', detail: 'The Social Media Matrix', contactId: 'c2' }).title, 'Class student: Someone');
  assert.notStrictEqual(a.id, b.id, 'two kinds of news about one person share a row');
});
ok('an unknown kind or a missing contact says nothing', () => {
  assert.strictEqual(c.signupAlert('toString', { name: 'A', contactId: 'c1' }), null);
  assert.strictEqual(c.signupAlert('lead', { name: 'A', contactId: 'c1' }), null);
  assert.strictEqual(c.signupAlert('member', { name: 'A' }), null);
  assert.strictEqual(c.signupAlert('member'), null);
});
ok('a class sign-up is news once per stage, and never for an email log or an unsubscribe', () => {
  const first = { email: 'a@b.co', stage: 'interest' };
  const ready = { ...first, portalCreated: true, portalUid: 'u1' };
  assert.strictEqual(c.classSignupAlertKind(null, first), null, 'the first write rang the bell');
  assert.strictEqual(c.classSignupAlertKind(first, ready), 'interest');
  assert.strictEqual(c.classSignupAlertKind(ready, { ...ready, emailLog: [1] }), null);
  assert.strictEqual(c.classSignupAlertKind(ready, { ...ready, unsubscribed: true }), null);
  assert.strictEqual(c.classSignupAlertKind(ready, { ...ready, stage: 'paid' }), 'student');
  assert.strictEqual(c.classSignupAlertKind({ ...ready, stage: 'paid' }, { ...ready, stage: 'enrolled' }), null);
  assert.strictEqual(c.classSignupAlertKind(null, { ...ready, stage: 'waitlist' }), 'waitlist');
});
ok('the alert is a bell and a push, never an email or a text', () => {
  const start = src.indexOf('async function alertAdminsOfSignup(');
  const fn = src.slice(start, src.indexOf('\n}\n', start));
  assert(start >= 0 && /notifyUser\(/.test(fn) && /pushToUser\(/.test(fn));
  assert(!/sendEmail\(|sendTelnyxSms\(/.test(fn), 'a sign-up alert sends mail or a text');
  assert(/SIGNUP_PUSHES_PER_HOUR/.test(fn), 'pushes are not capped');
  assert(/if \(!fresh\) continue;/.test(fn), 'a repeated trigger pushes again');
});
ok('the three places a sign-up happens call it, and the backfill does not', () => {
  assert(/user\.source !== 'class-signup'\) \{\s+await alertAdminsOfSignup\(db, crm\.companyId, 'member'/.test(body('onUserCreated')));
  assert(/classSignupAlertKind\(before, after\)/.test(body('onClassSignupWritten')) && /alertAdminsOfSignup\(/.test(body('onClassSignupWritten')));
  assert(!/alertAdminsOfSignup/.test(body('syncClassSignupsToCrm')), 'bringing in old sign-ups rings the bell');
  const start = src.indexOf('async function recordCrmPurchase(');
  const fn = src.slice(start, src.indexOf('\n}\n', start));
  assert(/if \(p\.setCustomerSince && kind !== 'hand-sale'\) \{\s+await alertAdminsOfSignup\(db, cid, 'customer'/.test(fn));
  const mirror = src.slice(src.indexOf('async function mirrorClassSignup('), src.indexOf('exports.onClassSignupWritten'));
  assert(!/alertAdminsOfSignup/.test(mirror), 'the mirror itself alerts, so the backfill would too');
});
ok('the bell names a sign-up', () => {
  const t = read('public/js/topbar.js');
  assert(/new_signup: '</.test(t) && /n\.type === 'new_signup'/.test(t));
});

console.log(`\n${passed} passed`);
