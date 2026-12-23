// The free assessment library: every data file is publishable, the scoring
// math is right, and the server's allowlist matches the library.
//
// Run: node tests/assessments.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { loadPure } from './_load-pure.mjs';

const {
  validateAssessment, scoreAssessment, bandFor, headlineFor, buildReport, levelFor, nextBand, blendFor, driversFor, suggestEmail,
  readingOf, levelLabelFor, toneFor, howToRead, resultFromSaved, resultLabel, scaleFor, answerLabel, gapsFor,
  isPriorityLead, segmentFor, cleanProfile, CATEGORIES
} = await loadPure('assessment-core.js');
const { ASSESSMENTS, getAssessment } = await loadPure('assessments-data.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

const all = (def, v) => Object.fromEntries(def.questions.map((_, i) => [i, v]));

console.log('assessments — the free library');

// ── The library ──────────────────────────────────────────────────────────

ok('every assessment passes validation', () => {
  const errs = ASSESSMENTS.flatMap((a) => validateAssessment(a));
  assert.deepStrictEqual(errs, []);
});

ok('the Alignment Assessment scores the six areas the audit scorecard rates', () => {
  // scorecard-core.js takes its areas from team-alignment, so a result can
  // be read straight onto the one-page scorecard.
  const keys = (slug) => getAssessment(slug).dimensions.map((d) => [d.key, d.label]);
  assert.deepStrictEqual(keys('alignment-assessment'), keys('team-alignment'));
  assert.strictEqual(getAssessment('alignment-assessment').cta.href, '/book-a-call');
});

ok('slugs are unique and every data file is registered', () => {
  const slugs = ASSESSMENTS.map((a) => a.slug);
  assert.strictEqual(new Set(slugs).size, slugs.length);
  const files = fs.readdirSync(new URL('../public/js/assessments/', import.meta.url))
    .filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, '')).sort();
  assert.deepStrictEqual(files, slugs.slice().sort());
});

ok('every related link points at a real assessment', () => {
  for (const a of ASSESSMENTS) for (const r of a.related || []) assert.ok(getAssessment(r), `${a.slug} → ${r}`);
});

ok('every category has at least one assessment', () => {
  for (const c of CATEGORIES) assert.ok(ASSESSMENTS.some((a) => a.category === c.key), c.key);
});

ok('the flagship Alignment Scorecard leads the library', () => {
  assert.strictEqual(ASSESSMENTS[0].slug, 'alignment-scorecard');
  assert.ok(ASSESSMENTS[0].featured);
});

ok('the server allowlist matches the library: slug, title and category', () => {
  const src = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const block = src.match(/const ASSESSMENT_SLUGS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'ASSESSMENT_SLUGS not found in functions/index.js');
  const server = {};
  for (const m of block[1].matchAll(/'([a-z0-9-]+)':\s*\{\s*title:\s*'((?:[^'\\]|\\.)*)',\s*category:\s*'([a-z]+)'\s*\}/g)) {
    server[m[1]] = { title: m[2].replace(/\\'/g, "'"), category: m[3] };
  }
  const client = Object.fromEntries(ASSESSMENTS.map((a) => [a.slug, { title: a.title, category: a.category }]));
  assert.deepStrictEqual(server, client);
});

ok('the server knows a label for every category', () => {
  const src = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const block = src.match(/const ASSESSMENT_CATEGORY_LABELS = \{([\s\S]*?)\};/)[1];
  for (const c of CATEGORIES) assert.ok(new RegExp(`\\b${c.key}:`).test(block), c.key);
});

ok('/assessments/<slug> is served by the runner page', () => {
  const hosting = JSON.parse(fs.readFileSync(new URL('../firebase.json', import.meta.url), 'utf8')).hosting;
  const r = hosting.rewrites.find((x) => x.source === '/assessments/**');
  assert.ok(r, 'rewrite missing');
  assert.strictEqual(r.destination, '/assessment.html');
  assert.ok(fs.existsSync(new URL('../public/assessment.html', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../public/assessments.html', import.meta.url)));
});

// ── Scoring ──────────────────────────────────────────────────────────────

const def = {
  slug: 't', mode: 'score',
  dimensions: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }],
  questions: [
    { dim: 'a', text: '1' }, { dim: 'a', text: '2', reverse: true },
    { dim: 'b', text: '3' }, { dim: 'b', text: '4' }
  ],
  bands: [{ min: 0, label: 'Low' }, { min: 50, label: 'Mid' }, { min: 75, label: 'High' }]
};

ok('all 5s on plain questions and 1s on reversed ones is 100', () => {
  const r = scoreAssessment(def, { 0: 5, 1: 1, 2: 5, 3: 5 });
  assert.strictEqual(r.overall, 100);
  assert.strictEqual(r.band.label, 'High');
  assert.ok(r.complete);
});

ok('reversed questions count against when agreed with', () => {
  const r = scoreAssessment(def, { 0: 5, 1: 5, 2: 5, 3: 5 });
  assert.strictEqual(r.dims.find((d) => d.key === 'a').score, 50);
  assert.strictEqual(r.lowest, 'a');
  assert.strictEqual(r.highest, 'b');
});

ok('neutral everywhere is 50, the middle band', () => {
  const r = scoreAssessment(def, all(def, 3));
  assert.strictEqual(r.overall, 50);
  assert.strictEqual(r.band.label, 'Mid');
});

ok('unanswered questions are skipped, not scored as zero', () => {
  const r = scoreAssessment(def, { 0: 5, 2: 5 });
  assert.strictEqual(r.overall, 100);
  assert.strictEqual(r.complete, false);
});

ok('out-of-range answers are ignored', () => {
  const r = scoreAssessment(def, { 0: 9, 1: 0, 2: 'x', 3: 1 });
  assert.strictEqual(r.dims.find((d) => d.key === 'a').answered, 0);
  assert.strictEqual(r.overall, 0);
});

ok('bands pick the highest min at or below the score', () => {
  assert.strictEqual(bandFor(def, 0).label, 'Low');
  assert.strictEqual(bandFor(def, 49).label, 'Low');
  assert.strictEqual(bandFor(def, 74).label, 'Mid');
  assert.strictEqual(bandFor(def, 100).label, 'High');
});

ok('profile mode: the highest dimension is the result', () => {
  const p = Object.assign({}, def, {
    mode: 'profile', bands: undefined,
    dimensions: [{ key: 'a', label: 'A', headline: 'You are A' }, { key: 'b', label: 'B', headline: 'You are B' }],
    questions: [{ dim: 'a', text: '1' }, { dim: 'b', text: '2' }]
  });
  assert.strictEqual(scoreAssessment(p, { 0: 2, 1: 5 }).profileType, 'b');
  assert.strictEqual(scoreAssessment(p, { 0: 5, 1: 2 }).profileType, 'a');
  assert.strictEqual(headlineFor(p, scoreAssessment(p, { 0: 2, 1: 5 })), 'You are B');
  assert.strictEqual(scoreAssessment(p, { 0: 2, 1: 5 }).band, null);
});

ok('profile mode: a tie goes to the type answered with more conviction, not the first listed', () => {
  const p = {
    slug: 't', mode: 'profile',
    dimensions: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }],
    questions: [{ dim: 'a', text: '1' }, { dim: 'a', text: '2' }, { dim: 'b', text: '3' }, { dim: 'b', text: '4' }, { dim: 'c', text: '5' }, { dim: 'c', text: '6' }]
  };
  // a and b both average 4; b got a "strongly agree".
  const r = scoreAssessment(p, { 0: 4, 1: 4, 2: 5, 3: 3, 4: 1, 5: 1 });
  assert.strictEqual(r.dims[0].score, r.dims[1].score);
  assert.strictEqual(r.profileType, 'b');
  assert.strictEqual(r.highest, 'b');
});

ok('profile mode: ties are stable for the same answers and favor no type', () => {
  let x = 5;
  const next = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
  const bell = () => (next() + next() + next()) / 3;
  for (const a of ASSESSMENTS.filter((d) => d.mode === 'profile')) {
    const wins = Object.fromEntries(a.dimensions.map((d) => [d.key, 0]));
    const N = 20000;
    let ties = 0;
    for (let n = 0; n < N; n++) {
      // A person has a baseline and a lean toward each type, with no type
      // favored, so every type should come out about as often as any other.
      const base = 2 + bell() * 2;
      const lean = Object.fromEntries(a.dimensions.map((d) => [d.key, (bell() - 0.5) * 2]));
      const answers = Object.fromEntries(a.questions.map((q, i) => [i, Math.max(1, Math.min(5, Math.round(base + lean[q.dim] + (bell() - 0.5) * 2.4)))]));
      const r = scoreAssessment(a, answers);
      assert.strictEqual(scoreAssessment(a, Object.assign({}, answers)).profileType, r.profileType, 'stable');
      const top = Math.max(...r.dims.map((d) => d.score));
      assert.strictEqual(r.dims.find((d) => d.key === r.profileType).score, top, 'the result is always a top score');
      if (r.dims.filter((d) => d.score === top).length > 1) ties++;
      wins[r.profileType]++;
    }
    assert.ok(ties > N / 10, a.slug + ' ties are common enough to matter');
    const even = 1 / a.dimensions.length;
    for (const [k, w] of Object.entries(wins)) {
      assert.ok(Math.abs(w / N - even) < 0.03, `${a.slug}: ${k} is the result ${(w / N * 100).toFixed(1)}% of the time, even is ${(even * 100).toFixed(0)}%`);
    }
  }
});

ok('every real assessment scores 0 and 100 at the extremes', () => {
  for (const a of ASSESSMENTS) {
    const best = Object.fromEntries(a.questions.map((q, i) => [i, q.reverse ? 1 : 5]));
    const worst = Object.fromEntries(a.questions.map((q, i) => [i, q.reverse ? 5 : 1]));
    assert.strictEqual(scoreAssessment(a, best).overall, 100, a.slug);
    assert.strictEqual(scoreAssessment(a, worst).overall, 0, a.slug);
    assert.ok(headlineFor(a, scoreAssessment(a, best)), a.slug + ' has a headline');
  }
});

// ── The report ───────────────────────────────────────────────────────────

ok('the saved label is the headline the report shows, for every answer pattern', () => {
  let x = 7;
  const next = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
  for (const a of ASSESSMENTS) {
    for (let n = 0; n < 300; n++) {
      // Skewed low as often as high, so "nothing has a strong hold" comes up.
      const lean = next() * 3;
      const answers = Object.fromEntries(a.questions.map((_, i) => [i, Math.max(1, Math.min(5, 1 + Math.floor(lean + next() * 3)))]));
      const r = scoreAssessment(a, answers);
      const label = resultLabel(a, r);
      assert.ok(label && label.length <= 80, `${a.slug} label fits the server's 80 characters`);
      assert.strictEqual(label, buildReport(a, r, answers).headline, a.slug);
      assert.ok(buildReport(a, r).oneLine.length <= 200, `${a.slug} one-line fits the server's 200 characters`);
    }
  }
  const lb = getAssessment('limiting-beliefs');
  assert.strictEqual(resultLabel(lb, scoreAssessment(lb, all(lb, 1))), lb.clearHeadline);
});

ok('a result reopened from the portal reads the same as the one first shown', () => {
  let x = 11;
  const next = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
  const view = (rep) => JSON.stringify([rep.headline, rep.summary, rep.oneLine, rep.focus && rep.focus.key, rep.strength && rep.strength.key,
    rep.secondary && rep.secondary.key, rep.plan, rep.areas.map((y) => [y.key, y.score, y.level]), rep.blend]);
  for (const a of ASSESSMENTS) {
    for (let n = 0; n < 300; n++) {
      // Few distinct values, so ties between types are common.
      const answers = Object.fromEntries(a.questions.map((_, i) => [i, 3 + Math.floor(next() * 2)]));
      const r = scoreAssessment(a, answers);
      const dims = Object.fromEntries(r.dims.map((d) => [d.key, d.score]));
      const back = resultFromSaved(a, { score: r.overall, dims, highest: r.highest, lowest: r.lowest });
      assert.strictEqual(back.profileType, r.profileType, a.slug);
      assert.strictEqual(view(buildReport(a, back)), view(buildReport(a, r)), a.slug);
    }
  }
  // A saved pick that is no longer a top score is not trusted.
  const ls = getAssessment('leadership-style');
  const back = resultFromSaved(ls, { score: 50, dims: { visionary: 40, builder: 80, coach: 50, driver: 30 }, highest: 'driver' });
  assert.strictEqual(back.profileType, 'builder');
});

ok('the server skips a repeat of the same sitting and keeps type results unscored in email and CRM', () => {
  const src = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const rec = src.slice(src.indexOf('async function recordAssessment('), src.indexOf('function assessmentResultsEmail('));
  assert.ok(/duplicate: true/.test(rec) && rec.indexOf('duplicate: true') < rec.indexOf('resultRef.set('), 'repeat is caught before the write');
  assert.ok(/const scored = result\.mode !== 'profile'/.test(rec), 'CRM leaves the number off a type result');
  assert.ok(/score: result\.mode !== 'profile'/.test(src), 'email leaves the number off a type result');
});

ok('area levels cut at 50 and 75, like the bands', () => {
  assert.strictEqual(levelFor(0).key, 'low');
  assert.strictEqual(levelFor(49).key, 'low');
  assert.strictEqual(levelFor(50).key, 'mid');
  assert.strictEqual(levelFor(74).key, 'mid');
  assert.strictEqual(levelFor(75).key, 'high');
});

ok('score report: strength is the top area, focus the lowest, both named in one line', () => {
  const a = getAssessment('alignment-scorecard');
  const answers = Object.fromEntries(a.questions.map((q, i) => {
    const want = q.dim === 'leadership' ? 5 : q.dim === 'growth' ? 1 : 3;
    return [i, q.reverse ? 6 - want : want];
  }));
  const rep = buildReport(a, scoreAssessment(a, answers));
  assert.strictEqual(rep.strength.key, 'leadership');
  assert.strictEqual(rep.strength.level, 'high');
  assert.strictEqual(rep.focus.key, 'growth');
  assert.strictEqual(rep.focus.level, 'low');
  assert.ok(rep.oneLine.includes('Leadership (100)') && rep.oneLine.includes('Growth (0)'), rep.oneLine);
  assert.strictEqual(rep.focus.meaning, a.dimensions.find((d) => d.key === 'growth').levels.low);
});

ok('the 30-day plan is three weeks on the focus area, then the next weakest', () => {
  const a = getAssessment('alignment-scorecard');
  const answers = Object.fromEntries(a.questions.map((q, i) => {
    const want = { growth: 1, identity: 2, awareness: 3, navigation: 4, leadership: 5 }[q.dim];
    return [i, q.reverse ? 6 - want : want];
  }));
  const rep = buildReport(a, scoreAssessment(a, answers));
  assert.deepStrictEqual(rep.plan.map((p) => p.area), ['Growth', 'Growth', 'Growth', 'Identity']);
  const growth = a.dimensions.find((d) => d.key === 'growth');
  assert.deepStrictEqual(rep.plan.slice(0, 3).map((p) => p.action), growth.actions);
});

ok('even scores still produce a readable line and a full plan', () => {
  const a = getAssessment('alignment-scorecard');
  const rep = buildReport(a, scoreAssessment(a, all(a, 3)));
  assert.ok(/even/.test(rep.oneLine), rep.oneLine);
  assert.strictEqual(rep.plan.length, 4);
  assert.ok(rep.plan.every((p) => p.action));
});

ok('profile report: focus is the type, secondary the runner-up, plan ends on the runner-up', () => {
  for (const a of ASSESSMENTS.filter((x) => x.mode === 'profile')) {
    const second = a.dimensions[1].key;
    const answers = Object.fromEntries(a.questions.map((q, i) => [i, q.dim === second ? 5 : q.dim === a.dimensions[0].key ? 4 : 1]));
    const rep = buildReport(a, scoreAssessment(a, answers));
    assert.strictEqual(rep.focus.key, second, a.slug);
    assert.strictEqual(rep.secondary.key, a.dimensions[0].key, a.slug);
    assert.strictEqual(rep.plan[3].area, rep.secondary.label, a.slug);
    assert.ok(rep.headline && rep.summary && rep.oneLine, a.slug);
  }
});

ok('every assessment builds a complete report at every level', () => {
  for (const a of ASSESSMENTS) for (const v of [1, 3, 5]) {
    const rep = buildReport(a, scoreAssessment(a, all(a, v)));
    assert.ok(rep.headline && rep.summary && rep.oneLine, a.slug);
    assert.strictEqual(rep.plan.length, 4, a.slug);
    for (const ar of rep.areas) assert.ok(ar.meaning && ar.why && ar.reflect && ar.actions.length === 3, `${a.slug}/${ar.key}`);
  }
});

ok('next band: points to the next level, null at the top', () => {
  assert.deepStrictEqual(nextBand(def, 38), { band: def.bands[1], pointsAway: 12 });
  assert.strictEqual(nextBand(def, 74).pointsAway, 1);
  assert.strictEqual(nextBand(def, 80), null);
  assert.strictEqual(nextBand({ mode: 'profile' }, 10), null);
});

ok('blend: whole percents that add to 100, strongest first', () => {
  for (const a of ASSESSMENTS.filter((x) => x.mode === 'profile')) {
    const r = scoreAssessment(a, Object.fromEntries(a.questions.map((q, i) => [i, (i % 5) + 1])));
    const b = blendFor(r);
    assert.strictEqual(b.reduce((s, x) => s + x.pct, 0), 100, a.slug);
    for (let i = 1; i < b.length; i++) assert.ok(b[i - 1].pct >= b[i].pct, a.slug);
  }
  const zero = blendFor({ dims: [{ key: 'a', label: 'A', score: 0, answered: 1 }, { key: 'b', label: 'B', score: 0, answered: 1 }] });
  assert.deepStrictEqual(zero.map((x) => x.pct), [50, 50]);
});

ok('drivers: lifts and drags judged by effect, reverse-scored included, two each at most', () => {
  const d = driversFor(def, { 0: 5, 1: 5 }, 'a');
  assert.deepStrictEqual(d.lifts, [{ text: '1', answer: 'Strongly agree' }]);
  assert.deepStrictEqual(d.drags, [{ text: '2', answer: 'Strongly agree' }]);
  assert.deepStrictEqual(driversFor(def, { 0: 3, 1: 3 }, 'a'), { lifts: [], drags: [] });
  const a = getAssessment('alignment-scorecard');
  const dr = driversFor(a, all(a, 1), 'awareness');
  assert.ok(dr.lifts.length <= 2 && dr.drags.length <= 2);
  assert.ok(dr.lifts.length && dr.drags.length, 'awareness has a reversed item, so all-1s yields both');
});

ok('the report carries drivers only when answers are given', () => {
  const a = getAssessment('burnout-check');
  const r = scoreAssessment(a, all(a, 2));
  assert.ok(buildReport(a, r, all(a, 2)).areas.every((x) => x.drivers));
  assert.ok(buildReport(a, r).areas.every((x) => x.drivers === null));
});

ok('email typos on common providers are caught, real domains left alone', () => {
  assert.strictEqual(suggestEmail('a@gmial.com'), 'a@gmail.com');
  assert.strictEqual(suggestEmail('A@Gmail.con'), 'a@gmail.com');
  assert.strictEqual(suggestEmail('a@iclod.com'), 'a@icloud.com');
  assert.strictEqual(suggestEmail('a@gmail.com'), null);
  assert.strictEqual(suggestEmail('a@icloud.com'), null);
  assert.strictEqual(suggestEmail('a@the1pnation.com'), null);
  assert.strictEqual(suggestEmail('not an email'), null);
});

ok('labels and colors follow what a high score means', () => {
  const lb = getAssessment('limiting-beliefs');
  const ls = getAssessment('leadership-style');
  const al = getAssessment('alignment-scorecard');
  assert.strictEqual(readingOf(lb), 'lower-better');
  assert.strictEqual(readingOf(ls), 'profile');
  assert.strictEqual(readingOf(al), 'score');
  assert.deepStrictEqual(['low', 'high'].map((k) => [levelLabelFor(lb, k), toneFor(lb, k)]), [['Barely there', 'good'], ['Strong hold', 'watch']]);
  assert.deepStrictEqual(['low', 'high'].map((k) => [levelLabelFor(al, k), toneFor(al, k)]), [['Needs focus', 'watch'], ['Strong', 'good']]);
  assert.deepStrictEqual(['low', 'high'].map((k) => toneFor(ls, k)), ['n1', 'n3']);
  assert.ok(/Lower is better/.test(howToRead(lb)) && /No type is better/.test(howToRead(ls)));
});

ok('limiting beliefs: when nothing scores high, the result says so plainly', () => {
  const lb = getAssessment('limiting-beliefs');
  const low = buildReport(lb, scoreAssessment(lb, Object.fromEntries(lb.questions.map((q, i) => [i, q.dim === 'comfortZone' ? 2 : 1]))));
  assert.strictEqual(low.clear, true);
  assert.strictEqual(low.headline, lb.clearHeadline);
  assert.strictEqual(low.summary, lb.clearSummary);
  assert.ok(/Comfort Zone shows up most/.test(low.oneLine), low.oneLine);
  assert.strictEqual(low.focus.tone, 'good');
  const high = buildReport(lb, scoreAssessment(lb, Object.fromEntries(lb.questions.map((q, i) => [i, q.dim === 'comfortZone' ? 5 : 1]))));
  assert.strictEqual(high.clear, false);
  assert.ok(/Comfort Zone/.test(high.headline), high.headline);
  assert.strictEqual(high.focus.levelLabel, 'Strong hold');
  assert.strictEqual(high.focus.tone, 'watch');
});

// ── Audits: an assessment's own answers, and its findings ────────────────

ok('an assessment without its own scale answers on the agreement scale', () => {
  const a = getAssessment('burnout-check');
  assert.deepStrictEqual(scaleFor(a).map((o) => o.value), [1, 2, 3, 4, 5]);
  assert.strictEqual(answerLabel(a, 4), 'Agree');
  assert.strictEqual(gapsFor(a, all(a, 1)), null);
  assert.strictEqual(buildReport(a, scoreAssessment(a, all(a, 1)), all(a, 1)).gaps, null);
});

ok('a custom scale is checked: 3 to 5 choices, values 1 to 5 with both ends, no reverse questions', () => {
  const fa = getAssessment('financial-audit');
  const errs = (over) => validateAssessment(Object.assign({}, fa, over)).join(' | ');
  assert.strictEqual(errs({}), '');
  assert.ok(/3 to 5 choices/.test(errs({ scale: [{ value: 5, label: 'Yes' }, { value: 1, label: 'No' }] })));
  assert.ok(/must include 1 and 5/.test(errs({ scale: [{ value: 4, label: 'Yes' }, { value: 3, label: 'Maybe' }, { value: 1, label: 'No' }] })));
  assert.ok(/must be different/.test(errs({ scale: [{ value: 5, label: 'Yes' }, { value: 1, label: 'Maybe' }, { value: 1, label: 'No' }] })));
  assert.ok(/whole numbers/.test(errs({ scale: [{ value: 5, label: 'Yes' }, { value: 2.5, label: 'Maybe' }, { value: 1, label: 'No' }] })));
  assert.ok(/40 chars/.test(errs({ scale: [{ value: 5, label: 'Yes' }, { value: 3, label: '' }, { value: 1, label: 'No' }] })));
  assert.ok(/reverse/.test(errs({ questions: fa.questions.map((q, i) => (i ? q : Object.assign({ reverse: true }, q))) })));
  assert.ok(/audit is only true/.test(errs({ audit: 'yes' })));
  assert.ok(/audit is only true/.test(validateAssessment(Object.assign({}, getAssessment('leadership-style'), { audit: true })).join(' | ')));
});

ok('the financial audit asks questions, offers proof down to no, and covers the six areas', () => {
  const fa = getAssessment('financial-audit');
  assert.strictEqual(fa.category, 'money');
  assert.ok(fa.audit && fa.disclaimer);
  assert.deepStrictEqual(fa.dimensions.map((d) => d.key), ['cashFlow', 'reserves', 'income', 'family', 'retirement', 'documents']);
  assert.deepStrictEqual(fa.scale.map((o) => o.value), [5, 3, 2, 1]);
  assert.ok(fa.questions.every((q) => /\?$/.test(q.text)), 'every item is a question');
  assert.strictEqual(answerLabel(fa, 3), 'I think so');
  assert.strictEqual(answerLabel(fa, 4), '', 'a value the scale does not offer has no words');
});

ok('audit findings: everything short of proof is listed, in order, under its area', () => {
  const fa = getAssessment('financial-audit');
  // Proof on cash flow, "I think so" on family, "No" everywhere else.
  const answers = Object.fromEntries(fa.questions.map((q, i) => [i, q.dim === 'cashFlow' ? 5 : q.dim === 'family' ? 3 : 1]));
  const g = gapsFor(fa, answers);
  const n = (k) => fa.questions.filter((q) => q.dim === k).length;
  assert.strictEqual(g.total, fa.questions.length);
  assert.strictEqual(g.open, fa.questions.length - n('cashFlow'));
  assert.deepStrictEqual(g.areas.map((a) => a.key), ['reserves', 'income', 'family', 'retirement', 'documents']);
  assert.deepStrictEqual(g.tally, [
    { label: 'I think so', value: 3, count: n('family') },
    { label: 'No', value: 1, count: g.open - n('family') }
  ]);
  const fam = g.areas.find((a) => a.key === 'family');
  assert.strictEqual(fam.total, n('family'));
  assert.deepStrictEqual(fam.items.map((x) => x.text), fa.questions.filter((q) => q.dim === 'family').map((q) => q.text));
  assert.ok(fam.items.every((x) => x.answer === 'I think so' && x.value === 3));
  assert.deepStrictEqual(buildReport(fa, scoreAssessment(fa, answers), answers).gaps, g);
  assert.strictEqual(buildReport(fa, scoreAssessment(fa, answers)).gaps, null, 'no answers, no list');
});

ok('audit: "I think so" to everything is the middle band with every question still open', () => {
  const fa = getAssessment('financial-audit');
  const r = scoreAssessment(fa, all(fa, 3));
  assert.strictEqual(r.overall, 50);
  assert.strictEqual(r.band.label, 'Partly Covered');
  assert.strictEqual(gapsFor(fa, all(fa, 3)).open, fa.questions.length);
  const proven = gapsFor(fa, all(fa, 5));
  assert.strictEqual(proven.open, 0);
  assert.deepStrictEqual([proven.tally, proven.areas], [[], []]);
  assert.strictEqual(scoreAssessment(fa, all(fa, 5)).band.label, 'Prepared');
  assert.strictEqual(scoreAssessment(fa, all(fa, 1)).band.label, 'Exposed');
  assert.strictEqual(gapsFor(fa, {}), null, 'nothing answered, nothing to list');
});

ok('audit: the answers behind an area are quoted in the audit\'s own words', () => {
  const fa = getAssessment('financial-audit');
  const d = driversFor(fa, Object.fromEntries(fa.questions.map((_, i) => [i, i % 2 ? 5 : 1])), 'family');
  assert.ok(d.lifts.length && d.lifts.every((x) => x.answer === 'Yes, and I could prove it today'));
  assert.ok(d.drags.length && d.drags.every((x) => x.answer === 'No'));
});

// ── Segmenting ───────────────────────────────────────────────────────────

ok('leaders of 11+ people are priority leads, whatever their role', () => {
  assert.strictEqual(isPriorityLead({ role: 'manager', teamSize: '11-50' }), true);
  assert.strictEqual(isPriorityLead({ role: 'professional', teamSize: '51+' }), true);
});

ok('people who run an organization with any team are priority leads', () => {
  assert.strictEqual(isPriorityLead({ role: 'pastor', teamSize: '1-10' }), true);
  assert.strictEqual(isPriorityLead({ role: 'executive', teamSize: '1-10' }), true);
  assert.strictEqual(isPriorityLead({ role: 'manager', teamSize: '1-10' }), false);
  assert.strictEqual(isPriorityLead({ role: 'executive', teamSize: '0' }), false);
});

ok('unknown profile answers are dropped', () => {
  assert.deepStrictEqual(cleanProfile({ role: 'admin', teamSize: '9000' }), { role: null, teamSize: null });
  assert.strictEqual(isPriorityLead({ role: 'admin', teamSize: '9000' }), false);
  assert.strictEqual(segmentFor({}), 'individual');
  assert.strictEqual(segmentFor({ teamSize: '1-10' }), 'leader');
});

ok('the server mirrors the priority rule', () => {
  const src = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const body = src.match(/function isPriorityAssessmentLead\(role, teamSize\) \{([\s\S]*?)\n\}/)[1];
  const server = new Function('role', 'teamSize', body);
  const roles = ['professional', 'owner', 'manager', 'executive', 'sales', 'pastor', 'nonprofit', 'student'];
  for (const role of roles) for (const teamSize of ['0', '1-10', '11-50', '51+']) {
    assert.strictEqual(server(role, teamSize), isPriorityLead({ role, teamSize }), `${role}/${teamSize}`);
  }
});

console.log(`\n${passed} checks passed.`);
