// /courses.html orchestrator.
//
// Flow:
//   /courses.html               → welcome + "Available Courses" grid; sidebar
//                                 lists the user's enrolled courses only.
//   /courses.html?course=X      → roadmap for the enrolled course X. Click a
//                                 step to open that module.
//   /courses.html?course=X&module=N
//                               → opens module N of course X (actual lesson).
//
// Access gating: if X isn't in the user's enrollments, the welcome view
// is shown with a message. Nothing auto-opens; the user always chooses.

import { loadCourses, getCourseBySlug, priceInfo, freeJoinNote, isToolkitItem } from './courses-data.js';
import { onAuthReady, currentUser } from './auth.js';
import { renderTopbar, renderTopbarEarly } from './topbar.js';
import { renderShell } from './academy-shell.js';
import { getRoleInfo } from './roles.js';
import { firebaseReady, functions } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { getUserProfile, avatarHtml, escapeHtml } from './community.js';
import { store } from './store.js';
import { loadEnrollments, enrollInCourse, isEnrolled, enrolledCourses, availableCourses } from './enrollments.js';
import { getRefCode } from './referral.js';
import { certificateHref, courseCompleteHtml } from './certificate.js';
import { loadCourseCompletion } from './course-progress.js';
import { ensureOnboarded } from './onboarding-guard.js';
import { ensureCommitted } from './commitment-guard.js';
import { isoDay, daysBetween, fmtDate } from './commitment-state.js';
import { db } from './firebase.js';
import { collection, getDocs, query, where } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const $ = (id) => document.getElementById(id);

// Course slugs the current member has already joined the waitlist for.
const courseInterests = new Set();

async function loadCourseInterests() {
  courseInterests.clear();
  const user = currentUser();
  if (!firebaseReady || !user) return;
  try {
    const snap = await getDocs(collection(db, 'users', user.uid, 'courseInterests'));
    snap.forEach((d) => courseInterests.add(d.id));
  } catch (e) { /* non-fatal */ }
}

function urlParam(name) {
  const v = new URLSearchParams(location.search).get(name);
  return v == null ? null : v;
}

function courseSlug() { return urlParam('course'); }
// null = no module requested → roadmap view. The raw value has to be checked
// BEFORE coercing: Number(null) is 0, which is a valid module id, so coercing
// first made every ?course=X land straight in the player at module 0 and the
// roadmap never rendered at all.
function moduleParam() {
  const raw = urlParam('module');
  if (raw == null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// ─── Sidebar ──────────────────────────────────────────────────────────────

function sidebarEntryHtml(course, { isActive, completedCount = 0 } = {}) {
  const href = `/courses.html?course=${encodeURIComponent(course.slug)}`;
  let chip = '';
  if (course.slug === '1p-clc-leader') {
    const total = course.moduleCount || 7;
    const pct = Math.round((completedCount / total) * 100);
    chip = `<span class="course-entry-pct">${pct}%</span>`;
  }
  return `
    <div class="course-entry ${isActive ? 'active' : ''}" data-slug="${escapeHtml(course.slug)}">
      <a class="course-entry-head" href="${href}">
        <span class="course-entry-indicator"></span>
        <span class="course-entry-meta">
          <span class="course-entry-title">${escapeHtml(course.short || course.title)}</span>
          <span class="course-entry-sub">${escapeHtml(course.eyebrow || '')}</span>
        </span>
        ${chip}
      </a>
    </div>
  `;
}

function renderSidebar(activeSlug) {
  const list = $('courses-sidebar-list');
  if (!list) return;
  // Toolkit items (free series) are not courses, so they only appear here
  // while one is open.
  const enrolled = enrolledCourses().filter((c) => !isToolkitItem(c) || c.slug === activeSlug);
  const completedCount = store.completed ? store.completed.size : 0;

  if (enrolled.length === 0) {
    list.innerHTML = `
      <div class="courses-sidebar-empty">
        <div class="courses-sidebar-empty-eyebrow">No courses yet</div>
        <p>Sign up for a course from the welcome panel to see it here.</p>
      </div>
    `;
    return;
  }

  const entries = enrolled.map((c) => sidebarEntryHtml(c, {
    isActive: c.slug === activeSlug,
    completedCount
  })).join('');

  list.innerHTML = entries + `
    <a class="courses-sidebar-browse" href="/courses">
      <span>+ Browse all courses</span>
    </a>
  `;
}

// ─── Welcome + Available Courses ─────────────────────────────────────────

// One modern library card. The cover is generated on-brand (big display
// title over a dark/red gradient); a Firestore `image` field replaces it
// with real cover art without a deploy.
function courseCardHtml(c, { action, statusBadge, saleBadge = '', soon = false } = {}) {
  const p = priceInfo(c);
  // eyebrow is "Format · N Modules" — split it into the meta row.
  const [fmt, mods] = String(c.eyebrow || '').split('·').map((s) => s.trim());
  // `coverImage` is what the course builder's Sales tab writes; `image` is the
  // older Firestore-only field. Honour both so a cover set in the builder
  // actually reaches the member-facing library card.
  const coverSrc = c.image || c.coverImage;
  const cover = coverSrc
    ? `<div class="course-card-cover has-image" style="background-image:url('${escapeHtml(coverSrc)}')">`
    : `<div class="course-card-cover"><span class="course-card-cover-title">${escapeHtml(c.short || c.title)}</span>`;
  const price = p.label ? `
    <div class="course-card-price">
      ${p.onSale ? `<s>${escapeHtml(p.originalLabel)}</s>` : ''}
      <span>${escapeHtml(p.label)}</span>
    </div>` : '<div class="course-card-price"></div>';
  const noteText = freeJoinNote(c) || c.priceNote;
  const priceNote = noteText ? `<div class="course-card-note">${escapeHtml(noteText)}</div>` : '';
  const searchText = [c.title, c.short, c.category, c.subtitle, c.eyebrow]
    .filter(Boolean).join(' ').toLowerCase();
  return `
    <article class="course-card${soon ? ' is-soon' : ''}"
             data-slug="${escapeHtml(c.slug)}" data-search="${escapeHtml(searchText)}">
      ${cover}
      </div>
      <div class="course-card-body">
        <div class="course-card-category">${escapeHtml(c.category || fmt || 'Course')}</div>
        <h3 class="course-card-title">${escapeHtml(c.title)}</h3>
        <div class="course-card-badges">${statusBadge}${saleBadge}</div>
        <p class="course-card-desc">${escapeHtml(c.subtitle || '')}</p>
        <div class="course-card-meta">
          <span>${escapeHtml(fmt || 'Self-paced')}</span>
          ${mods ? `<span>${escapeHtml(mods)}</span>` : ''}
        </div>
      </div>
      <div class="course-card-foot">
        ${price}
        ${action}
        ${priceNote}
      </div>
    </article>
  `;
}

function renderAvailableCourses() {
  const slot = $('welcome-available');
  if (!slot) return;

  const available = availableCourses();
  const enrolled = enrolledCourses({ includeToolkit: false });
  if (available.length === 0) {
    slot.innerHTML = enrolled.length > 0 ? `
      <div class="available-empty">You're enrolled in every course we offer. Keep going.</div>
    ` : '';
    return;
  }

  const cards = available.map((c) => {
    const isBundle = c.status === 'bundle' || !!c.bundleHref;
    const isLive   = c.status === 'live';
    const statusBadge = isBundle
      ? `<span class="course-badge is-bundle">★ Best Value</span>`
      : isLive
        ? `<span class="course-badge is-live">Available</span>`
        : `<span class="course-badge is-soon">Coming Soon</span>`;
    const p = priceInfo(c);
    const saleBadge = p.onSale ? `<span class="course-badge is-sale">Sale</span>` : '';
    const joined = courseInterests.has(c.slug);
    const action = isBundle
      ? `<a class="course-card-btn available-bundle-link" href="${escapeHtml(c.bundleHref || '/bundle.html')}">See Bundle ↗</a>`
      : isLive
        ? `<button class="course-card-btn available-enroll" data-slug="${escapeHtml(c.slug)}">${p.isFree ? 'Join Free' : 'Join Course'}</button>`
        : `<button class="course-card-btn available-notify${joined ? ' is-joined' : ''}" data-slug="${escapeHtml(c.slug)}" data-title="${escapeHtml(c.title)}"${joined ? ' disabled' : ''}>${joined ? "✓ You're on the list" : 'Notify me when live'}</button>`;
    return courseCardHtml(c, { action, statusBadge, saleBadge, soon: !isLive });
  }).join('');

  // Enrolled courses live here — above the library.
  const myCards = enrolled.map((c) => courseCardHtml(c, {
    // A tester should know they are in unreleased content, not assume a
    // half-finished module is a bug in a shipped course.
    statusBadge: c.status === 'beta'
      ? `<span class="course-badge is-beta">Beta</span>`
      : `<span class="course-badge is-live">Enrolled</span>`,
    action: `<a class="course-card-btn" href="/courses?course=${encodeURIComponent(c.slug)}">Continue →</a>`
  })).join('');
  const mySection = enrolled.length ? `
    <div class="library-head">
      <div class="library-head-text">
        <div class="academy-eyebrow">Continue Learning</div>
        <h2 class="library-title">Your <span>courses</span></h2>
      </div>
      <span class="library-count">${enrolled.length} enrolled</span>
    </div>
    <div class="course-grid" style="margin-bottom:64px;">${myCards}</div>
  ` : '';

  slot.innerHTML = mySection + `
    <div class="library-head">
      <div class="library-head-text">
        <div class="academy-eyebrow">Course Library</div>
        <h2 class="library-title">Explore our <span>courses</span></h2>
      </div>
      <div class="library-search" role="search">
        <input type="search" id="course-search" placeholder="Search courses…" aria-label="Search courses" autocomplete="off">
        <span class="library-search-icon" aria-hidden="true">⌕</span>
      </div>
    </div>
    <div class="course-grid" id="library-grid">${cards}</div>
    <div class="available-empty" id="library-empty" hidden></div>
  `;

  // Live search — filters the library grid as you type.
  const search = $('course-search');
  if (search) search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    slot.querySelectorAll('#library-grid .course-card').forEach((card) => {
      const hit = !q || (card.dataset.search || '').includes(q);
      card.hidden = !hit;
      if (hit) shown++;
    });
    const empty = $('library-empty');
    if (empty) {
      empty.hidden = shown > 0;
      empty.textContent = `No courses match “${search.value.trim()}”.`;
    }
  });

  // Card click (anywhere except a button/link) opens the course detail page.
  slot.querySelectorAll('.course-card').forEach((card) => {
    card.style.cursor = 'pointer';
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      location.assign(`/course.html?course=${encodeURIComponent(card.dataset.slug)}`);
    });
  });

  slot.querySelectorAll('.available-enroll').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      const slug = btn.dataset.slug;
      const course = getCourseBySlug(slug);
      const p = course ? priceInfo(course) : { isFree: true };
      btn.disabled = true;
      btn.textContent = p.isFree ? 'Enrolling…' : 'Opening secure checkout…';
      try {
        if (p.isFree || !firebaseReady) {
          await enrollInCourse(slug);
          // Reload to show the course in the sidebar + open its roadmap.
          location.assign(`/courses.html?course=${encodeURIComponent(slug)}`);
        } else {
          // A promo link (?promo=CODE) carries the code into checkout; the
          // server validates it and prices it in, or rejects it with a
          // buyer-readable message.
          const promo = new URLSearchParams(location.search).get('promo');
          const res = await httpsCallable(functions, 'createCheckoutSession')({
            slug,
            refCode: getRefCode() || undefined,
            couponCode: promo ? promo.trim().toUpperCase() : undefined
          });
          const data = res && res.data;
          if (data && data.enrolled) {
            // 100% promo code: enrolled server-side, no payment page.
            location.assign(`/courses.html?course=${encodeURIComponent(slug)}`);
            return;
          }
          const url = data && data.url;
          if (!url) throw new Error('Checkout could not be started.');
          location.assign(url);
        }
      } catch (err) {
        console.warn('[courses-page] enroll failed', err);
        btn.disabled = false;
        btn.textContent = 'Sign up →';
        alert(err.message || 'Could not enroll. Please try again.');
      }
    });
  });

  slot.querySelectorAll('.available-notify').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.classList.contains('is-joined')) return;
      const slug = btn.dataset.slug;
      const title = btn.dataset.title || slug;
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Adding you…';
      try {
        await httpsCallable(functions, 'registerCourseInterest')({ slug, title });
        courseInterests.add(slug);
        btn.classList.add('is-joined');
        btn.textContent = "✓ You're on the list";
      } catch (err) {
        console.warn('[courses-page] notify failed', err);
        btn.disabled = false;
        btn.textContent = prev;
        alert(err.message || 'Could not add you to the waitlist. Please try again.');
      }
    });
  });
}

// ─── Roadmap ─────────────────────────────────────────────────────────────

const DRAFT_CHIP = '<span style="display:inline-block; margin-left:8px; padding:1px 7px; ' +
  'border-radius:999px; background:#b91c1c; color:#fff; font-size:10px; letter-spacing:1px;">DRAFT</span>';

function roadmapHtml(course, { modules, completedSet, currentId, certHref = null }) {
  // Count against the modules this course actually has today — progress docs
  // left behind by a deleted lesson must not round anyone up to 100%.
  const completedCount = modules.filter((m) => completedSet.has(m.id)).length;
  const pct = modules.length ? Math.round((completedCount / modules.length) * 100) : 0;
  const isComplete = modules.length > 0 && completedCount === modules.length;

  const stepsHtml = modules.map((m) => {
    const done = completedSet.has(m.id);
    const isCurrent = m.id === currentId && !done;
    const href = `/courses.html?course=${encodeURIComponent(course.slug)}&module=${m.id}`;
    const state = done ? 'is-done' : (isCurrent ? 'is-current' : 'is-todo');
    const marker = done ? '✓' : String(m.id).padStart(2, '0');
    const cta = done ? 'Review' : (isCurrent ? 'Continue →' : 'Open →');
    // `published` is only ever false when the caller asked for drafts (preview).
    const draftChip = m.published === false ? DRAFT_CHIP : '';
    const pillarLine = [m.pillar, m.duration].filter(Boolean).map(escapeHtml).join(' · ');
    return `
      <a class="roadmap-step ${state}" href="${href}">
        <div class="roadmap-step-marker">${marker}</div>
        <div class="roadmap-step-body">
          <div class="roadmap-step-pillar">${pillarLine}</div>
          <div class="roadmap-step-title">${escapeHtml(m.title)}${draftChip}</div>
          <div class="roadmap-step-sub">${escapeHtml(m.subtitle)}</div>
        </div>
        <div class="roadmap-step-cta">${escapeHtml(cta)}</div>
      </a>
    `;
  }).join('');

  const nextId = (() => {
    for (let i = 0; i < modules.length; i++) {
      if (!completedSet.has(modules[i].id)) return modules[i].id;
    }
    // Nothing left to do — "Review course" opens the last module. This has to
    // be its id, not its index: module ids start at 1 in Firestore-authored
    // courses, so an index sent everyone one lesson short of the end.
    return modules.length ? modules[modules.length - 1].id : 0;
  })();

  const primaryCtaText = completedCount === 0
    ? 'Start course →'
    : (completedCount === modules.length ? 'Review course →' : 'Continue where you left off →');

  return `
    <div class="roadmap-container">
      <header class="roadmap-hero">
        <div class="academy-badge-row"><span class="academy-badge"><img class="academy-badge-mark" src="/assets/academy-logo.png" alt="">Academy Course</span></div>
        <nav class="courses-crumbs roadmap-crumbs" aria-label="Breadcrumb">
          <a href="/dashboard">The One Percent Academy</a>
          <a href="/courses">Courses</a>
          <span class="is-current" aria-current="page">${escapeHtml(course.short || course.title)}</span>
        </nav>
        <div class="academy-eyebrow">${escapeHtml(course.eyebrow || 'Course Roadmap')}</div>
        <h1>${escapeHtml(course.title)}</h1>
        <p>${escapeHtml(course.subtitle || '')}</p>

        <div class="roadmap-hero-meta">
          <div class="progress-wrap roadmap-progress">
            <div class="progress-label">
              <span>Course Progress</span>
              <span>${pct}%</span>
            </div>
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
          <div class="roadmap-hero-stats">
            <div><span class="roadmap-stat-val">${completedCount}</span><span class="roadmap-stat-lbl">Done</span></div>
            <div><span class="roadmap-stat-val">${modules.length - completedCount}</span><span class="roadmap-stat-lbl">To go</span></div>
            <div><span class="roadmap-stat-val">${modules.length}</span><span class="roadmap-stat-lbl">Modules</span></div>
          </div>
        </div>

        <div class="roadmap-hero-cta">
          <a class="btn ${isComplete && certHref ? 'btn-ghost' : 'btn-primary'}" href="/courses?course=${encodeURIComponent(course.slug)}&module=${nextId}">${escapeHtml(primaryCtaText)}</a>
          ${isComplete && certHref ? `<a class="btn btn-primary" href="${escapeHtml(certHref)}">Get your certificate →</a>` : ''}
        </div>
      </header>

      ${isComplete && certHref ? courseCompleteHtml({ href: certHref, courseTitle: course.title, compact: true }) : ''}

      <section class="roadmap-steps">
        <div class="academy-section-head">
          <h2>Your path</h2>
          <span class="academy-section-meta">${modules.length} steps · self-paced</span>
        </div>
        ${stepsHtml}
      </section>
    </div>
  `;
}

async function renderRoadmap(course, { preview = false, commitment = null } = {}) {
  const slot = $('workspace-roadmap');
  if (!slot) return;
  slot.innerHTML = '<div class="roadmap-container"><p style="color:var(--gray-mid);">Loading roadmap…</p></div>';

  // Modules + progress in one call — course-progress.js knows where each kind
  // of course keeps its completion state.
  const { modules, completed: completedSet } = await loadCourseCompletion(course, { includeDrafts: preview });

  let currentId = 0;
  if (course.slug === '1p-clc-leader') {
    currentId = typeof store.currentModule === 'number' ? store.currentModule : 0;
  } else {
    currentId = modules.length ? modules[0].id : 0;
  }

  if (modules.length === 0) {
    const emptyNote = preview
      ? 'No lessons yet — add one in the course builder and it will show up here, published or not.'
      : 'Course content is being prepared. Check back soon.';
    slot.innerHTML = `
      <div class="roadmap-container">
        <header class="roadmap-hero">
          <div class="academy-badge-row"><span class="academy-badge"><img class="academy-badge-mark" src="/assets/academy-logo.png" alt="">Academy Course</span></div>
          <nav class="courses-crumbs roadmap-crumbs" aria-label="Breadcrumb">
            <a href="/dashboard">The One Percent Academy</a>
            <a href="/courses">Courses</a>
            <span class="is-current" aria-current="page">${escapeHtml(course.short || course.title)}</span>
          </nav>
          <div class="academy-eyebrow">${escapeHtml(course.eyebrow || 'Course')}</div>
          <h1>${escapeHtml(course.title)}</h1>
          <p>${escapeHtml(course.subtitle || '')}</p>
          <p style="color:var(--gray-mid);">${escapeHtml(emptyNote)}</p>
        </header>
      </div>
    `;
    return;
  }

  slot.innerHTML = roadmapHtml(course, {
    modules,
    completedSet,
    currentId,
    // Preview pads the roadmap with drafts, so the finished-course state there
    // wouldn't be the one members reach — no certificate offered.
    certHref: preview || course.certificate === false ? null : certificateHref(course.slug)
  });
  renderCommitmentCard(slot, course, commitment, { total: modules.length, done: modules.filter((m) => completedSet.has(m.id)).length });
  if (!preview) await renderMembershipCard(slot, course);
}

// ─── Membership card ────────────────────────────────────────────────────────
// For subscription courses (The One Percent Brief): shows the plan and lets
// the member end it, or undo ending it, themselves. Ending keeps access to the
// end of the period already paid for; manageSubscription does the Stripe side.

function tsMs(v) {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function fmtLongDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

async function loadMembership(course) {
  const user = currentUser();
  if (!firebaseReady || !user) return null;
  try {
    const snap = await getDocs(query(
      collection(db, 'users', user.uid, 'purchases'),
      where('courseSlug', '==', course.slug)
    ));
    const subs = snap.docs
      .map((d) => d.data() || {})
      .filter((p) => p.mode === 'subscription' && p.subscriptionId
        && ['active', 'canceling', 'past_due'].includes(p.status))
      .sort((a, b) => (tsMs(b.createdAt) || 0) - (tsMs(a.createdAt) || 0));
    return subs[0] || null;
  } catch (e) {
    console.warn('[courses-page] membership load failed', e);
    return null;
  }
}

async function renderMembershipCard(slot, course) {
  if (!(course.pricing && course.pricing.mode === 'subscription')) return;
  const m = await loadMembership(course);
  if (!m) return; // Granted or comped access: nothing to manage.

  const annual = m.billing === 'year';
  const endsMs = tsMs(m.cancelAt);
  const ending = m.status === 'canceling';
  const statusLabel = ending ? (endsMs ? `Ends ${fmtLongDate(endsMs)}` : 'Ending')
    : m.status === 'past_due' ? 'Payment due' : 'Active';

  const card = document.createElement('div');
  card.className = 'cm-roadmap-card';
  card.id = 'membership-card';
  card.innerHTML = `
    <div class="cm-rc-label">Your membership</div>
    <div class="cm-rc-stat"><span>Plan</span><strong>${annual ? 'Annual' : 'Monthly'}</strong></div>
    <div class="cm-rc-stat"><span>Status</span><strong class="${ending || m.status === 'past_due' ? 'is-behind' : ''}">${escapeHtml(statusLabel)}</strong></div>
    <button type="button" class="cm-rc-edit cm-rc-btn" id="membership-billing">${m.status === 'past_due' ? 'Update your card' : 'Payment method and receipts'}</button>
    <button type="button" class="cm-rc-edit cm-rc-btn" id="membership-action">${ending ? 'Keep my membership' : 'End membership'}</button>
    <div class="cm-rc-note" id="membership-note">${m.status === 'past_due'
      ? 'Your last payment did not go through. Update your card to keep your access.'
      : ending
      ? `You keep full access${endsMs ? ` until ${escapeHtml(fmtLongDate(endsMs))}` : ' until the end of your paid period'}. You will not be charged again.`
      : `Renews ${annual ? 'yearly' : 'monthly'}. If you end it, you keep access until the end of the period you have paid for.`}</div>`;

  const hero = slot.querySelector('.roadmap-hero');
  const commit = slot.querySelector('.cm-roadmap-card');
  const anchor = commit || hero;
  if (anchor) anchor.after(card); else slot.prepend(card);

  const btn = card.querySelector('#membership-action');
  const note = card.querySelector('#membership-note');
  // Stripe's own billing page: update the card, see receipts. It sends the
  // member back here when they are done.
  const billingBtn = card.querySelector('#membership-billing');
  billingBtn.addEventListener('click', async () => {
    const label = billingBtn.textContent;
    billingBtn.disabled = true;
    billingBtn.textContent = 'Opening…';
    try {
      const res = await httpsCallable(functions, 'manageSubscription')({ courseSlug: course.slug, action: 'billing' });
      const url = res && res.data && res.data.url;
      if (!url) throw new Error('The billing page could not be opened.');
      location.assign(url);
    } catch (e) {
      console.warn('[courses-page] billing portal failed', e);
      billingBtn.disabled = false;
      billingBtn.textContent = label;
      note.textContent = (e && e.message) || 'That did not go through. Please try again.';
    }
  });
  btn.addEventListener('click', async () => {
    if (!ending && !confirm('End your membership? You keep access until the end of the period you have paid for, and you will not be charged again.')) return;
    btn.disabled = true;
    btn.textContent = ending ? 'Restoring…' : 'Ending…';
    try {
      await httpsCallable(functions, 'manageSubscription')({
        courseSlug: course.slug,
        action: ending ? 'resume' : 'cancel'
      });
      card.remove();
      await renderMembershipCard(slot, course);
    } catch (e) {
      console.warn('[courses-page] manageSubscription failed', e);
      btn.disabled = false;
      btn.textContent = ending ? 'Keep my membership' : 'End membership';
      note.textContent = (e && e.message) || 'That did not go through. Please try again.';
    }
  });
}

/**
 * "Your commitment" strip on the roadmap: the deadline stays in view, with
 * where the member is against where the plan says they should be.
 */
function renderCommitmentCard(slot, course, c, { total, done }) {
  if (!c || typeof c !== 'object' || !c.goalDate) return;
  const today = isoDay();
  const daysLeft = daysBetween(today, c.goalDate);
  const start = c.startDate || today;
  const span = Math.max(1, daysBetween(start, c.goalDate));
  const expected = Math.min(1, Math.max(0, daysBetween(start, today) / span));
  const actual = total ? done / total : 0;
  const behind = total > 0 && actual + 0.05 < expected;
  const pace = !total ? '—' : actual >= 1 ? 'Done' : behind ? 'Behind' : 'On pace';
  const left = daysLeft > 0 ? `${daysLeft} days` : daysLeft === 0 ? 'Today' : 'Passed';
  const card = document.createElement('div');
  card.className = 'cm-roadmap-card';
  card.innerHTML = `
    <div class="cm-rc-label">Your commitment</div>
    <div class="cm-rc-stat"><span>Finish by</span><strong>${escapeHtml(fmtDate(c.goalDate))}</strong></div>
    <div class="cm-rc-stat"><span>Time left</span><strong class="${daysLeft < 0 ? 'is-behind' : ''}">${left}</strong></div>
    <div class="cm-rc-stat"><span>Progress</span><strong>${Math.round(actual * 100)}%</strong></div>
    <div class="cm-rc-stat"><span>Pace</span><strong class="${behind ? 'is-behind' : ''}">${pace}</strong></div>
    <a class="cm-rc-edit" href="/commit?course=${encodeURIComponent(course.slug)}&edit=1">${daysLeft < 0 ? 'Reset deadline →' : 'Edit plan'}</a>`;
  const hero = slot.querySelector('.roadmap-hero');
  if (hero) hero.after(card); else slot.firstElementChild ? slot.firstElementChild.prepend(card) : slot.prepend(card);
}

// ─── Workspace swap ───────────────────────────────────────────────────────

const WORKSPACE_SECTIONS = ['workspace-welcome', 'workspace-roadmap', 'workspace-player', 'workspace-coming-soon'];

function showSection(id) {
  WORKSPACE_SECTIONS.forEach((sid) => {
    const el = $(sid);
    if (el) el.hidden = sid !== id;
  });
}

function showWelcome()    { showSection('workspace-welcome'); }

function showPurchasePending(course) {
  const host = $('workspace-welcome');
  if (!host || document.getElementById('purchase-pending')) return;
  const note = document.createElement('div');
  note.id = 'purchase-pending';
  note.setAttribute('role', 'status');
  note.style.cssText = 'border:1px solid var(--red,#E60306);border-radius:10px;padding:16px 18px;margin:0 0 18px;background:rgba(230,3,6,0.06);';
  note.innerHTML = `<strong>Thank you. Your payment went through.</strong><br>
    We are finishing the setup for ${escapeHtml(course.title || 'your course')}. This page will open it as soon as it is ready, usually within a minute.
    You do not need to pay again. If it has not opened after a few minutes, <a href="/contact-us">contact us</a> and we will sort it out.`;
  host.prepend(note);
  let tries = 0;
  const timer = setInterval(async () => {
    tries += 1;
    try { await loadEnrollments({ force: true }); } catch (e) {}
    if (isEnrolled(course.slug)) {
      clearInterval(timer);
      location.replace(`/courses?course=${encodeURIComponent(course.slug)}`);
    } else if (tries >= 24) {
      clearInterval(timer);
    }
  }, 5000);
}
function showRoadmap()    { showSection('workspace-roadmap'); }
function showModule()     { showSection('workspace-player'); }
function showComingSoon() { showSection('workspace-coming-soon'); }

function renderComingSoon(course) {
  const slot = $('workspace-coming-soon');
  if (!slot) return;
  slot.innerHTML = `
    <div class="course-soon-card">
      <div class="academy-eyebrow">${escapeHtml(course.eyebrow || 'Coming Soon')}</div>
      <h2>${escapeHtml(course.title)}</h2>
      <p>${escapeHtml(course.subtitle || '')}</p>
      <p class="course-soon-payment-note">Enrollment opens soon — secure checkout is being set up. Check back shortly to register.</p>
      <div class="course-soon-actions">
        <a class="btn btn-primary" href="/course?course=${encodeURIComponent(course.slug)}">View course details →</a>
        <a class="btn btn-ghost" href="/courses">← Back to Course Library</a>
      </div>
    </div>
  `;
}

// ─── Owner preview banner ───────────────────────────────────────────────────

function renderPreviewBanner(course) {
  const main = $('courses-main');
  if (!main || $('owner-preview-banner')) return;
  const editLink = course.contentSource === 'firestore'
    ? `<a href="/manage-courses?content=${encodeURIComponent(course.slug)}" target="_blank" rel="noopener" style="color:#fff; text-decoration:underline;">✎ Edit content</a>`
    : '';
  const banner = document.createElement('div');
  banner.id = 'owner-preview-banner';
  banner.style.cssText = 'position:sticky; top:0; z-index:50; background:#b91c1c; color:#fff; ' +
    'padding:8px 16px; font-size:13px; display:flex; align-items:center; gap:14px; flex-wrap:wrap;';
  banner.innerHTML =
    `<span>👁 Preview mode (owner) — members see this course as <b>${escapeHtml(course.status || '—')}</b>. ` +
    `Draft lessons are shown here (marked <b>DRAFT</b>) but stay hidden from members until you publish them. ` +
    `This banner is only visible to you.</span>${editLink}` +
    `<a href="#" id="exit-preview" style="color:#fff; text-decoration:underline; margin-left:auto;">Exit preview</a>`;
  main.prepend(banner);
  const exit = $('exit-preview');
  if (exit) exit.addEventListener('click', (e) => {
    e.preventDefault();
    sessionStorage.removeItem('1p_owner_preview');
    location.reload();
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────

async function main() {
  if (firebaseReady) {
    const user = await onAuthReady();
    if (!user) {
      // Preserve where they were headed. This one matters most: the Stripe
      // success URL is /courses.html?course=X&purchase=success, so dropping
      // the query sent a buyer who had just paid to a bare dashboard with no
      // confirmation.
      location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search));
      return;
    }
    if (!(await ensureOnboarded(user))) return;
  }

  // Header first — it carries the Admin/Owner menu and must survive a slow or
  // failed load below.
  renderShell({ current: 'courses', compact: true });
  renderTopbarEarly({ user: currentUser(), currentPage: null, links: [] });

  // Load courses + progress + enrollments before deciding what to render.
  try { await loadCourses(); } catch (e) {}
  try { await store.load(); } catch (e) {}
  try { await loadEnrollments(); } catch (e) {}
  try { await loadCourseInterests(); } catch (e) {}

  // Owner/admin content preview: a session-scoped flag lets owner/admins view
  // any course (any status, even unenrolled) exactly as members will. Turned on
  // by ?preview=1 and persisted per-tab so roadmap→lesson navigation keeps it.
  let roleInfo = null;
  try { if (firebaseReady && currentUser()) roleInfo = await getRoleInfo(); } catch (e) {}
  const isAdmin = !!(roleInfo && roleInfo.isAdmin);
  if (urlParam('preview') === '1' && isAdmin) sessionStorage.setItem('1p_owner_preview', '1');
  const preview = isAdmin && sessionStorage.getItem('1p_owner_preview') === '1';

  const slug = courseSlug();
  const moduleId = moduleParam();
  const course = slug ? getCourseBySlug(slug, { includeInactive: preview }) : null;

  // Returning from Stripe checkout: the webhook writes the enrollment, which
  // can lag a moment behind the redirect. Poll briefly until it lands.
  if (urlParam('purchase') === 'success' && course && !isEnrolled(course.slug)) {
    for (let i = 0; i < 6 && !isEnrolled(course.slug); i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try { await loadEnrollments({ force: true }); } catch (e) {}
    }
  }

  // A live free course has nothing to buy, so opening it is enough to join:
  // the member is enrolled on the way in rather than bounced back to the
  // library to find a Join button. enrollFree re-checks live and free on the
  // server. Runs before the commitment gate so that gate still applies.
  if (course && !preview && firebaseReady && currentUser() && !isEnrolled(course.slug)
      && course.status === 'live' && priceInfo(course).isFree) {
    try { await enrollInCourse(course.slug); } catch (e) { console.warn('Free enroll failed', e); }
  }

  // Parkinson's Law gate: before the first session in a course the member
  // sets a deadline and a weekly rhythm (commit.html). Sits here, after the
  // enrollment check, so free enrolls, Stripe returns, admin grants and deep
  // links all pass through it. Owner preview is exempt, and so is a course
  // with `commitment: false` (The One Percent Brief releases one read a
  // month, so there is no finish line to commit to).
  let commitment = null;
  if (course && firebaseReady && currentUser() && !preview && isEnrolled(course.slug)
      && course.commitment !== false
      && (course.status === 'live' || course.status === 'beta')) {
    commitment = await ensureCommitted(currentUser(), course.slug);
    if (!commitment) return;
  }

  // Always render welcome content + available courses in case we fall back to welcome.
  renderAvailableCourses();

  // A course opens for the people who hold it when it is Live or in Beta.
  // Beta is the state for a course that is finished enough to be taken but
  // not announced: testers granted access open it exactly as members will,
  // while it stays off the site, the store and the available list.
  const openable = !!course && (course.status === 'live' || course.status === 'beta');

  if (!course) {
    renderSidebar(null);
    showWelcome();
  } else if (!openable && !preview) {
    renderSidebar(null);
    renderComingSoon(course);
    showComingSoon();
  } else if (!isEnrolled(course.slug) && !preview) {
    // Someone followed a link to a course they have not joined (a weekly
    // brief announcement, an essay pointer): show them the course's own page,
    // with what it is, what it costs and the Join button, instead of the
    // generic library. Not after checkout, where the enrollment is on its way.
    if (urlParam('purchase') !== 'success') {
      location.replace(`/course.html?course=${encodeURIComponent(course.slug)}`);
      return;
    }
    // User landed on a course they aren't enrolled in — bounce back to welcome
    // and surface it in the Available list.
    renderSidebar(null);
    showWelcome();
    // Back from checkout but the enrollment has not landed yet. Say so,
    // rather than showing "Join Course" again to someone who just paid, and
    // keep checking quietly so the course opens by itself when it arrives.
    if (urlParam('purchase') === 'success') showPurchasePending(course);
  } else if (moduleId != null) {
    // Module view — mount the shared course player at the requested module.
    renderSidebar(course.slug);
    showModule();
    try {
      // A course migrated to the editor (contentSource === 'firestore') always
      // renders via the generic Firestore-backed renderer, even if a code
      // `mount` still exists in the registry — the database is the source of truth.
      // One decision, both render paths: a course opts out of certificates with
      // `certificate: false` on its Firestore doc.
      const certHref = course.certificate === false ? null : certificateHref(course.slug);
      if (course.contentSource !== 'firestore' && typeof course.mount === 'function') {
        await course.mount({ startAt: moduleId, certificateHref: certHref });
      } else {
        // Courses authored in /manage-courses.html render via the generic
        // Firestore-backed renderer. In preview the owner sees drafts too.
        const { mountFirestoreCourse } = await import('./course-renderer.js');
        await mountFirestoreCourse(course, {
          startAt: moduleId,
          includeDrafts: preview,
          certificateHref: certHref
        });
      }
    } catch (e) { console.warn('[courses-page] mount failed', e); }
  } else {
    // Roadmap view — default landing for an enrolled course.
    renderSidebar(course.slug);
    await renderRoadmap(course, { preview, commitment });
    showRoadmap();
  }

  // Owner preview banner (only the owner/admin sees this; members never do).
  if (preview && course) renderPreviewBanner(course);

  // Shared header user chip — reuse the role already fetched above.
  const role = roleInfo ? roleInfo.role : null;
  let profile = null;
  try {
    if (firebaseReady && currentUser()) {
      try { profile = await getUserProfile(currentUser().uid); } catch (e) {}
    }
  } catch (e) {}
  // courses.html has its own primary nav (academy-tabs); chip carries
  // only the bell + avatar + sign-out so we don't duplicate the nav.
  // A Toolkit item (a free series) opens here but belongs to the Toolkit tab.
  renderShell({ current: isToolkitItem(course) ? 'toolkit' : 'courses', role, compact: true });
  renderTopbar({ user: currentUser(), profile, role, currentPage: null, links: [], withSignOut: false });
}

main();
