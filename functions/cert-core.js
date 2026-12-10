// Certification rules that more than one place has to agree on.
//
// The recorded-session review runs through two doors (the admin page's
// reviewCapstone callable and the edit connector's review_capstone tool),
// and a pass decided differently in each would make the credential mean two
// things. The rules live here, pure and dependency-free, so both doors, the
// status call and the tests read the same ones.

const CRITERIA = ['presence', 'questions', 'structure', 'nonAdvising'];

const CRITERION_LABELS = {
  presence: 'Presence and Listening',
  questions: 'Question Quality',
  structure: 'Session Structure',
  nonAdvising: 'Non-Advising'
};

// The pass rule from docs/1p-clc-rubric.md: at least 3 on every criterion and
// 14 or more out of 20. Both numbers can be changed without a deploy through
// config/certification (capstoneMinEach, capstoneMinTotal).
const PASS_RULE_DEFAULTS = { capstoneMinEach: 3, capstoneMinTotal: 14 };

function passRule(cfg) {
  const c = cfg || {};
  const num = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };
  return {
    minEach: num(c.capstoneMinEach, PASS_RULE_DEFAULTS.capstoneMinEach, 0, 5),
    minTotal: num(c.capstoneMinTotal, PASS_RULE_DEFAULTS.capstoneMinTotal, 0, 20)
  };
}

/** Scores as sent, reduced to the four criteria and clamped to 0..5. */
function cleanScores(scores) {
  const out = {};
  const src = scores || {};
  CRITERIA.forEach((k) => {
    if (src[k] === '' || src[k] == null) return;
    const v = Number(src[k]);
    if (Number.isFinite(v)) out[k] = Math.max(0, Math.min(5, v));
  });
  return out;
}

/**
 * Does a set of rubric scores meet the pass rule?
 *
 *   { complete, total, passes, reasons }
 *
 * `complete` is false until all four criteria carry a score. `reasons` says,
 * in words a reviewer can act on, exactly what stands between these scores
 * and a pass; it is empty when they pass.
 */
function capstoneVerdict(scores, rule) {
  const r = rule || passRule();
  const s = cleanScores(scores);
  const missing = CRITERIA.filter((k) => !(k in s));
  const total = CRITERIA.reduce((sum, k) => sum + (s[k] || 0), 0);
  const reasons = [];
  if (missing.length) {
    reasons.push(`No score yet for ${missing.map((k) => CRITERION_LABELS[k]).join(', ')}.`);
  }
  const low = CRITERIA.filter((k) => k in s && s[k] < r.minEach);
  if (low.length) {
    reasons.push(`${low.map((k) => `${CRITERION_LABELS[k]} is ${s[k]}`).join('; ')}. Each criterion needs at least ${r.minEach}.`);
  }
  if (!missing.length && total < r.minTotal) {
    reasons.push(`The total is ${total} of 20. A pass needs ${r.minTotal} or more.`);
  }
  return { complete: !missing.length, total, passes: reasons.length === 0, reasons };
}

/**
 * Has a member finished the course itself?
 *
 * `modules` is every lesson of the course, drafts included: [{ id, published }].
 * `completedIds` is the set of lesson ids the member has completed. A course
 * with a lesson still in draft is not finishable yet, so nobody is complete.
 */
function moduleCompletion(modules, completedIds) {
  const list = Array.isArray(modules) ? modules : [];
  const have = completedIds instanceof Set ? completedIds : new Set(completedIds || []);
  const total = list.length;
  const drafts = list.filter((m) => m && m.published === false).length;
  const done = list.filter((m) => m && have.has(String(m.id))).length;
  return { total, drafts, done, complete: total > 0 && drafts === 0 && done === total };
}

/**
 * Where an annual license stands at `nowMs`.
 *   'active'  — not yet expired
 *   'grace'   — expired, still inside the grace window
 *   'lapsed'  — expired and past the grace window
 *   'none'    — no expiry on record
 */
function licenseStanding(expiresAtMs, nowMs, graceDays) {
  const exp = Number(expiresAtMs);
  if (!Number.isFinite(exp) || exp <= 0) return 'none';
  const now = Number(nowMs) || Date.now();
  if (now < exp) return 'active';
  const grace = Math.max(0, Number(graceDays) || 0) * 24 * 60 * 60 * 1000;
  return now < exp + grace ? 'grace' : 'lapsed';
}

/**
 * Which course a recorded-session submission belongs to. Submissions made
 * before the Leader Coach course had its own review carry no courseSlug and
 * are all Life Coach sessions.
 */
function capstoneCourse(data) {
  const slug = String((data && data.courseSlug) || '').trim();
  return slug || '1p-clc';
}

module.exports = {
  capstoneCourse,
  CRITERIA,
  CRITERION_LABELS,
  PASS_RULE_DEFAULTS,
  passRule,
  cleanScores,
  capstoneVerdict,
  moduleCompletion,
  licenseStanding
};
