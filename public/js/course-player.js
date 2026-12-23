// Shared Coursera-style course player — the single in-course UI every course
// renders through (sidebar module list + progress, topbar, tabbed lesson pane,
// prev/complete footer). Extracted from the I Can't course workspace so all
// courses look and behave identically once a member is inside a course.
//
// Usage:
//   mountCoursePlayer({
//     container,            // element to render into (defaults to #workspace-player)
//     brand,                // small eyebrow under the Academy lockup in the sidebar
//                           // (the lockup itself is fixed: every course reads as Academy)
//     courseTitle,          // sidebar course title
//     modules,              // [{ id, title, subtitle, eyebrow, duration, meta }]
//     tabs,                 // [{ id, label, html(mod), bind?(rootEl, mod) }]
//     progress,             // { isComplete(id), markComplete(id)→Promise, onNavigate?(id) }
//                           //   canComplete?(id) → null, or { message, tab? } to hold the lesson open
//     moduleHeaderHtml?,    // (mod) → extra html under the module title (e.g. ALIGN bar)
//     sidebarFooterHtml?,   // () → html pinned at the bottom of the sidebar
//     labels?,              // { complete, completeLast, completed, completedLast }
//     certificateHref?,     // when every module is done, the last module shows a
//                           // completion panel and the footer CTA links here
//     onAllComplete?,       // () → called once every module is done (on mount too),
//                           // so the server can record the finish
//     reviewHref?,          // when set, the completion panel asks for a review here
//     startAt               // module id to open first
//   })

import { courseCompleteHtml } from './certificate.js';

export function escPlayer(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const esc = escPlayer;

const DEFAULT_LABELS = {
  complete: 'Mark Complete & Continue →',
  completeLast: 'Mark Complete & Finish →',
  completed: '✓ Completed — Next Module →',
  completedLast: '✓ Course Complete'
};

export function mountCoursePlayer(config) {
  const container = config.container || document.getElementById('workspace-player');
  if (!container) return null;

  const modules = config.modules || [];
  const tabs = config.tabs || [];
  const labels = { ...DEFAULT_LABELS, ...(config.labels || {}) };
  const progress = config.progress || { isComplete: () => false, markComplete: async () => {} };

  const state = {
    activeId: modules.length ? modules[0].id : null,
    tab: tabs.length ? tabs[0].id : null,
    // Sidebar starts closed on narrow screens so the lesson gets the width.
    sidebarOpen: window.innerWidth > 900
  };

  if (config.startAt != null && modules.some((m) => m.id === config.startAt)) {
    state.activeId = config.startAt;
  }

  const idx = () => modules.findIndex((m) => m.id === state.activeId);
  const current = () => modules[idx()];
  const completedCount = () => modules.filter((m) => progress.isComplete(m.id)).length;

  function sidebarHtml() {
    const done = completedCount();
    const pct = modules.length ? Math.round((done / modules.length) * 100) : 0;

    const items = modules.map((m, i) => {
      const isActive = m.id === state.activeId;
      const isDone = progress.isComplete(m.id);
      return `
        <button class="cp-mod ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}" data-mod="${esc(m.id)}">
          <span class="cp-mod-num">${isDone ? '✓' : i + 1}</span>
          <span class="cp-mod-text">
            <span class="cp-mod-title">${esc(m.title)}</span>
            <span class="cp-mod-meta">${esc(m.meta || m.duration || '')}</span>
          </span>
        </button>`;
    }).join('');

    return `
      <div class="cp-sidebar-head">
        <a class="cp-academy-lockup" href="/dashboard" aria-label="The One Percent Academy">
          <img class="cp-academy-mark" src="/assets/academy-logo.png" alt="">
          <span class="cp-academy-words">
            <span class="cp-academy-line1">The One Percent</span>
            <span class="cp-academy-line2">Academy</span>
          </span>
        </a>
        <div class="cp-brand">${esc(config.brand || 'COURSE')}</div>
        <div class="cp-course-title">${esc(config.courseTitle || '')}</div>
        <div class="cp-progress">
          <div class="cp-progress-bar"><div class="cp-progress-fill" style="width:${pct}%"></div></div>
          <span class="cp-progress-label">${done}/${modules.length} modules</span>
        </div>
      </div>
      <div class="cp-modlist">${items}</div>
      ${config.sidebarFooterHtml ? `<div class="cp-sidebar-foot">${config.sidebarFooterHtml()}</div>` : ''}
      <a class="cp-sidebar-exit" href="/courses">← All Academy courses</a>`;
  }

  function moduleHtml(mod) {
    const i = idx();
    const isDone = progress.isComplete(mod.id);
    const eyebrowBits = [`Module ${i + 1}`, mod.eyebrow, mod.duration]
      .filter(Boolean).map((s) => esc(String(s).toUpperCase())).join(' · ');

    const tabBtns = tabs.map((t) => `
      <button class="cp-tab ${state.tab === t.id ? 'is-active' : ''}" data-tab="${esc(t.id)}">${esc(t.label)}</button>`).join('');

    const activeTab = tabs.find((t) => t.id === state.tab) || tabs[0];
    const content = activeTab ? activeTab.html(mod) : '';

    const isLast = i === modules.length - 1;
    const completeLabel = isDone
      ? (isLast ? labels.completedLast : labels.completed)
      : (isLast ? labels.completeLast : labels.complete);

    // The course is only "finished" once every module is done — not just the
    // last one — so someone who skipped module 3 doesn't get a certificate for
    // reaching the end.
    const allDone = modules.length > 0 && completedCount() === modules.length;
    const showCert = allDone && isLast && !!config.certificateHref;
    const certPanel = showCert ? courseCompleteHtml({ href: config.certificateHref }) : '';
    const reviewPanel = allDone && isLast && config.reviewHref ? `
      <div class="course-done is-compact">
        <div class="course-done-mark">★</div>
        <div class="course-done-text">
          <div class="course-done-eyebrow">One last thing</div>
          <h3 class="course-done-title">How did this course land for you?</h3>
          <p class="course-done-sub">Rate it and say what it changed. It takes two minutes and helps the next person decide to start.</p>
        </div>
        <a class="course-done-btn" href="${esc(config.reviewHref)}">★ Rate the course →</a>
      </div>` : '';
    // A label that wraps on a phone keeps its arrow with the last word.
    const arrow = (label) => esc(label).replace(/ →$/, '&nbsp;→');
    // Reaching the end with the course finished: the dead "✓ Course Complete"
    // button becomes the way to the certificate.
    const footCta = showCert
      ? `<a class="cp-btn cp-btn-primary" href="${esc(config.certificateHref)}">${arrow('Get your certificate →')}</a>`
      : `<button class="cp-btn ${isDone ? 'cp-btn-done' : 'cp-btn-primary'}" id="cp-complete" ${isDone && isLast ? 'disabled' : ''}>${arrow(completeLabel)}</button>`;

    // is-finished: the panels below make the column taller than a phone
    // screen, so styles.css lets it scroll there (and only there).
    return `
      <div class="cp-module ${certPanel || reviewPanel ? 'is-finished' : ''}">
        <div class="cp-module-head">
          <div class="cp-module-head-row">
            <div class="cp-module-head-main">
              <div class="cp-eyebrow">${eyebrowBits}</div>
              <h1 class="cp-module-title">${esc(mod.title)}</h1>
              ${mod.subtitle ? `<p class="cp-module-sub">${esc(mod.subtitle)}</p>` : ''}
            </div>
            ${isDone ? '<div class="cp-complete-badge">✓ Complete</div>' : ''}
          </div>
          ${config.moduleHeaderHtml ? config.moduleHeaderHtml(mod) : ''}
          ${tabs.length > 1 ? `<div class="cp-tabs">${tabBtns}</div>` : ''}
        </div>
        <div class="cp-tab-content" id="cp-tab-content">${content}</div>
        ${certPanel}
        ${reviewPanel}
        <div class="cp-footbar">
          <button class="cp-btn cp-btn-ghost" id="cp-prev" ${i === 0 ? 'disabled' : ''}>← Previous</button>
          <div class="cp-footbar-pos">Module ${i + 1} of ${modules.length}</div>
          ${footCta}
        </div>
      </div>`;
  }

  function fullHtml() {
    const done = completedCount();
    const pct = modules.length ? Math.round((done / modules.length) * 100) : 0;
    const mod = current();
    return `
      <div class="cp-shell">
        <aside class="cp-sidebar ${state.sidebarOpen ? '' : 'is-closed'}" id="cp-sidebar">${sidebarHtml()}</aside>
        <div class="cp-main">
          <div class="cp-topbar">
            <button class="cp-toggle" id="cp-toggle" aria-label="Toggle module list">≡</button>
            <nav class="cp-crumbs" aria-label="Breadcrumb">
              <img class="cp-crumb-mark" src="/assets/academy-logo.png" alt="">
              <a class="cp-crumb" href="/dashboard">The One Percent Academy</a>
              <span class="cp-crumb-sep">/</span>
              <a class="cp-crumb cp-crumb-mid" href="/courses">Courses</a>
              <span class="cp-crumb-sep cp-crumb-sep-mid">/</span>
              <span class="cp-crumb is-current" aria-current="page">${esc(config.courseTitle || 'Course')}</span>
            </nav>
            <div class="cp-topbar-spacer"></div>
            <span class="cp-topbar-count">${done}/${modules.length} complete</span>
            <div class="cp-minibar"><div class="cp-minibar-fill" style="width:${pct}%"></div></div>
          </div>
          ${mod ? moduleHtml(mod) : '<div class="cl-loading">Course content is being prepared. Check back soon.</div>'}
        </div>
      </div>`;
  }

  function goTo(id) {
    if (!modules.some((m) => m.id === id)) return;
    state.activeId = id;
    state.tab = tabs.length ? tabs[0].id : null;
    if (progress.onNavigate) { try { progress.onNavigate(id); } catch (e) {} }
    render();
  }

  // Tells the owner of this player the course is finished. Fired whenever the
  // set is complete after a render, so a member who finished before this
  // existed is recorded the next time they open the course; the callback is
  // responsible for doing its work only once.
  let reportedDone = false;
  function maybeReportDone() {
    if (reportedDone || !config.onAllComplete) return;
    if (!modules.length || completedCount() !== modules.length) return;
    reportedDone = true;
    Promise.resolve()
      .then(() => config.onAllComplete())
      .then((r) => { if (r && r.ok === false) reportedDone = false; })
      .catch(() => { reportedDone = false; });
  }

  function render() {
    container.innerHTML = fullHtml();
    maybeReportDone();
    bind();
    const pane = container.querySelector('#cp-tab-content');
    if (pane) pane.scrollTop = 0;
  }

  // On a phone the finished column scrolls and its "Course complete" and
  // review panels start below the lesson pane. At the moment of finishing,
  // bring them up so the member lands on them. Does nothing where the column
  // does not scroll (desktop) or the course is not finished.
  function revealFinish() {
    const col = container.querySelector('.cp-module.is-finished');
    const panel = col && col.querySelector('.course-done');
    if (!panel || getComputedStyle(col).overflowY !== 'auto') return;
    col.scrollTop += panel.getBoundingClientRect().top - col.getBoundingClientRect().top - 8;
  }

  function bindTabContent() {
    const mod = current();
    const activeTab = tabs.find((t) => t.id === state.tab) || tabs[0];
    const pane = container.querySelector('#cp-tab-content');
    if (pane && activeTab && activeTab.bind) activeTab.bind(pane, mod);
  }

  function bind() {
    container.querySelectorAll('.cp-mod').forEach((btn) => {
      btn.addEventListener('click', () => {
        goTo(isNaN(Number(btn.dataset.mod)) ? btn.dataset.mod : Number(btn.dataset.mod));
        if (window.innerWidth <= 900) { state.sidebarOpen = false; render(); }
      });
    });

    container.querySelectorAll('.cp-tab').forEach((btn) => {
      btn.addEventListener('click', () => { state.tab = btn.dataset.tab; render(); });
    });

    const toggle = container.querySelector('#cp-toggle');
    if (toggle) toggle.addEventListener('click', () => { state.sidebarOpen = !state.sidebarOpen; render(); });

    const prev = container.querySelector('#cp-prev');
    if (prev) prev.addEventListener('click', () => {
      const i = idx();
      if (i > 0) goTo(modules[i - 1].id);
    });

    const complete = container.querySelector('#cp-complete');
    if (complete) complete.addEventListener('click', async () => {
      const mod = current();
      const i = idx();
      const isLast = i === modules.length - 1;
      if (!progress.isComplete(mod.id)) {
        // An owner of this player can hold a lesson open (a required quiz not
        // passed yet). Show why, on the tab where it gets fixed.
        const block = progress.canComplete ? progress.canComplete(mod.id) : null;
        if (block) {
          if (block.tab && tabs.some((t) => t.id === block.tab)) state.tab = block.tab;
          render();
          const pane = container.querySelector('#cp-tab-content');
          if (pane) {
            const note = document.createElement('div');
            note.className = 'cp-hold-note';
            note.setAttribute('role', 'alert');
            note.textContent = block.message || 'Finish this lesson\'s activity first.';
            pane.prepend(note);
          }
          return;
        }
        complete.disabled = true;
        try { await progress.markComplete(mod.id); } catch (e) { console.warn('[course-player] markComplete failed', e); }
      }
      if (!isLast) goTo(modules[i + 1].id); else { render(); revealFinish(); }
    });

    bindTabContent();
  }

  render();

  return { goTo, render };
}
