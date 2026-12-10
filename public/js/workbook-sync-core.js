// Merging workbook answers between this browser and the member's account.
//
// Workbook answers used to live only in the browser they were typed in, so a
// member who did the exercises on a phone opened the course on a laptop to
// empty boxes, and clearing the browser lost them for good. They are now also
// kept on the account. Two copies means deciding which one wins, and that is
// all this file does. It is pure (no Firebase, no storage) so it can be
// tested directly.
//
// A copy is { answers: { key: text }, at: { key: millis } }. `at` is when
// each answer was last typed. Answers saved before this existed have no time
// and count as the oldest possible.

const MAX_KEYS = 400;
const MAX_CHARS = 8000;

function clean(copy) {
  const src = copy && typeof copy === 'object' ? copy : {};
  const answers = src.answers && typeof src.answers === 'object' ? src.answers : {};
  const at = src.at && typeof src.at === 'object' ? src.at : {};
  const out = { answers: {}, at: {} };
  Object.keys(answers).slice(0, MAX_KEYS).forEach((k) => {
    if (typeof answers[k] !== 'string') return;
    out.answers[k] = answers[k].slice(0, MAX_CHARS);
    const t = Number(at[k]);
    out.at[k] = Number.isFinite(t) && t > 0 ? t : 0;
  });
  return out;
}

/**
 * One copy out of two. For each answer the most recently typed wins. When
 * neither has a time (or they tie), an answer beats an empty box, and if both
 * have text the account's copy wins, so every device settles on the same one.
 */
export function mergeAnswers(local, remote) {
  const l = clean(local);
  const r = clean(remote);
  const out = { answers: {}, at: {} };
  new Set([...Object.keys(l.answers), ...Object.keys(r.answers)]).forEach((k) => {
    const inL = k in l.answers;
    const inR = k in r.answers;
    let pick;
    if (inL && !inR) pick = 'l';
    else if (inR && !inL) pick = 'r';
    else if (l.at[k] !== r.at[k]) pick = l.at[k] > r.at[k] ? 'l' : 'r';
    else if (!r.answers[k].trim() && l.answers[k].trim()) pick = 'l';
    else pick = 'r';
    const from = pick === 'l' ? l : r;
    out.answers[k] = from.answers[k];
    out.at[k] = from.at[k];
  });
  return out;
}

/** True when `merged` holds anything the account's copy does not. */
export function hasNewerThan(merged, remote) {
  const m = clean(merged);
  const r = clean(remote);
  return Object.keys(m.answers).some((k) => !(k in r.answers) || r.answers[k] !== m.answers[k]);
}

/** Records one answer as typed now. Returns the same object for chaining. */
export function stampAnswer(copy, key, value, now = Date.now()) {
  if (!copy.answers) copy.answers = {};
  if (!copy.at) copy.at = {};
  copy.answers[key] = String(value == null ? '' : value).slice(0, MAX_CHARS);
  copy.at[key] = now;
  return copy;
}

export const LIMITS = { MAX_KEYS, MAX_CHARS };
