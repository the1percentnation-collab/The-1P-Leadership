// The Money Notes follow-up sequence: that it fires on the tag a reader
// actually gets, that seeding it can never email anyone by itself, and that
// the copy keeps to the financial services wording.
//
// Tag matching in autoEnroll is exact string equality, so renaming the series
// in functions/index.js without touching the seed would leave a sequence that
// never fires, with no error anywhere. These assertions are what notices.
//
// Run: node tests/money-sequence.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { SEQUENCE, TRIGGER_TAG, EDUCATION, DISCLOSURE } = require(path.join(root, 'scripts/seed-money-sequence.js'));
const { MONEY_NOTES } = require(path.join(root, 'scripts/lib/essays.js'));
const seedSrc = fs.readFileSync(path.join(root, 'scripts/seed-money-sequence.js'), 'utf8');
const fnSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('money notes — the follow-up sequence');

ok('it triggers on the exact tag claimRead gives a Money Notes reader', () => {
  assert.strictEqual(TRIGGER_TAG, `Reads: ${MONEY_NOTES.title}`);
  assert.deepStrictEqual(SEQUENCE.trigger, { type: 'tag_added', value: TRIGGER_TAG });
  const map = fnSrc.match(/const READ_SERIES = \{([^}]*)\}/)[1];
  assert.ok(map.includes(`'${MONEY_NOTES.slug}': '${MONEY_NOTES.title}'`), 'the series is not registered with claimRead');
  assert.ok(fnSrc.includes("FV.arrayUnion('Reader', `Reads: ${seriesTitle}`)"), 'claimRead no longer applies the Reads tag');
});

ok('only an active sequence enrolls anyone', () => {
  const a = fnSrc.indexOf('async function autoEnroll(');
  const block = fnSrc.slice(a, fnSrc.indexOf('exports.onContactWrittenForSequences', a));
  assert.ok(/\.where\('active', '==', true\)/.test(block), 'autoEnroll no longer skips paused sequences');
});

ok('it is created paused, and a re-run never flips the switch', () => {
  assert.ok(seedSrc.includes("...(typeof live.active === 'boolean' ? {} : { active: false }),"),
    'the seed could turn the sequence on, or overwrite the owner\'s choice');
  assert.ok(!/active:\s*true/.test(seedSrc), 'the seed sets active: true somewhere');
  assert.ok(!/argv/.test(seedSrc), 'paused is the only mode; there is no flag to forget');
});

ok('five emails, the first on the next tick, each later than the one before', () => {
  assert.strictEqual(SEQUENCE.steps.length, 5);
  assert.strictEqual(SEQUENCE.steps[0].delayHours, 0);
  SEQUENCE.steps.forEach((s, i) => {
    assert.strictEqual(s.channel, 'email', `step ${i + 1} is not email, and no phone is ever collected`);
    assert.ok(s.subject && s.subject.length <= 60, `step ${i + 1} subject is missing or too long`);
    assert.ok(s.body.startsWith('{{firstName}},'), `step ${i + 1} does not greet the reader`);
    if (i) assert.ok(s.delayHours >= SEQUENCE.steps[i - 1].delayHours + 24, `step ${i + 1} follows too closely`);
  });
});

ok('every email closes with the education line, and the invitation carries the disclosure', () => {
  SEQUENCE.steps.forEach((s, i) => {
    assert.ok(s.body.includes(EDUCATION), `step ${i + 1} has no education line`);
    const invites = s.body.includes('/financial-services#insurance');
    assert.strictEqual(s.body.includes(DISCLOSURE), invites, `step ${i + 1}: disclosure and invitation do not match`);
  });
  assert.match(DISCLOSURE, /Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation/);
  assert.ok(SEQUENCE.steps.some((s) => s.body.includes(DISCLOSURE)), 'no email invites a conversation');
});

ok('the copy never uses a restricted title, promises a return, or names another company', () => {
  const banned = [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i, /guaranteed\s+returns?/i,
    /risk[- ]free/i, /wealthwave/i, /how\s*money\s*works/i, /world financial/i, /transamerica/i,
    /invest with (us|me)/i, /act now|limited time|last chance/i];
  for (const s of SEQUENCE.steps) {
    for (const re of banned) assert.ok(!re.test(s.subject + ' ' + s.body), `"${s.subject}" matches ${re}`);
  }
});

ok('every link goes to the notes, the course, the score or the conversation form', () => {
  const site = 'https://the1pnation.com';
  const allowed = new Set([
    `${site}/reads/money-notes`,
    `${site}/courses.html?course=aligned-money`,
    `${site}/assessments/financial-readiness`,
    `${site}/financial-services#insurance`
  ]);
  const seen = new Set();
  for (const s of SEQUENCE.steps) {
    for (const [url] of s.body.matchAll(/https?:\/\/\S+/g)) {
      assert.ok(allowed.has(url), `"${s.subject}" links ${url}`);
      seen.add(url);
    }
  }
  assert.strictEqual(seen.size, allowed.size, 'one of the four destinations is never linked');
  assert.ok(fs.existsSync(path.join(root, 'public/reads/money-notes.html')));
});

ok('no em or en dash (brand voice)', () => {
  for (const s of SEQUENCE.steps) assert.ok(!/[–—]/.test(s.subject + s.body), `"${s.subject}" contains a dash`);
});

ok('the workflow runs the seed and only on changes to it', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/seed-money-sequence.yml'), 'utf8');
  assert.match(wf, /node seed-money-sequence\.js\s*$/m);
  assert.match(wf, /scripts\/seed-money-sequence\.js/);
});

console.log(`\n${passed} checks passed.`);
