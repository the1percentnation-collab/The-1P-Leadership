// Quiz and tracker lessons: the pure rules, shared by the course builder (which
// writes them) and the course player (which runs them). No Firebase, no DOM.
//
// A lesson built in the course builder could hold a video, written content, a
// workbook and a summary. Two things a course keeps needing had no home: a
// quick check that the lesson landed, and a way to practise a habit over days.
//
//   quiz     multiple choice, graded in the browser, with a pass mark. This is
//            a knowledge check. It is not the certification exam, which is
//            graded on the server and stays there.
//   tracker  a list of habits against a run of days, ticked off as done.
//
// Both are saved with the member's workbook answers (one key per lesson), so
// they follow the member to any device.

export const QUIZ_MAX_QUESTIONS = 40;
export const QUIZ_MAX_OPTIONS = 6;
export const QUIZ_DEFAULT_PASS = 70;
export const TRACKER_MAX_ITEMS = 12;
export const TRACKER_MAX_DAYS = 31;
export const TRACKER_DEFAULT_DAYS = 7;

const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

// ─── Quiz ─────────────────────────────────────────────────────────────────

/**
 * Turns what the owner types into quiz questions. One question per block,
 * blocks separated by a blank line:
 *
 *   What does the A in A.L.I.G.N. stand for?
 *   * Awareness
 *   - Action
 *   - Alignment
 *   > Awareness comes first: you cannot change what you have not named.
 *
 * The first line is the question, "*" marks the right answer, "-" a wrong
 * one, and an optional ">" line is shown after the member answers.
 * Returns { questions, problems }; problems are plain sentences for the owner.
 */
export function parseQuiz(text) {
  const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);
  const questions = [];
  const problems = [];
  blocks.slice(0, QUIZ_MAX_QUESTIONS).forEach((lines, i) => {
    const n = i + 1;
    const q = clip(lines[0].replace(/^\d+[.)]\s*/, ''), 400);
    const options = [];
    let answer = -1;
    let rights = 0;
    let explain = '';
    lines.slice(1).forEach((line) => {
      if (line.startsWith('>')) { explain = clip(line.slice(1), 600); return; }
      const m = /^([*\-•])\s*(.+)$/.exec(line);
      if (!m) return;
      if (options.length >= QUIZ_MAX_OPTIONS) return;
      if (m[1] === '*') { rights += 1; if (answer < 0) answer = options.length; }
      options.push(clip(m[2], 300));
    });
    if (/^[*\-•>]/.test(lines[0])) { problems.push(`Question ${n} starts with an answer line. Put the question on its own first line.`); return; }
    if (options.length < 2) { problems.push(`Question ${n} needs at least two answers, each on a line starting with * or -.`); return; }
    if (rights === 0) { problems.push(`Question ${n} has no correct answer. Start the right one with *.`); return; }
    if (rights > 1) { problems.push(`Question ${n} has ${rights} answers marked correct. Mark only one with *.`); return; }
    questions.push({ q, options, answer, explain: explain || null });
  });
  if (blocks.length > QUIZ_MAX_QUESTIONS) problems.push(`A quiz holds up to ${QUIZ_MAX_QUESTIONS} questions. The rest were left out.`);
  return { questions, problems };
}

/** The reverse of parseQuiz, so a saved quiz can be edited as text again. */
export function quizToText(quiz) {
  const qs = cleanQuiz(quiz);
  if (!qs) return '';
  return qs.questions.map((q) => [
    q.q,
    ...q.options.map((o, i) => `${i === q.answer ? '*' : '-'} ${o}`),
    ...(q.explain ? [`> ${q.explain}`] : [])
  ].join('\n')).join('\n\n');
}

export function cleanPassPct(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return QUIZ_DEFAULT_PASS;
  return Math.min(100, Math.max(1, n));
}

/** A stored quiz made safe to run, or null when there is nothing to run. */
export function cleanQuiz(quiz) {
  if (!quiz || typeof quiz !== 'object' || !Array.isArray(quiz.questions)) return null;
  const questions = quiz.questions.slice(0, QUIZ_MAX_QUESTIONS).map((q) => {
    if (!q || typeof q !== 'object') return null;
    const options = (Array.isArray(q.options) ? q.options : []).slice(0, QUIZ_MAX_OPTIONS).map((o) => clip(o, 300)).filter(Boolean);
    const answer = Number(q.answer);
    if (options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return null;
    const text = clip(q.q, 400);
    if (!text) return null;
    return { q: text, options, answer, explain: q.explain ? clip(q.explain, 600) : null };
  }).filter(Boolean);
  if (!questions.length) return null;
  return { questions, passPct: cleanPassPct(quiz.passPct), required: quiz.required === true };
}

/**
 * Marks a set of choices. `choices` is one option index per question, with
 * anything else counting as unanswered.
 */
export function gradeQuiz(quiz, choices) {
  const qz = cleanQuiz(quiz);
  if (!qz) return { total: 0, correct: 0, answered: 0, pct: 0, passed: false, complete: false, results: [] };
  const picks = Array.isArray(choices) ? choices : [];
  const results = qz.questions.map((q, i) => {
    const pick = Number.isInteger(picks[i]) && picks[i] >= 0 && picks[i] < q.options.length ? picks[i] : null;
    return { pick, right: pick === q.answer };
  });
  const total = qz.questions.length;
  const correct = results.filter((r) => r.right).length;
  const answered = results.filter((r) => r.pick !== null).length;
  const pct = Math.round((correct / total) * 100);
  return { total, correct, answered, pct, passed: pct >= qz.passPct, complete: answered === total, results };
}

/** What is saved for a member: their choices and the outcome of the last try. */
export function encodeQuizAttempt(quiz, choices) {
  const g = gradeQuiz(quiz, choices);
  return JSON.stringify({ c: g.results.map((r) => (r.pick === null ? -1 : r.pick)), pct: g.pct, passed: g.passed });
}

export function decodeQuizAttempt(raw) {
  try {
    const o = JSON.parse(String(raw || ''));
    if (!o || !Array.isArray(o.c)) return null;
    return { choices: o.c.map((n) => (Number.isInteger(n) && n >= 0 ? n : null)), pct: Number(o.pct) || 0, passed: o.passed === true };
  } catch (e) {
    return null;
  }
}

/** Has this member passed this quiz, going by what is saved? Re-marked, never trusted. */
export function quizPassed(quiz, raw) {
  const attempt = decodeQuizAttempt(raw);
  if (!attempt) return false;
  const g = gradeQuiz(quiz, attempt.choices);
  return g.complete && g.passed;
}

// ─── Tracker ──────────────────────────────────────────────────────────────

export function cleanDays(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return TRACKER_DEFAULT_DAYS;
  return Math.min(TRACKER_MAX_DAYS, n);
}

/** A stored tracker made safe to run, or null when it has no habits. */
export function cleanTracker(tracker) {
  if (!tracker || typeof tracker !== 'object') return null;
  const items = (Array.isArray(tracker.items) ? tracker.items : [])
    .map((s) => clip(s, 120)).filter(Boolean).slice(0, TRACKER_MAX_ITEMS);
  if (!items.length) return null;
  return {
    title: clip(tracker.title, 120) || null,
    intro: clip(tracker.intro, 400) || null,
    days: cleanDays(tracker.days),
    items
  };
}

/** Saved ticks are a list of "item:day" pairs. Out-of-range pairs are dropped. */
export function decodeTicks(raw, tracker) {
  const t = cleanTracker(tracker);
  const set = new Set();
  if (!t) return set;
  String(raw || '').split(',').forEach((pair) => {
    const m = /^(\d+):(\d+)$/.exec(pair.trim());
    if (!m) return;
    const item = Number(m[1]);
    const day = Number(m[2]);
    if (item < t.items.length && day < t.days) set.add(`${item}:${day}`);
  });
  return set;
}

export function encodeTicks(set) {
  return Array.from(set || []).sort((a, b) => {
    const [ai, ad] = a.split(':').map(Number);
    const [bi, bd] = b.split(':').map(Number);
    return ai - bi || ad - bd;
  }).join(',');
}

export function toggleTick(raw, tracker, item, day) {
  const set = decodeTicks(raw, tracker);
  const key = `${item}:${day}`;
  if (set.has(key)) set.delete(key); else set.add(key);
  return encodeTicks(decodeTicks(encodeTicks(set), tracker));
}

/** How far through the tracker a member is. */
export function trackerProgress(raw, tracker) {
  const t = cleanTracker(tracker);
  if (!t) return { done: 0, total: 0, pct: 0, perItem: [], fullDays: 0 };
  const set = decodeTicks(raw, t);
  const total = t.items.length * t.days;
  const perItem = t.items.map((_, i) => {
    let n = 0;
    for (let d = 0; d < t.days; d++) if (set.has(`${i}:${d}`)) n += 1;
    return n;
  });
  let fullDays = 0;
  for (let d = 0; d < t.days; d++) {
    if (t.items.every((_, i) => set.has(`${i}:${d}`))) fullDays += 1;
  }
  return { done: set.size, total, pct: total ? Math.round((set.size / total) * 100) : 0, perItem, fullDays };
}

export const quizAnswerKey = (moduleId) => `qz_m${moduleId}`;
export const trackerAnswerKey = (moduleId) => `tr_m${moduleId}`;
