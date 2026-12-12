// The recruiting pipeline, its stage sequences and the license renewal
// reminders, against the shipped source.
//
// The pipeline works only while five things stay true: the server and the
// board agree on the tracks and stages; a recruit is placed, sorted and moved
// by rules that never drag them backwards or off a team; a stage move ends
// recruiting follow-up and nothing else; the stage sequences are created
// paused and keep to the brand and compliance rules; and a renewal reminder
// goes out once per mark and only after the switch is on.
// tests/recruiting-e2e.test.mjs runs the whole path on the emulators.
//
// Run: node tests/recruiting.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const src = read('functions/index.js');
const careers = require('../functions/careers.js');
const certCore = require('../functions/cert-core.js');
const indeed = require('../functions/indeed-intake.js');
const lead = require('../scripts/seed-lead-sequences.js');
const seed = require('../scripts/seed-recruit-stage-sequences.js');
const { SEQUENCES, STAGE_NAMES } = seed;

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

const {
  RECRUIT_TRACKS, RECRUIT_CLOSED, recruitStageIds, recruitStageLabel, recruitTrackForTags,
  recruitPlacement, recruitStageIsAhead, recruitStageKey, recruitAdvance,
  RECRUIT_SEQUENCE_TAGS, isRecruitingSequence, CAREER_ROLE_TAGS, careerTags,
  RECRUITING_TAG, ALIGNED_WEALTH_RECRUIT_TAG, COACH_BENCH_COURSE
} = careers;

const DAY = 24 * 60 * 60 * 1000;

(async () => {
  const page = await import('../public/js/recruiting-data.js');

  console.log('the server and the board agree on the pipeline');

  ok('the same tracks, stages and labels on both sides', () => {
    assert.deepStrictEqual(Object.keys(page.RECRUIT_TRACKS), Object.keys(RECRUIT_TRACKS));
    Object.keys(RECRUIT_TRACKS).forEach((t) => {
      assert.strictEqual(page.RECRUIT_TRACKS[t].label, RECRUIT_TRACKS[t].label);
      assert.deepStrictEqual(
        page.RECRUIT_TRACKS[t].stages.map((s) => [s.id, s.label]),
        RECRUIT_TRACKS[t].stages.map((s) => [s.id, s.label]), t);
      page.RECRUIT_TRACKS[t].stages.forEach((s) => assert(/^#[0-9a-f]{6}$/i.test(s.color), `${t}:${s.id} has no color`));
    });
    assert.deepStrictEqual([...page.RECRUIT_TRACK_IDS].sort(), Object.keys(RECRUIT_TRACKS).sort());
    assert.strictEqual(page.RECRUIT_CLOSED, RECRUIT_CLOSED);
  });
  ok('every track starts at Applied and ends at Not moving forward', () => {
    Object.keys(RECRUIT_TRACKS).forEach((t) => {
      const ids = recruitStageIds(t);
      assert.strictEqual(ids[0], 'applied', t);
      assert.strictEqual(ids[ids.length - 1], RECRUIT_CLOSED, t);
      assert.strictEqual(new Set(ids).size, ids.length, `${t} repeats a stage`);
    });
  });
  ok('the stages a sequence can wait for are real, and never "closed"', () => {
    const opts = page.recruitStageOptions();
    assert(opts.length >= 10);
    opts.forEach((o) => {
      const [t, s] = o.value.split(':');
      assert.strictEqual(recruitStageKey(t, s), o.value);
      assert.notStrictEqual(s, RECRUIT_CLOSED);
      assert.strictEqual(o.label, recruitStageLabel(t, s));
    });
  });
  ok('sorting a recruit writes the tags the Join the Team form writes', () => {
    page.RECRUIT_SORT_ROLES.forEach((r) => {
      const fromForm = careerTags(r.key).filter((t) => t !== RECRUITING_TAG);
      if (careers.isAlignedWealthRole(r.key)) fromForm.push(ALIGNED_WEALTH_RECRUIT_TAG);
      assert.deepStrictEqual([...r.tags].sort(), fromForm.sort(), r.key);
      assert.strictEqual(recruitTrackForTags(r.tags), r.track, r.key);
    });
  });
  ok('the board finds existing recruits by the same tags, and sorts them onto the same team', () => {
    const serverTags = [RECRUITING_TAG, ...Object.values(CAREER_ROLE_TAGS), ALIGNED_WEALTH_RECRUIT_TAG];
    assert.deepStrictEqual([...page.RECRUIT_TAGS].sort(), [...serverTags].sort());
    assert(page.RECRUIT_TAGS.length <= 30, 'Firestore allows 30 values in one array-contains-any');
    const cases = [
      [], ['Customer'], [RECRUITING_TAG], ['Indeed applicant', RECRUITING_TAG], ['Indeed applicant'],
      ...Object.keys(CAREER_ROLE_TAGS).map((k) => careerTags(k)),
      [RECRUITING_TAG, CAREER_ROLE_TAGS['life-insurance'], ALIGNED_WEALTH_RECRUIT_TAG],
      [CAREER_ROLE_TAGS.coach, ALIGNED_WEALTH_RECRUIT_TAG], [CAREER_ROLE_TAGS.securities], null
    ];
    cases.forEach((tags) => assert.strictEqual(page.recruitTrackForTags(tags), recruitTrackForTags(tags), JSON.stringify(tags)));
  });
  ok('placing existing recruits is filing: the stage is marked handled, so nothing starts', () => {
    const crm = read('public/js/crm.js');
    const fn = crm.slice(crm.indexOf('export async function placeExistingRecruits'), crm.indexOf('export async function setRecruitStage'));
    assert(/recruitStage: 'applied',\s+recruitStageSeen: `\$\{r\.track\}:applied`,\s+recruitStageAt: r\.createdAt \|\| serverTimestamp\(\)/.test(fn), 'the filed stage must be written as already seen');
    assert(!/updatedAt|lastActivityAt|tags/.test(fn), 'filing must not look like activity or touch tags');
    const find = crm.slice(crm.indexOf('export async function listUnplacedRecruits'), crm.indexOf('export async function placeExistingRecruits'));
    assert(/where\('tags', 'array-contains-any', RECRUIT_TAGS\)/.test(find));
    assert(/filter\(\(c\) => !RECRUIT_TRACK_IDS\.includes\(c\.recruitTrack\)\)/.test(find), 'someone already on the board must not be filed again');
    // The server's side of it: a stage already seen, with nothing to place, is left alone.
    assert(/if \(!nowKey \|\| \(!want && after\.recruitStageSeen === nowKey\)\) return null;/.test(read('functions/index.js')));
    const pageSrc = read('public/js/recruiting-page.js');
    assert(/id="btn-place-recruits"/.test(pageSrc) && /No email goes out and no sequence starts\./.test(pageSrc));
  });
  ok('days in a stage count whole days and tolerate a missing date', () => {
    const now = Date.UTC(2027, 0, 10);
    assert.strictEqual(page.daysInStage(null, now), null);
    assert.strictEqual(page.daysInStage({ toMillis: () => now - 3.9 * DAY }, now), 3);
    assert.strictEqual(page.daysInStage(now - 20 * DAY, now), 20);
    assert.strictEqual(page.daysInStage({ toMillis: () => now + 5000 }, now), 0);
  });
  ok('the CRM menu, the page and the editor all know about recruiting', () => {
    assert(/key: 'recruiting',\s+href: '\/recruiting\.html'/.test(read('public/js/crm-shell.js')));
    assert(/js\/recruiting-page\.js/.test(read('public/recruiting.html')));
    assert(/active: 'recruiting'/.test(read('public/js/recruiting-page.js')));
    assert(/id: 'recruit_stage'/.test(read('public/js/crm.js')));
    const editor = read('public/js/sequences-page.js');
    assert(/t === 'recruit_stage'/.test(editor) && /t\.id === 'recruit_stage'/.test(editor));
    assert(/id="ct-recruit"/.test(read('public/contact.html')));
  });

  console.log('placing and sorting a recruit');

  ok('a recruiting tag puts a contact on its track at Applied', () => {
    assert.deepStrictEqual(recruitPlacement({ tags: careerTags('coach') }), { recruitTrack: 'coach', recruitStage: 'applied' });
    assert.deepStrictEqual(recruitPlacement({ tags: [...careerTags('life-insurance'), ALIGNED_WEALTH_RECRUIT_TAG] }), { recruitTrack: 'financial', recruitStage: 'applied' });
    assert.deepStrictEqual(recruitPlacement({ tags: careerTags('not-sure') }), { recruitTrack: 'unsorted', recruitStage: 'applied' });
    assert.deepStrictEqual(recruitPlacement({ tags: [indeed.INDEED_TAG, RECRUITING_TAG] }), { recruitTrack: 'unsorted', recruitStage: 'applied' });
  });
  ok('a contact with no recruiting tag is not a recruit', () => {
    assert.strictEqual(recruitPlacement({ tags: ['Member', 'Customer', 'Alignment Audit'] }), null);
    assert.strictEqual(recruitPlacement({}), null);
    assert.strictEqual(recruitPlacement(null), null);
  });
  ok('a role tag sorts an unsorted recruit and keeps their stage', () => {
    const c = { tags: [indeed.INDEED_TAG, RECRUITING_TAG, CAREER_ROLE_TAGS.coach], recruitTrack: 'unsorted', recruitStage: 'interviewed' };
    assert.deepStrictEqual(recruitPlacement(c), { recruitTrack: 'coach', recruitStage: 'interviewed' });
  });
  ok('tags never move a recruit off a named team or back to unsorted', () => {
    assert.strictEqual(recruitPlacement({ tags: [ALIGNED_WEALTH_RECRUIT_TAG], recruitTrack: 'coach', recruitStage: 'certifying' }), null);
    assert.strictEqual(recruitPlacement({ tags: [RECRUITING_TAG], recruitTrack: 'financial', recruitStage: 'licensed' }), null);
  });
  ok('a track set without any tag (a certification buyer) is left alone', () => {
    assert.strictEqual(recruitPlacement({ tags: ['Customer'], recruitTrack: 'coach', recruitStage: 'certifying' }), null);
  });
  ok('a stage the track does not have falls back to Applied', () => {
    assert.deepStrictEqual(recruitPlacement({ tags: [], recruitTrack: 'coach', recruitStage: 'pre_licensing' }), { recruitTrack: 'coach', recruitStage: 'applied' });
    assert.deepStrictEqual(recruitPlacement({ tags: [RECRUITING_TAG], recruitTrack: 'nonsense', recruitStage: 'x' }), { recruitTrack: 'unsorted', recruitStage: 'applied' });
  });
  ok('a placed recruit asks for nothing more', () => {
    assert.strictEqual(recruitPlacement({ tags: careerTags('coach'), recruitTrack: 'coach', recruitStage: 'applied' }), null);
  });

  console.log('automatic moves');

  ok('only the certification with the license leads to the bench', () => {
    assert.strictEqual(COACH_BENCH_COURSE, '1p-clc');
    assert(/String\(courseSlug\) === COACH_BENCH_COURSE/.test(grab('recordCrmPurchase')));
    assert(/advanceRecruit\(db, cid, contactRef\.id, 'coach', 'certifying'\)/.test(grab('recordCrmPurchase')));
    assert(/slug === COACH_BENCH_COURSE/.test(src) && /advanceRecruit\(db, crm\.companyId, crm\.contactId, 'coach', 'certified'\)/.test(src));
  });
  ok('a buyer who was never a recruit joins the coaching team in certification', () => {
    assert.deepStrictEqual(recruitAdvance({ tags: ['Customer'] }, 'coach', 'certifying'), { recruitTrack: 'coach', recruitStage: 'certifying' });
    assert.deepStrictEqual(recruitAdvance({ recruitTrack: 'unsorted', recruitStage: 'applied' }, 'coach', 'certifying'), { recruitTrack: 'coach', recruitStage: 'certifying' });
  });
  ok('an automatic move only ever goes forward', () => {
    assert.deepStrictEqual(recruitAdvance({ recruitTrack: 'coach', recruitStage: 'interviewed' }, 'coach', 'certifying'), { recruitTrack: 'coach', recruitStage: 'certifying' });
    assert.strictEqual(recruitAdvance({ recruitTrack: 'coach', recruitStage: 'certified' }, 'coach', 'certifying'), null);
    assert.strictEqual(recruitAdvance({ recruitTrack: 'coach', recruitStage: 'delivering' }, 'coach', 'certified'), null);
    assert.strictEqual(recruitAdvance({ recruitTrack: 'coach', recruitStage: 'certifying' }, 'coach', 'certifying'), null);
  });
  ok('it never reopens a closed recruit or pulls one off the financial team', () => {
    assert.strictEqual(recruitAdvance({ recruitTrack: 'coach', recruitStage: RECRUIT_CLOSED }, 'coach', 'certified'), null);
    assert.strictEqual(recruitAdvance({ recruitTrack: 'unsorted', recruitStage: RECRUIT_CLOSED }, 'coach', 'certifying'), null);
    assert.strictEqual(recruitAdvance({ recruitTrack: 'financial', recruitStage: 'licensed' }, 'coach', 'certifying'), null);
    assert.strictEqual(recruitAdvance({}, 'coach', 'nonsense'), null);
  });
  ok('"ahead" follows the order of the track', () => {
    assert.strictEqual(recruitStageIsAhead('financial', 'applied', 'licensed'), true);
    assert.strictEqual(recruitStageIsAhead('financial', 'licensed', 'pre_licensing'), false);
    assert.strictEqual(recruitStageIsAhead('financial', 'licensed', RECRUIT_CLOSED), false);
    assert.strictEqual(recruitStageIsAhead('coach', undefined, 'certifying'), true);
  });

  console.log('what a stage move does');

  const follow = grab('followRecruitStage');
  ok('the tags that start recruiting follow-up match the ones the site writes', () => {
    assert(RECRUIT_SEQUENCE_TAGS.includes(indeed.INDEED_TAG), 'the Indeed tag is spelled differently in careers.js');
    [RECRUITING_TAG, ALIGNED_WEALTH_RECRUIT_TAG, ...Object.values(CAREER_ROLE_TAGS)].forEach((t) => assert(RECRUIT_SEQUENCE_TAGS.includes(t), t));
  });
  ok('a move ends recruiting sequences and no others', () => {
    lead.SEQUENCES.filter((s) => s.side === 'licensed').forEach((s) => assert.strictEqual(isRecruitingSequence(s), true, s.id));
    lead.SEQUENCES.filter((s) => s.side === 'client').forEach((s) => assert.strictEqual(isRecruitingSequence(s), false, s.id));
    SEQUENCES.forEach((s) => assert.strictEqual(isRecruitingSequence(s), true, s.id));
    assert.strictEqual(isRecruitingSequence({ trigger: { type: 'purchase', value: 'course' } }), false);
    assert.strictEqual(isRecruitingSequence({ trigger: { type: 'tag_added', value: 'Customer' } }), false);
    assert.strictEqual(isRecruitingSequence({ trigger: { type: 'tag_added', value: 'recruit: 1p coach' } }), true);
    assert.strictEqual(isRecruitingSequence({}), false);
    assert(/stopEnrollmentsForContact\(db, companyId, ref\.id, [^)]*\{ onlyIf: isRecruitingSequence \}\)/.test(follow));
  });
  ok('"only these" never stops a sequence it cannot read', () => {
    const stop = grab('stopEnrollmentsForContact');
    assert(/if \(onlyIf && !\(s\.exists && onlyIf\(s\.data\(\)\)\)\) keep\.add\(id\);/.test(stop));
    assert(/if \(onlyIf\) keep\.add\(id\);/.test(stop));
    assert(/keep\.has\(sid\) \|\| \(onlyIf && !sid\)/.test(stop));
  });
  ok('a move is claimed in a transaction, so a second delivery does nothing', () => {
    assert(/runTransaction/.test(follow));
    assert(/if \(cur\.recruitStageSeen === key\) \{[\s\S]*?return null;/.test(follow));
    assert(/recruitStageSeen: key, recruitStageAt: FV\.serverTimestamp\(\)/.test(follow));
  });
  ok('someone entering the pipeline has nothing ended, and closing starts nothing', () => {
    assert(/if \(!move\.entered\) \{\s*await stopEnrollmentsForContact/.test(follow));
    assert(/if \(move\.stage === RECRUIT_CLOSED \|\| after\._automationSuppressed === true\) return move;/.test(follow));
    assert(follow.indexOf('RECRUIT_CLOSED') < follow.indexOf("autoEnroll(db, companyId, { id: ref.id, ...move.contact }, 'recruit_stage', move.key"));
  });
  ok('the write that only clears the bulk-change flag can never start a sequence', () => {
    const matters = new Function(grab('recruitWriteMatters') + '\nreturn recruitWriteMatters;')();
    const base = { tags: ['Recruiting'], recruitTrack: 'unsorted', recruitStage: 'applied' };
    assert.strictEqual(matters({ ...base, _automationSuppressed: true }, { ...base }), false);
    assert.strictEqual(matters(null, base), true);
    assert.strictEqual(matters(base, { ...base, recruitStage: 'interviewed' }), true);
    assert.strictEqual(matters(base, { ...base, tags: ['Recruiting', 'Recruit: 1P Coach'] }), true);
    assert.strictEqual(matters(base, { ...base, name: 'New name' }), false);
    assert(/if \(!recruitWriteMatters\(before, after\)\) return null;/.test(follow));
  });
  ok('the pipeline step runs before the bulk-change return, and cannot break the trigger', () => {
    const i = src.indexOf('exports.onContactWrittenForSequences');
    const body = src.slice(i, src.indexOf('exports.onCallWrittenForSequences', i));
    assert(body.indexOf('followRecruitStage(') > 0 && body.indexOf('followRecruitStage(') < body.indexOf('_automationSuppressed === true'));
    assert(/followRecruitStage\([^)]*\)\s*\.catch\(/.test(body));
  });

  console.log('the stage sequences');

  const emails = (s) => s.steps.filter((x) => x.channel === 'email');
  const allEmails = SEQUENCES.flatMap((s) => emails(s).map((e) => ({ seq: s, step: e })));
  const allSteps = SEQUENCES.flatMap((s) => s.steps.map((e) => ({ seq: s, step: e })));

  ok('eight sequences with fixed, unique ids, one per stage', () => {
    assert.strictEqual(SEQUENCES.length, 8);
    assert.strictEqual(new Set(SEQUENCES.map((s) => s.id)).size, 8);
    assert.strictEqual(new Set(SEQUENCES.map((s) => s.trigger.value)).size, 8);
    SEQUENCES.forEach((s) => assert(/^stage-(financial|coach)-[a-z-]+$/.test(s.id), s.id));
    const leadIds = new Set(lead.SEQUENCES.map((s) => s.id));
    SEQUENCES.forEach((s) => assert(!leadIds.has(s.id), `${s.id} collides with a lead sequence`));
  });
  ok('each waits for a real stage that is not the first or the last', () => {
    SEQUENCES.forEach((s) => {
      assert.strictEqual(s.trigger.type, 'recruit_stage');
      const [t, st] = s.trigger.value.split(':');
      assert.strictEqual(t, s.track, s.id);
      assert.strictEqual(recruitStageKey(t, st), s.trigger.value, s.id);
      assert(st !== 'applied' && st !== RECRUIT_CLOSED, s.id);
      assert.strictEqual(STAGE_NAMES[s.trigger.value], recruitStageLabel(t, st), s.id);
    });
  });
  ok('each runs once per recruit and ends only when the recruit moves', () => {
    SEQUENCES.forEach((s) => {
      assert.strictEqual(s.oncePerContact, true, s.id);
      assert.strictEqual(s.stopOthersOnEnroll, false, s.id);
      assert.deepStrictEqual([s.stopOnReply, s.stopOnBooking, s.stopOnPurchase], [false, false, false], s.id);
    });
  });
  ok('every one has an email and a task for the owner', () => {
    SEQUENCES.forEach((s) => {
      assert(emails(s).length >= 1, s.id);
      assert(s.steps.some((x) => x.channel === 'task'), s.id);
    });
  });
  ok('the seed creates them paused and leaves the switch alone after', async () => {
    const docs = new Map();
    const db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: docs.has(id), data: () => docs.get(id) }),
      set: async (data) => { docs.set(id, Object.assign({}, docs.get(id) || {}, data)); }
    }) }) }) }) };
    const run = () => lead.seedInto(db, { companyId: 'co', ownerUid: 'owner-1', serverTimestamp: () => 'now', sequences: SEQUENCES, seededBy: 'seed-recruit-stage-sequences' });
    const first = await run();
    assert.strictEqual(first.length, 8);
    assert(first.every((r) => r.action === 'created' && r.active === false));
    docs.forEach((d) => {
      assert.strictEqual(d.active, false);
      assert.strictEqual(d.createdBy, 'owner-1');
      assert.strictEqual(d.seededBy, 'seed-recruit-stage-sequences');
      assert.strictEqual(d.oncePerContact, true);
    });
    docs.get('stage-coach-certified').active = true;
    docs.get('stage-financial-licensed').steps[0].body = 'My own words.';
    const second = await run();
    assert.strictEqual(docs.get('stage-coach-certified').active, true, 'the switch was flipped back');
    assert.strictEqual(docs.get('stage-financial-licensed').steps[0].body, 'My own words.', 'an edit was overwritten');
    assert.strictEqual(second.find((r) => r.id === 'stage-financial-licensed').action, 'kept your edits');
  });
  ok('the workflow that seeds them runs the script and nothing sends on merge', () => {
    const wf = read('.github/workflows/seed-recruit-stage-sequences.yml');
    assert(/run: node seed-recruit-stage-sequences\.js/.test(wf));
    assert(/scripts\/seed-recruit-stage-sequences\.js/.test(wf) && /scripts\/seed-lead-sequences\.js/.test(wf));
  });

  console.log('the copy');

  ok('no em dashes, and only the first-name merge field', () => {
    allSteps.forEach(({ seq, step }) => {
      const text = `${step.subject || ''}\n${step.body}`;
      assert(!/[—–]/.test(text), `${seq.id} has a dash`);
      const fields = text.match(/\{\{[^}]+\}\}/g) || [];
      fields.forEach((f) => assert.strictEqual(f, '{{firstName}}', `${seq.id} uses ${f}`));
    });
  });
  ok('tasks are one line the CRM can use as a title', () => {
    allSteps.filter(({ step }) => step.channel === 'task').forEach(({ seq, step }) => {
      assert(!/\n/.test(step.body) && step.body.length <= 160, seq.id);
      assert(/\{\{firstName\}\}/.test(step.body), seq.id);
    });
  });
  ok('every financial email carries the disclosure; no coaching one does', () => {
    allEmails.forEach(({ seq, step }) => {
      assert.strictEqual(step.body.includes(lead.RECRUIT_DISCLOSURE), seq.track === 'financial', seq.id);
    });
  });
  ok('no pay language, no firm name and no licence claims beyond life insurance', () => {
    allSteps.forEach(({ seq, step }) => {
      const text = `${step.subject || ''}\n${step.body}`.replace(lead.RECRUIT_DISCLOSURE, '');
      assert(!/\$|commission|salary|income|guarantee|unlimited|six[- ]figure|earn (up to|as much)/i.test(text), `${seq.id}: pay language`);
      assert(!/primerica|world financial|transamerica|wfg|northwestern|new york life/i.test(text), `${seq.id}: names a firm`);
      assert(!/health (insurance )?licen[cs]e/i.test(text), `${seq.id}: health licence`);
    });
  });
  ok('no urgency, no hype', () => {
    allEmails.forEach(({ seq, step }) => {
      const text = `${step.subject}\n${step.body}`;
      assert(!/hurry|act now|last chance|limited time|don't miss|spots? (are )?(left|filling)|!!/i.test(text), seq.id);
      assert(!/[\u{1F300}-\u{1FAFF}]/u.test(text), `${seq.id} has an emoji`);
    });
  });
  ok('the licensing path is the one /join publishes', () => {
    const join = read('public/js/careers-data.js');
    const body = emails(SEQUENCES.find((s) => s.id === 'stage-financial-interviewed'))[0].body;
    ['clear a background check', 'Any onboarding fee is explained in writing before you commit', 'online pre-licensing course', 'licensed field trainer']
      .forEach((p) => { assert(body.includes(p), p); assert(join.replace(/\\'/g, "'").includes(p), `/join no longer says: ${p}`); });
  });
  ok('the certification facts are the ones the server enforces', () => {
    const body = emails(SEQUENCES.find((s) => s.id === 'stage-coach-certifying'))[0].body;
    const cfg = /const CERT_CONFIG_DEFAULTS = \{([\s\S]*?)\n\};/.exec(src)[1];
    const hours = /requiredHours: (\d+)/.exec(cfg)[1];
    const pass = /passingScorePercent: (\d+)/.exec(cfg)[1];
    assert(body.includes(`${hours} approved practice coaching hours`), 'hours');
    assert(body.includes(`passed at ${pass} percent`), 'pass mark');
    assert(body.includes(seed.CLC_COURSE_URL) && seed.CLC_COURSE_URL.endsWith(`course=${COACH_BENCH_COURSE}`));
    assert(/Eight modules/.test(read('public/clc.html')) && /All eight modules/.test(body));
  });
  ok('the certified email only points at pages that exist', () => {
    const body = emails(SEQUENCES.find((s) => s.id === 'stage-coach-certified'))[0].body;
    assert(body.includes(seed.COACH_DASHBOARD_URL) && fs.existsSync(path.join(root, 'public/affiliate.html')));
    assert(body.includes(lead.CALL_URL));
  });
  ok('the copy page is the script\'s own output', () => {
    assert.strictEqual(read('docs/crm-recruiting-copy.md'), seed.renderCopy());
  });

  console.log('license renewal reminders');

  const now = Date.UTC(2027, 0, 10, 16);
  const due = (days, sent = [], extra = {}) => certCore.licenseReminderDue({ expiresAtMs: now + days * DAY, nowMs: now, graceDays: 14, sent, ...extra });
  ok('nothing before 60 days, then 60, 30 and 7', () => {
    assert.strictEqual(due(61), null);
    assert.deepStrictEqual(due(60), { mark: '60', daysLeft: 60 });
    assert.deepStrictEqual(due(30, ['60']), { mark: '30', daysLeft: 30 });
    assert.deepStrictEqual(due(7, ['60', '30']), { mark: '7', daysLeft: 7 });
    assert.deepStrictEqual(certCore.LICENSE_REMINDER_DAYS, [60, 30, 7]);
  });
  ok('each mark goes out once', () => {
    assert.strictEqual(due(45, ['60']), null);
    assert.strictEqual(due(20, ['60', '30']), null);
    assert.strictEqual(due(3, ['60', '30', '7']), null);
  });
  ok('a coach first seen late gets one note, the tightest that applies', () => {
    assert.deepStrictEqual(due(20), { mark: '30', daysLeft: 20 });
    assert.deepStrictEqual(due(2), { mark: '7', daysLeft: 2 });
    assert.strictEqual(due(20, ['30']), null);
  });
  ok('one notice at expiry, one when the window closes, then silence', () => {
    assert.strictEqual(due(-1, ['60', '30', '7']).mark, 'expired');
    assert.strictEqual(due(-5, ['expired']), null);
    assert.strictEqual(due(-15, ['expired']).mark, 'lapsed');
    assert.strictEqual(due(-15, ['expired', 'lapsed']), null);
    assert.strictEqual(due(-14 - certCore.LICENSE_LAPSED_NOTICE_DAYS - 1), null, 'a coach who lapsed long ago was written to');
  });
  ok('no expiry on record, or a revoked credential, gets nothing', () => {
    assert.strictEqual(certCore.licenseReminderDue({ expiresAtMs: null, nowMs: now, graceDays: 14, sent: [] }), null);
    assert.strictEqual(due(7, [], { status: 'revoked' }), null);
    assert.strictEqual(certCore.licenseReminderDue(), null);
  });

  const message = (over = {}) => certCore.licenseReminderMessage({
    mark: '30', daysLeft: 30, firstName: 'Dana', expiresAtMs: now + 30 * DAY, graceDays: 14,
    hours: 6.5, hoursNeeded: 10, ce: 4, ceNeeded: 10, feeDollars: 597,
    renewUrl: 'https://example.test/affiliate.html', hoursUrl: 'https://example.test/courses.html?course=1p-clc', ...over
  });
  ok('the reminder says the date, the progress and the fee', () => {
    const m = message();
    const text = m.lines.join('\n');
    assert.strictEqual(m.subject, 'Your A.L.I.G.N. Practitioner License is due for renewal in 30 days');
    assert(text.includes('February 9, 2027'));
    assert(text.includes('Coaching hours: 6 of 10 approved'));
    assert(text.includes('Continuing education: 4 of 10 credits approved'));
    assert(text.includes('$597'));
    assert(text.includes('https://example.test/courses.html?course=1p-clc'));
    assert.strictEqual(m.url, 'https://example.test/affiliate.html');
    assert(/^Hi Dana,$/.test(m.lines[0]) && /Anthony Brown Sr\./.test(m.lines[m.lines.length - 1]));
  });
  ok('a coach with everything approved is told they can renew today', () => {
    const text = message({ hours: 12, ce: 10 }).lines.join('\n');
    assert(/you can renew today/.test(text) && !/leave time for the review/.test(text));
  });
  ok('the expiry and lapsed notices say what is true about the listing', () => {
    const expired = message({ mark: 'expired', daysLeft: -1, expiresAtMs: now - DAY }).lines.join('\n');
    assert(/until January 23, 2027 to renew/.test(expired) && /listing stays up until then/.test(expired));
    const lapsed = message({ mark: 'lapsed', daysLeft: -15, expiresAtMs: now - 15 * DAY }).lines.join('\n');
    assert(/listing is hidden for now/.test(lapsed) && /starts the day you renew/.test(lapsed));
    [expired, lapsed].forEach((t) => assert(/certification is yours and does not expire/.test(t)));
  });
  ok('the reminder copy keeps to the voice rules', () => {
    ['60', '30', '7', 'expired', 'lapsed'].forEach((mark) => {
      [{ hours: 0, ce: 0 }, { hours: 12, ce: 12 }, { firstName: '' }].forEach((v) => {
        const m = message({ mark, daysLeft: mark === 'expired' ? -1 : mark === 'lapsed' ? -20 : Number(mark), ...v });
        const text = `${m.subject}\n${m.lines.join('\n')}\n${m.summary}`;
        assert(!/[—–]/.test(text), `${mark} has a dash`);
        assert(!/hurry|act now|last chance|don't miss|!!|undefined|NaN/i.test(text), `${mark}: ${text}`);
      });
    });
    assert.strictEqual(message({ firstName: '' }).lines[0], 'Hello,');
    assert(/renews? tomorrow|renewal tomorrow/.test(message({ mark: '7', daysLeft: 1 }).subject));
  });
  ok('the fee in the email is the fee the checkout charges', () => {
    const cents = Number(/const LICENSE_RENEWAL_CENTS = (\d+);/.exec(src)[1]);
    assert.strictEqual(cents, 59700);
    assert(/unit_amount: LICENSE_RENEWAL_CENTS/.test(src));
    assert(/feeDollars: LICENSE_RENEWAL_CENTS \/ 100/.test(grab('sendLicenseReminders')));
    assert(read('public/js/affiliate.js').includes(`$${cents / 100}`), 'the Renew button shows a different fee');
  });
  ok('the reminder and the checkout count hours and credits the same way', () => {
    const i = src.indexOf('exports.createRenewalCheckout');
    assert(/licenseYearProgress\(db, uid, cert\)/.test(src.slice(i, i + 2500)));
    assert(/licenseYearProgress\(db, uid, c\)/.test(grab('sendLicenseReminders')));
  });
  const sender = grab('sendLicenseReminders');
  ok('reminders are off until switched on, and a dry run sends nothing', () => {
    assert(/on: cfg\.licenseReminders === true/.test(sender));
    assert(/if \(!out\.on && !dryRun\) return out;/.test(sender));
    assert(sender.indexOf('if (!out.on && !dryRun) return out;') < sender.indexOf("collection('certifications')"));
    assert(/if \(dryRun\) \{ would\.push\([^)]*\); continue; \}/.test(sender));
    assert(sender.indexOf('if (dryRun) { would.push') < sender.indexOf('sendEmail('));
    assert(!/licenseReminders:\s*true/.test(/const CERT_CONFIG_DEFAULTS = \{([\s\S]*?)\n\};/.exec(src)[1]));
  });
  ok('a mark is claimed against the expiry date before anything is sent', () => {
    assert(sender.indexOf('runTransaction') < sender.indexOf('sendEmail('));
    assert(/ms\(cur\.licenseExpiresAt\) !== exp\) return false;/.test(sender));
    assert(/if \(prior\.includes\(due\.mark\)\) return false;/.test(sender));
    assert(/forExpiry: exp, sent: \[\.\.\.prior, due\.mark\]/.test(sender));
  });
  ok('reminders go out in business hours only', () => {
    assert(/clock\.minutes >= 9 \* 60 && clock\.minutes < 18 \* 60/.test(sender));
  });
  ok('only an admin can flip the switch', () => {
    const i = src.indexOf('exports.licenseReminderSettings');
    const body = src.slice(i, i + 900);
    assert(/isAdminCaller\(db, request\)/.test(body) && /permission-denied/.test(body));
    assert(/typeof want === 'boolean'/.test(body));
    assert(/licenseReminderSettings/.test(read('public/js/certification-admin.js')));
    assert(/id="reminders-body"/.test(read('public/certification-admin.html')));
  });
  ok('the tick runs the step', () => {
    assert(/step\('licenseReminders', sendLicenseReminders\(db, \{ dryRun \}\)\)/.test(src));
  });

  await Promise.all(pending);
  console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
})();
