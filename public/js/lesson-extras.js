// Quiz and tracker tabs for the course player. The rules are in
// lesson-extras-core.js; this file only draws them and listens for clicks.
//
// Every string an owner typed is escaped. Nothing here is passed through as
// HTML, so a quiz or tracker cannot carry markup into a member's page.

import {
  cleanQuiz, gradeQuiz, encodeQuizAttempt, decodeQuizAttempt,
  cleanTracker, decodeTicks, toggleTick, trackerProgress,
  quizAnswerKey, trackerAnswerKey
} from './lesson-extras-core.js';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const hasQuiz = (m) => !!cleanQuiz(m && m.quiz);
export const hasTracker = (m) => !!cleanTracker(m && m.tracker);

function emptyCard(text) {
  return `<div class="lx-empty">${esc(text)}</div>`;
}

// ─── Quiz ─────────────────────────────────────────────────────────────────

/**
 * @param m       the lesson
 * @param saved   the member's saved attempt (raw string) or ''
 * @param marked  true to show the marking for that attempt
 */
export function quizTabHtml(m, saved, marked) {
  const quiz = cleanQuiz(m && m.quiz);
  if (!quiz) return emptyCard('This lesson has no quiz.');
  const attempt = decodeQuizAttempt(saved);
  const choices = attempt ? attempt.choices : [];
  const grade = gradeQuiz(quiz, choices);
  const show = marked && grade.complete;

  const questions = quiz.questions.map((q, qi) => {
    const pick = choices[qi];
    const opts = q.options.map((o, oi) => {
      const chosen = pick === oi;
      let cls = 'lx-opt';
      if (show && oi === q.answer) cls += ' is-right';
      else if (show && chosen) cls += ' is-wrong';
      return `
        <label class="${cls}">
          <input type="radio" name="lx-q${qi}" value="${oi}" ${chosen ? 'checked' : ''} ${show ? 'disabled' : ''}>
          <span>${esc(o)}</span>
          ${show && oi === q.answer ? '<b class="lx-mark" aria-label="Correct answer">✓</b>' : ''}
          ${show && chosen && oi !== q.answer ? '<b class="lx-mark" aria-label="Your answer, incorrect">✕</b>' : ''}
        </label>`;
    }).join('');
    return `
      <fieldset class="lx-q">
        <legend><span class="lx-qn">${qi + 1}</span>${esc(q.q)}</legend>
        ${opts}
        ${show && q.explain ? `<p class="lx-explain">${esc(q.explain)}</p>` : ''}
      </fieldset>`;
  }).join('');

  const result = show ? `
    <div class="lx-result ${grade.passed ? 'is-pass' : 'is-fail'}" role="status">
      <div class="lx-result-score">${grade.correct} of ${grade.total} correct (${grade.pct}%)</div>
      <p>${grade.passed
        ? 'You passed. Review any you missed below, then carry on.'
        : `You need ${quiz.passPct}% to pass. Read the notes under each question and try again.`}</p>
    </div>` : '';

  return `
    <div class="lx-quiz">
      <div class="lx-head">
        <h2>KNOWLEDGE CHECK</h2>
        <p>${quiz.questions.length} question${quiz.questions.length === 1 ? '' : 's'}. Pass mark ${quiz.passPct}%.${quiz.required ? ' You need to pass this before the lesson can be marked complete.' : ''} You can retake it as often as you like.</p>
      </div>
      ${result}
      <form id="lx-quiz-form" novalidate>
        ${questions}
        <div class="lx-actions">
          ${show
            ? '<button type="button" class="cp-btn cp-btn-ghost" id="lx-retake">Retake the quiz</button>'
            : '<button type="submit" class="cp-btn cp-btn-primary">Check my answers</button>'}
          <span class="lx-msg" id="lx-quiz-msg" role="status" aria-live="polite"></span>
        </div>
      </form>
    </div>`;
}

/**
 * @param root  the tab pane
 * @param m     the lesson
 * @param io    { get(key) → string, set(key, value) }
 */
export function bindQuizTab(root, m, io) {
  const quiz = cleanQuiz(m && m.quiz);
  if (!quiz) return;
  const key = quizAnswerKey(m.id);
  const redraw = (marked) => {
    root.innerHTML = quizTabHtml(m, io.get(key), marked);
    bindQuizTab(root, m, io);
    root.scrollTop = 0;
  };
  const form = root.querySelector('#lx-quiz-form');
  if (!form) return;
  const retake = root.querySelector('#lx-retake');
  if (retake) {
    retake.addEventListener('click', () => { io.set(key, ''); redraw(false); });
    return;
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const choices = quiz.questions.map((_, qi) => {
      const el = form.querySelector(`input[name="lx-q${qi}"]:checked`);
      return el ? Number(el.value) : null;
    });
    const grade = gradeQuiz(quiz, choices);
    if (!grade.complete) {
      const left = grade.total - grade.answered;
      root.querySelector('#lx-quiz-msg').textContent = `Answer every question first. ${left} left.`;
      return;
    }
    io.set(key, encodeQuizAttempt(quiz, choices));
    redraw(true);
  });
}

// ─── Tracker ──────────────────────────────────────────────────────────────

export function trackerTabHtml(m, saved) {
  const t = cleanTracker(m && m.tracker);
  if (!t) return emptyCard('This lesson has no tracker.');
  const ticks = decodeTicks(saved, t);
  const prog = trackerProgress(saved, t);
  const dayHeads = Array.from({ length: t.days }, (_, d) => `<th scope="col">${d + 1}</th>`).join('');
  const rows = t.items.map((item, i) => {
    const cells = Array.from({ length: t.days }, (_, d) => {
      const on = ticks.has(`${i}:${d}`);
      return `<td><button type="button" class="lx-tick ${on ? 'is-on' : ''}" data-item="${i}" data-day="${d}"
        aria-pressed="${on}" aria-label="${esc(item)}, day ${d + 1}">${on ? '✓' : ''}</button></td>`;
    }).join('');
    return `<tr><th scope="row">${esc(item)}<span class="lx-row-count" data-row="${i}">${prog.perItem[i]}/${t.days}</span></th>${cells}</tr>`;
  }).join('');

  return `
    <div class="lx-tracker">
      <div class="lx-head">
        <h2>${esc((t.title || 'Habit tracker').toUpperCase())}</h2>
        <p>${esc(t.intro || `Tick each one off on the days you do it. ${t.days} days.`)}</p>
      </div>
      <div class="lx-progress" role="status">
        <div class="lx-progress-bar"><div class="lx-progress-fill" id="lx-tr-fill" style="width:${prog.pct}%"></div></div>
        <span id="lx-tr-label">${prog.done} of ${prog.total} done · ${prog.fullDays} full day${prog.fullDays === 1 ? '' : 's'}</span>
      </div>
      <div class="lx-table-wrap" tabindex="0" role="region" aria-label="Tracker grid">
        <table class="lx-table">
          <thead><tr><th scope="col" class="lx-corner">Day</th>${dayHeads}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

export function bindTrackerTab(root, m, io) {
  const t = cleanTracker(m && m.tracker);
  if (!t) return;
  const key = trackerAnswerKey(m.id);
  root.querySelectorAll('.lx-tick').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = Number(btn.dataset.item);
      const day = Number(btn.dataset.day);
      const next = toggleTick(io.get(key), t, item, day);
      io.set(key, next);
      const on = decodeTicks(next, t).has(`${item}:${day}`);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '✓' : '';
      const prog = trackerProgress(next, t);
      const fill = root.querySelector('#lx-tr-fill');
      if (fill) fill.style.width = `${prog.pct}%`;
      const label = root.querySelector('#lx-tr-label');
      if (label) label.textContent = `${prog.done} of ${prog.total} done · ${prog.fullDays} full day${prog.fullDays === 1 ? '' : 's'}`;
      const rc = root.querySelector(`.lx-row-count[data-row="${item}"]`);
      if (rc) rc.textContent = `${prog.perItem[item]}/${t.days}`;
    });
  });
}
