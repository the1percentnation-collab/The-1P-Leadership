// Certification rules: the recorded-session pass rule, course completion,
// and the annual license.
//
// The credential is only worth holding if these are enforced the same way
// everywhere. This pins the shared rules (functions/cert-core.js) and checks
// that every door that can approve a session or issue the credential goes
// through them.
//
// Run: node tests/certification.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const core = require('../functions/cert-core.js');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const fn = rd('functions/index.js');
const edit = rd('functions/mcp/edit.js');
const adminPage = rd('public/js/certification-admin.js');
const memberPage = rd('public/js/clc-certification.js');
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + 1));

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const DAY = 24 * 60 * 60 * 1000;

console.log('certification — pass rule, course completion, license');

// ── The recorded-session pass rule ─────────────────────────────────
ok('the default rule is 3 on every criterion and 14 of 20', () => {
  assert.deepStrictEqual(core.passRule(), { minEach: 3, minTotal: 14 });
  assert.deepStrictEqual(core.passRule({ capstoneMinEach: 4, capstoneMinTotal: 16 }), { minEach: 4, minTotal: 16 });
  assert.deepStrictEqual(core.passRule({ capstoneMinEach: 'x', capstoneMinTotal: 99 }), { minEach: 3, minTotal: 14 });
});

ok('four 3s (the old form default) do not pass: 12 is below 14', () => {
  const v = core.capstoneVerdict({ presence: 3, questions: 3, structure: 3, nonAdvising: 3 });
  assert.strictEqual(v.total, 12);
  assert.strictEqual(v.passes, false);
  assert(/total is 12 of 20/.test(v.reasons.join(' ')));
});

ok('competent across the board with real strength somewhere passes', () => {
  const v = core.capstoneVerdict({ presence: 4, questions: 4, structure: 3, nonAdvising: 3 });
  assert.deepStrictEqual([v.total, v.passes, v.reasons.length], [14, true, 0]);
});

ok('a single 2 fails however high the total is', () => {
  const v = core.capstoneVerdict({ presence: 5, questions: 5, structure: 5, nonAdvising: 2 });
  assert.strictEqual(v.total, 17);
  assert.strictEqual(v.passes, false);
  assert(/Non-Advising is 2/.test(v.reasons.join(' ')));
});

ok('a missing score is never treated as a pass', () => {
  const v = core.capstoneVerdict({ presence: 5, questions: 5, structure: 5 });
  assert.strictEqual(v.complete, false);
  assert.strictEqual(v.passes, false);
  assert.strictEqual(core.capstoneVerdict({}).passes, false);
  assert.strictEqual(core.capstoneVerdict(null).passes, false);
});

ok('scores are clamped to 0..5 and unknown keys are dropped', () => {
  assert.deepStrictEqual(core.cleanScores({ presence: 9, questions: -2, structure: '4', bogus: 5, nonAdvising: '' }),
    { presence: 5, questions: 0, structure: 4 });
});

ok('the admin callable refuses an approval that does not meet the rule', () => {
  const block = between(fn, 'exports.reviewCapstone = onCall', 'exports.reviewPracticeRecording');
  assert(/certCore\.capstoneVerdict\(clean, rule\)/.test(block));
  assert(/decision === 'approved' && !verdict\.passes/.test(block));
  assert(block.indexOf('!verdict.passes') < block.indexOf('await ref.set('), 'the check must come before the write');
});

ok('the edit connector refuses the same approval', () => {
  const block = between(edit, "tool('review_capstone'", "tool('upsert_beta_tester'");
  assert(/certCore\.capstoneVerdict\(clean, rule\)/.test(block));
  assert(/if \(!verdict\.passes\)/.test(block));
  assert(block.indexOf('!verdict.passes') < block.indexOf('await ref.set('), 'the check must come before the write');
});

ok('the review form starts blank and keeps Approve off until the scores pass', () => {
  assert(!/type="number" min="0" max="5" value="3"/.test(adminPage), 'scores must not default to 3');
  assert(/data-cap-approve="\$\{i\}" style="font-size:12px;" disabled/.test(adminPage));
  assert(/btn\.disabled = !passes/.test(adminPage));
});

// ── Course completion ───────────────────────────────────────────────
const mods = (n, drafts = []) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), published: !drafts.includes(i + 1) }));

ok('all eight modules done is complete', () => {
  const r = core.moduleCompletion(mods(8), new Set(['1', '2', '3', '4', '5', '6', '7', '8']));
  assert.deepStrictEqual(r, { total: 8, drafts: 0, done: 8, complete: true });
});

ok('seven of eight is not', () => {
  const r = core.moduleCompletion(mods(8), ['1', '2', '3', '4', '5', '6', '7']);
  assert.deepStrictEqual([r.done, r.complete], [7, false]);
});

ok('a course with a module still in draft cannot be finished by anyone', () => {
  const r = core.moduleCompletion(mods(8, [8]), ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.deepStrictEqual([r.drafts, r.complete], [1, false]);
});

ok('a course with no modules is never complete', () => {
  assert.strictEqual(core.moduleCompletion([], ['1']).complete, false);
});

ok('the exam will not open, and the credential will not issue, on an unfinished course', () => {
  const exam = between(fn, 'exports.startExam = onCall', 'exports.submitExam');
  assert(/certModuleCompletion\(db, uid, slug\)/.test(exam) && /if \(!mods\.complete\)/.test(exam));
  assert(/if \(!open\) \{\s*const mods/.test(exam), 'an attempt already under way must not be locked out');
  const issue = between(fn, 'exports.issueCertification = onCall', 'async function lapseExpiredLicenses');
  assert(/certModuleCompletion\(db, uid, slug\)/.test(issue) && /if \(!mods\.complete\)/.test(issue));
});

ok('the member page shows real module progress, not a hardcoded tick', () => {
  assert(!/checkRow\(true, 'Complete all eight modules'/.test(memberPage));
  assert(/checkRow\(modulesDone, modulesTitle/.test(memberPage));
});

// ── What the candidate is told ──────────────────────────────────────
ok('the status call returns each reviewed session with its scores and feedback', () => {
  const block = between(fn, 'exports.getCertificationStatus = onCall', 'exports.issueCertification');
  assert(/capstones,/.test(block) && /passRule: rule/.test(block));
  assert(/feedback: reviewed \? \(c\.feedback \|\| null\) : null/.test(block), 'feedback only once reviewed');
  assert(/const scores = reviewed \? certCore\.cleanScores\(c\.rubricScores\) : null/.test(block));
});

ok('the member page renders those reviews and asks for client consent', () => {
  assert(/function capstoneResultsHtml/.test(memberPage) && /\$\{capstoneResultsHtml\(status\)\}/.test(memberPage));
  assert(/REVIEWER FEEDBACK/.test(memberPage));
  const submit = memberPage.slice(memberPage.indexOf("slot.querySelector('#clc-capstone-form')"));
  assert(/if \(!fd\.get\('consent'\)\)/.test(submit) && /clientConsent: true/.test(submit));
});

// ── The annual license ──────────────────────────────────────────────
const NOW = Date.UTC(2027, 5, 15);

ok('a license is active until its expiry date', () => {
  assert.strictEqual(core.licenseStanding(NOW + DAY, NOW, 14), 'active');
});

ok('it is in grace for the grace period, then lapsed', () => {
  assert.strictEqual(core.licenseStanding(NOW - 5 * DAY, NOW, 14), 'grace');
  assert.strictEqual(core.licenseStanding(NOW - 15 * DAY, NOW, 14), 'lapsed');
  assert.strictEqual(core.licenseStanding(NOW - DAY, NOW, 0), 'lapsed');
});

ok('no expiry on record is not treated as lapsed', () => {
  assert.strictEqual(core.licenseStanding(null, NOW, 14), 'none');
});

ok('a lapse hides the listing but leaves the certification itself standing', () => {
  const block = between(fn, 'async function lapseExpiredLicenses', 'const COACH_PRODUCT_RATES');
  assert(/licenseStatus: 'lapsed'/.test(block));
  assert(/coachDirectory/.test(block) && /active: false/.test(block));
  assert(!/status: 'lapsed'|status: 'revoked'|status: 'inactive'/.test(block.replace(/licenseStatus: 'lapsed'/g, '')),
    'the certification status must not be changed by a lapse');
  assert(/if \(dryRun\) continue;/.test(block), 'a dry run writes nothing');
});

ok('the tick runs the license check, and a paid renewal clears the lapse', () => {
  assert(/step\('licenses', lapseExpiredLicenses\(db, \{ dryRun \}\)\)/.test(fn));
  assert(/licenseStatus: 'active',\s*licenseLapsedAt: admin\.firestore\.FieldValue\.delete\(\)/.test(fn));
});

console.log(`\n${passed} checks passed.`);
