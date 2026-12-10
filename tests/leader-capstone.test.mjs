// Leader Coach practicum: who is where, what can be submitted, and when the
// certificate is earned.
//
// The practicum used to be "email a recording", the page said "Awaiting
// Review" the moment the last module was ticked, and the certificate unlocked
// on module completion alone. These pin the review step that replaced it.
//
// Run: node tests/leader-capstone.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { loadPure } from './_load-pure.mjs';

const core = await loadPure('leader-capstone-core.js');
const certCore = createRequire(import.meta.url)('../functions/cert-core.js');
const {
  LEADER_SLUG, leaderCapstoneState, submissionProblems, leaderCertificateGate,
  cleanRecordingUrl, wordCount, REFLECTION_MIN_WORDS
} = core;

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const doc = (status, at, extra = {}) => ({ courseSlug: LEADER_SLUG, status, submittedAt: new Date(at).toISOString(), ...extra });
const long = Array.from({ length: REFLECTION_MIN_WORDS }, () => 'word').join(' ');

console.log('where a member stands');
ok('nothing submitted', () => assert.equal(leaderCapstoneState([]).phase, 'none'));
ok('a submission waiting for review', () => assert.equal(leaderCapstoneState([doc('submitted', 1)]).phase, 'submitted'));
ok('sent back, then resubmitted, reads as waiting', () => {
  assert.equal(leaderCapstoneState([doc('revise', 1), doc('submitted', 2)]).phase, 'submitted');
});
ok('sent back shows the latest returned session', () => {
  const s = leaderCapstoneState([doc('revise', 1, { feedback: 'old' }), doc('revise', 5, { feedback: 'new' })]);
  assert.equal(s.phase, 'revise');
  assert.equal(s.latest.feedback, 'new');
});
ok('an approval wins over anything else', () => {
  assert.equal(leaderCapstoneState([doc('approved', 1), doc('submitted', 2)]).phase, 'approved');
});
ok('a Life Coach session never counts for the Leader course', () => {
  assert.equal(leaderCapstoneState([{ courseSlug: '1p-clc', status: 'approved' }, { status: 'approved' }]).phase, 'none');
});
ok('Firestore timestamps sort the same as dates', () => {
  const ts = (ms) => ({ toMillis: () => ms });
  const s = leaderCapstoneState([
    { courseSlug: LEADER_SLUG, status: 'revise', submittedAt: ts(9), feedback: 'late' },
    { courseSlug: LEADER_SLUG, status: 'revise', submittedAt: ts(2), feedback: 'early' }
  ]);
  assert.equal(s.latest.feedback, 'late');
});

console.log('what can be submitted');
ok('a complete submission has no problems', () => {
  assert.deepEqual(submissionProblems({ sessionUrl: 'https://example.com/v/1', reflection: long, consent: true }), []);
});
ok('a short reflection is refused with the count', () => {
  const p = submissionProblems({ sessionUrl: 'https://example.com/v/1', reflection: 'too short', consent: true });
  assert.equal(p.length, 1);
  assert(/2 of 300 words/.test(p[0]), p[0]);
});
ok('consent is required', () => {
  assert.equal(submissionProblems({ sessionUrl: 'https://example.com/v', reflection: long, consent: false }).length, 1);
});
ok('only a web link is accepted as a recording', () => {
  assert.equal(cleanRecordingUrl('javascript:alert(1)'), '');
  assert.equal(cleanRecordingUrl('not a link'), '');
  assert.equal(cleanRecordingUrl('  https://example.com/a  '), 'https://example.com/a');
  assert.equal(submissionProblems({ sessionUrl: 'javascript:alert(1)', reflection: long, consent: true }).length, 1);
});
ok('words are counted on whitespace', () => {
  assert.equal(wordCount('  one   two\nthree '), 3);
  assert.equal(wordCount(''), 0);
});

console.log('when the certificate is earned');
ok('modules alone no longer earn it', () => {
  const g = leaderCertificateGate({ modulesComplete: true, docs: [] });
  assert.equal(g.earned, false);
  assert.equal(g.reason, 'none');
});
ok('a submission under review does not earn it', () => {
  assert.equal(leaderCertificateGate({ modulesComplete: true, docs: [doc('submitted', 1)] }).reason, 'submitted');
});
ok('an approved practicum with every module done earns it', () => {
  assert.equal(leaderCertificateGate({ modulesComplete: true, docs: [doc('approved', 1)] }).earned, true);
});
ok('an approved practicum with modules left does not', () => {
  const g = leaderCertificateGate({ modulesComplete: false, docs: [doc('approved', 1)] });
  assert.equal(g.earned, false);
  assert.equal(g.reason, 'modules');
});
ok('a certificate issued before the review step is honoured', () => {
  assert.equal(leaderCertificateGate({ modulesComplete: true, docs: [], alreadyIssued: true }).earned, true);
});

console.log('the two certifications stay separate on the server');
ok('a session with no course on it is a Life Coach session', () => {
  assert.equal(certCore.capstoneCourse({}), '1p-clc');
  assert.equal(certCore.capstoneCourse({ courseSlug: LEADER_SLUG }), LEADER_SLUG);
});
const fn = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
ok('status and issuance both filter sessions by course', () => {
  assert(/capsSnap\.docs\.filter\(\(d\) => certCore\.capstoneCourse\(d\.data\(\)\) === slug\)/.test(fn));
  assert(/if \(!capsSnap\.docs\.some\(\(d\) => certCore\.capstoneCourse\(d\.data\(\)\) === slug\)\)/.test(fn));
});

console.log('the page');
const modules = fs.readFileSync(new URL('../public/js/modules.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
const certPage = fs.readFileSync(new URL('../public/js/certificate-page.js', import.meta.url), 'utf8');
ok('the capstone lesson no longer claims a review nobody asked for', () => {
  assert(!/Awaiting Review/.test(modules));
  assert(!/certify@/.test(modules));
  assert(/id="leader-capstone-slot"/.test(modules));
});
ok('ticking the last module is not called a submission', () => {
  assert(!/Submit for Certification/.test(app));
  assert(/mountLeaderCapstone\(root\)/.test(app));
});
ok('the certificate page applies the gate', () => {
  assert(/leaderCertificateGate\(\{ modulesComplete: isComplete, docs, alreadyIssued \}\)/.test(certPage));
});

console.log(`\n${passed} checks passed.`);
