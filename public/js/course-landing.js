// /course.html — Udemy-style course landing page, rendered from the course
// registry + Firestore overrides (courses-data.js). Publicly viewable; the
// enroll CTA routes through the same checkout/enroll flow as the library.
//
// Renders: breadcrumb → hero (title, subtitle, meta, rating strip) → sticky
// purchase card → What you'll learn → This course includes → Course content
// accordion → Requirements → Description → Instructor → More courses.

import { loadCourses, getCourses, getCourseBySlug, priceInfo, freeJoinNote, isToolkitItem } from './courses-data.js';
import { launchDateMs, fmtLaunchDate, launchCountdown } from './launch-date.js';
import { onAuthReady, currentUser } from './auth.js';
import { firebaseReady, functions, db } from './firebase.js';
import {
  collection, query, where, orderBy, limit, getDocs, doc, getDoc
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { includedSlugs, isCertification, PLANS } from './membership-core.js';

// Courses The One Percent Membership opens (config/membership, public read).
let _membershipSlugs = new Set();
async function loadMembershipSlugs() {
  try {
    const snap = await getDoc(doc(db, 'config', 'membership'));
    _membershipSlugs = new Set(includedSlugs(snap.exists() ? snap.data() : null));
  } catch (e) { _membershipSlugs = new Set(includedSlugs(null)); }
}
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { escapeHtml, getUserProfile } from './community.js';
import { renderTopbar } from './topbar.js';
import { renderShell } from './academy-shell.js';
import { loadEnrollments, isEnrolled, enrollInCourse } from './enrollments.js';
import { getRefCode } from './referral.js';
import { normalizeCourse, visibleOn } from './catalog-core.js';

const root = () => document.getElementById('cl-root');

const INSTRUCTOR = {
  name: 'Anthony Brown',
  title: 'Founder, The One Percent Nation · Author of I Can\'t',
  bio: 'Anthony teaches the 1% method: redefining success and realigning purpose ' +
    'through small, disciplined, measurable daily shifts. Every course in the Academy ' +
    'follows the same structure — learn the principle, rewire it into your life the same day, ' +
    'and measure the change.'
};

// ─── Duration helpers ─────────────────────────────────────────────────────

function toMinutes(d) {
  if (!d) return 0;
  const m = String(d).match(/(\d+)\s*(hr|hour|h)/i);
  const mins = String(d).match(/(\d+)\s*min/i);
  let total = 0;
  if (m) total += Number(m[1]) * 60;
  if (mins) total += Number(mins[1]);
  return total;
}

function fmtTotal(mins) {
  if (!mins) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m ? m + 'm' : ''}`.trim() : `${m}min`;
}

function curriculumStats(curriculum) {
  const sections = curriculum.length;
  let lessons = 0;
  let mins = 0;
  curriculum.forEach((s) => (s.lessons || []).forEach((l) => { lessons += 1; mins += toMinutes(l.d); }));
  return { sections, lessons, mins };
}

// ─── Section templates ────────────────────────────────────────────────────

function heroHtml(course) {
  const p = priceInfo(course);
  const isNew = !(course.ratingAvg && course.ratingCount);
  const ratingStrip = `
    <div class="cl-strip">
      ${isNew
        ? `<div class="cl-strip-cell"><span class="cl-badge-new">New</span><span class="cl-strip-label">recently added</span></div>`
        : `<div class="cl-strip-cell"><span class="cl-strip-big">${Number(course.ratingAvg).toFixed(1)}</span>
             <span class="cl-stars" aria-label="${Number(course.ratingAvg).toFixed(1)} out of 5">${starString(course.ratingAvg)}</span>
             <span class="cl-strip-label">${escapeHtml(String(course.ratingCount))} ratings</span></div>`}
      ${typeof course.learners === 'number'
        ? `<div class="cl-strip-cell"><span class="cl-strip-big">${course.learners.toLocaleString()}</span><span class="cl-strip-label">learners</span></div>`
        : ''}
      <div class="cl-strip-cell"><span class="cl-strip-big">${escapeHtml(fmtTotal(curriculumStats(course.curriculum || []).mins) || '—')}</span><span class="cl-strip-label">of content</span></div>
    </div>`;

  return `
    <div class="cl-hero">
      <div class="cl-hero-inner">
        <div class="cl-hero-main">
          <a class="cl-back" href="/courses"><span class="cl-back-arrow">←</span> Back to courses</a>
          <nav class="cl-breadcrumb" aria-label="Breadcrumb">
            <a href="/dashboard">Academy</a> <span>›</span>
            <a href="/courses">Courses</a> <span>›</span>
            <a href="/courses">${escapeHtml(course.category || 'All Courses')}</a>
          </nav>
          <h1 class="cl-title">${escapeHtml(course.title)}</h1>
          <p class="cl-subtitle">${escapeHtml(course.subtitle || '')}</p>
          <div class="cl-meta">
            <span>Created by <a href="https://the1pnation.com" target="_blank" rel="noopener">${escapeHtml(INSTRUCTOR.name)}</a></span>
            ${course.lastUpdated ? `<span class="cl-meta-item">🗓 Last updated ${escapeHtml(course.lastUpdated)}</span>` : ''}
            <span class="cl-meta-item">🌐 English</span>
            ${p.onSale ? `<span class="cl-badge-sale">Sale</span>` : ''}
          </div>
          ${ratingStrip}
        </div>
      </div>
    </div>`;
}

function learnHtml(course) {
  const items = course.whatYoullLearn || [];
  if (!items.length) return '';
  return `
    <section class="cl-card">
      <h2 class="cl-h2">What you'll learn</h2>
      <ul class="cl-learn-grid">
        ${items.map((i) => `<li><span class="cl-check">✓</span>${escapeHtml(i)}</li>`).join('')}
      </ul>
    </section>`;
}

const INCLUDE_ICONS = [
  [/book/i, '📕'], [/assess/i, '📊'], [/rewire|practice|challenge/i, '🔁'],
  [/certificat/i, '🏆'], [/lifetime|access/i, '♾'], [/module|lesson|on-demand/i, '▶'],
  [/worksheet|guide/i, '📝'], [/practicum|live/i, '🎤']
];

function includeIcon(label) {
  for (const [re, icon] of INCLUDE_ICONS) if (re.test(label)) return icon;
  return '•';
}

function includesHtml(course) {
  const items = course.includes || [];
  if (!items.length) return '';
  const half = Math.ceil(items.length / 2);
  const li = (i) => `<li><span class="cl-inc-icon">${includeIcon(i)}</span>${escapeHtml(i)}</li>`;
  return `
    <section class="cl-block">
      <h2 class="cl-h2">This course includes:</h2>
      <div class="cl-includes">
        <ul>${items.slice(0, half).map(li).join('')}</ul>
        <ul>${items.slice(half).map(li).join('')}</ul>
      </div>
    </section>`;
}

function kindTag(kind) {
  if (kind === 'assessment') return '<span class="cl-lesson-tag is-assess">Assessment</span>';
  if (kind === 'practice') return '<span class="cl-lesson-tag is-practice">Rewirement</span>';
  return '';
}

function curriculumHtml(course) {
  const cur = course.curriculum || [];
  if (!cur.length) return '';
  const stats = curriculumStats(cur);
  const sections = cur.map((s, i) => {
    const mins = (s.lessons || []).reduce((a, l) => a + toMinutes(l.d), 0);
    return `
      <details class="cl-sec"${i === 0 ? ' open' : ''}>
        <summary>
          <span class="cl-sec-chev">›</span>
          <span class="cl-sec-title">${escapeHtml(s.title)}</span>
          <span class="cl-sec-meta">${(s.lessons || []).length} lessons${mins ? ` · ${fmtTotal(mins)}` : ''}</span>
        </summary>
        <ul class="cl-lessons">
          ${(s.lessons || []).map((l) => `
            <li>
              <span class="cl-lesson-icon">${l.kind === 'assessment' ? '📊' : l.kind === 'practice' ? '🔁' : '▶'}</span>
              <span class="cl-lesson-title">${escapeHtml(l.t)}</span>
              ${kindTag(l.kind)}
              <span class="cl-lesson-dur">${escapeHtml(l.d || '')}</span>
            </li>`).join('')}
        </ul>
      </details>`;
  }).join('');

  return `
    <section class="cl-block" id="cl-curriculum">
      <h2 class="cl-h2">Course content</h2>
      <div class="cl-cur-head">
        <span>${stats.sections} sections · ${stats.lessons} lessons${stats.mins ? ` · ${fmtTotal(stats.mins)} total length` : ''}</span>
        <button type="button" class="cl-expand" id="cl-expand-all">Expand all sections</button>
      </div>
      <div class="cl-accordion">${sections}</div>
    </section>`;
}

function requirementsHtml(course) {
  const items = course.requirements || [];
  if (!items.length) return '';
  return `
    <section class="cl-block">
      <h2 class="cl-h2">Requirements</h2>
      <ul class="cl-bullets">${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
    </section>`;
}

function descriptionHtml(course) {
  const paras = course.description || [];
  if (!paras.length) return '';
  // Paragraphs are trusted registry/owner content; only <b>/<i>/<br> pass through.
  const clean = (s) => escapeHtml(s)
    .replace(/&lt;(\/?)(b|i|br)&gt;/g, '<$1$2>');
  return `
    <section class="cl-block">
      <h2 class="cl-h2">Description</h2>
      <div class="cl-desc is-clamped" id="cl-desc">
        ${paras.map((p) => `<p>${clean(p)}</p>`).join('')}
        <div class="cl-desc-fade"></div>
      </div>
      <button type="button" class="cl-expand" id="cl-desc-more">Show more ⌄</button>
    </section>`;
}

function methodHtml() {
  return `
    <section class="cl-block cl-method">
      <h2 class="cl-h2">The 1% Method: Learn → Rewire → Measure</h2>
      <div class="cl-method-grid">
        <div class="cl-method-step"><span class="cl-method-num">01</span>
          <h3>Baseline</h3><p>Take a self-assessment before lesson one, so your growth is measured — not assumed.</p></div>
        <div class="cl-method-step"><span class="cl-method-num">02</span>
          <h3>Learn</h3><p>Short, plain-language lessons that teach the principle and the science behind it.</p></div>
        <div class="cl-method-step"><span class="cl-method-num">03</span>
          <h3>Rewire</h3><p>Every lesson ends with a rewirement — a small practice applied to your real life the same day.</p></div>
        <div class="cl-method-step"><span class="cl-method-num">04</span>
          <h3>Measure</h3><p>Finish with a 4-week 1% Challenge, retake your assessment, and see the change in numbers.</p></div>
      </div>
    </section>`;
}

/** Five stars, filled to the nearest whole star of `avg`. */
function starString(avg) {
  const n = Math.max(0, Math.min(5, Math.round(Number(avg) || 0)));
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

// Approved reviews only: submitCourseReview holds every review as pending
// until the owner approves it in the beta console, and the rules refuse to
// return anything else to a public reader.
async function renderReviews(course) {
  const el = document.getElementById('cl-reviews');
  if (!el || !firebaseReady) return;
  try {
    const snap = await getDocs(query(
      collection(db, 'courseReviews'),
      where('courseSlug', '==', course.slug),
      where('status', '==', 'approved'),
      orderBy('createdAt', 'desc'),
      limit(12)
    ));
    if (snap.empty) return;
    const cards = snap.docs.map((d) => {
      const r = d.data();
      return `
        <div class="cl-review">
          <div class="cl-review-top">
            <span class="cl-stars" aria-label="${Number(r.rating)} out of 5">${starString(r.rating)}</span>
            <span class="cl-review-name">${escapeHtml(r.name || 'Academy member')}</span>
          </div>
          ${r.text ? `<p class="cl-review-text">${escapeHtml(r.text)}</p>` : ''}
        </div>`;
    }).join('');
    el.innerHTML = `
      <section class="cl-block">
        <h2 class="cl-h2">What students are saying</h2>
        <div class="cl-reviews">${cards}</div>
      </section>`;
  } catch (e) {
    console.warn('[course-landing] reviews failed to load', e);
  }
}

function instructorHtml() {
  return `
    <section class="cl-block">
      <h2 class="cl-h2">Instructor</h2>
      <div class="cl-instructor">
        <div class="cl-instructor-avatar">AB</div>
        <div>
          <div class="cl-instructor-name">${escapeHtml(INSTRUCTOR.name)}</div>
          <div class="cl-instructor-title">${escapeHtml(INSTRUCTOR.title)}</div>
          <p class="cl-instructor-bio">${escapeHtml(INSTRUCTOR.bio)}</p>
        </div>
      </div>
    </section>`;
}

function moreCoursesHtml(course) {
  const others = getCourses()
    // Only what the catalog would list: a course in beta, one sold only
    // inside a bundle, or one taken off the site must not be advertised here.
    .filter((c) => c.slug !== course.slug && !c.optionOf && !isToolkitItem(c)
      && visibleOn(normalizeCourse(c), 'site')).slice(0, 5);
  if (!others.length) return '';
  const rows = others.map((c) => {
    const p = priceInfo(c);
    return `
      <a class="cl-more-row" href="/course?course=${encodeURIComponent(c.slug)}">
        <span class="cl-more-thumb">${escapeHtml((c.short || c.title).slice(0, 2).toUpperCase())}</span>
        <span class="cl-more-body">
          <span class="cl-more-title">${escapeHtml(c.title)}</span>
          <span class="cl-more-meta">
            <span class="cl-more-badge">${escapeHtml(c.eyebrow || '')}</span>
          </span>
        </span>
        <span class="cl-more-price">${p.onSale ? `<s>${escapeHtml(p.originalLabel)}</s> ` : ''}${escapeHtml(p.label || '')}</span>
      </a>`;
  }).join('');
  return `
    <section class="cl-block">
      <h2 class="cl-h2">Members also explore</h2>
      <div class="cl-more">${rows}</div>
    </section>`;
}

// ─── Purchase card ────────────────────────────────────────────────────────

// What a course that isn't open yet tells the visitor. With a launch date set
// it commits to a day; without one it falls back to the original line. A date
// already gone by falls back too, rather than advertising a launch that
// visibly did not happen.
function soonNote(course) {
  const ms = launchDateMs(course);
  const countdown = ms == null ? '' : launchCountdown(ms);
  return countdown
    ? `Opens ${fmtLaunchDate(ms)} — ${countdown}. Enrollment isn't open yet.`
    : "Coming soon — enrollment isn't open yet.";
}

function purchaseCardHtml(course, { enrolled }) {
  const p = priceInfo(course);
  const isBundle = course.status === 'bundle' || !!course.bundleHref;
  const live = course.status === 'live';

  let cta;
  if (enrolled) {
    cta = `<a class="cl-cta" href="/courses?course=${encodeURIComponent(course.slug)}">Go to course →</a>`;
  } else if (isBundle) {
    cta = `<a class="cl-cta" href="${escapeHtml(course.bundleHref || '/bundle.html')}">${course.sellable === false ? 'Get it in the bundle →' : 'See bundle deal →'}</a>`;
  } else if (live) {
    cta = `<button class="cl-cta" id="cl-enroll">${p.isFree ? 'Enroll free' : 'Enroll now'}</button>`;
  } else {
    cta = `<button class="cl-cta" id="cl-notify">Notify me when enrollment opens</button>`;
  }

  // A membership free to join for a limited time swaps its usual note (the
  // annual option, how to cancel) for the offer and the regular plan.
  const note = freeJoinNote(course) || course.priceNote;
  const priceHtml = enrolled ? '' : `
    <div class="cl-price">
      <span class="cl-price-now">${escapeHtml(p.label || '')}</span>
      ${p.onSale ? `<s class="cl-price-was">${escapeHtml(p.originalLabel)}</s>` : ''}
    </div>
    ${note ? `<div class="cl-price-note">${escapeHtml(note)}</div>` : ''}
    ${course.shipsBook ? `<div class="cl-price-note">Includes a paperback of <em>I Can't: Is Not A Strategy</em>. We ask for your US shipping address at checkout and add $5.99 shipping.</div>` : ''}
    ${!live && !isBundle ? `<div class="cl-soon-note">${escapeHtml(soonNote(course))}</div>` : ''}`;

  // The Life Coach certification offers fixed-count payment plans. Pay in
  // full is the default; a plan can't be combined with a promo code, which
  // createCheckoutSession also enforces server-side.
  const planHtml = (!enrolled && live && course.slug === '1p-clc') ? `
    <div class="cl-plan" id="cl-plan" style="display:flex;flex-direction:column;gap:6px;margin:10px 0 4px;font-size:13px;">
      <label style="display:flex;gap:8px;align-items:center;cursor:pointer;">
        <input type="radio" name="cl-plan" value="" checked> Pay in full
      </label>
      <label style="display:flex;gap:8px;align-items:center;cursor:pointer;">
        <input type="radio" name="cl-plan" value="6x"> 6 payments of $697
      </label>
      <label style="display:flex;gap:8px;align-items:center;cursor:pointer;">
        <input type="radio" name="cl-plan" value="10x"> 10 payments of $397
      </label>
    </div>` : '';

  // A monthly membership can also offer a yearly price (pricing.annualPrice).
  // Monthly is the default; createCheckoutSession reads the price from the
  // course doc and only takes the choice from here.
  const annual = annualOption(course);
  // Nothing to bill while it is free, so no plan to choose.
  const billingHtml = (!enrolled && live && annual && !p.isFree) ? `
    <div class="cl-plan" id="cl-billing" style="display:flex;flex-direction:column;gap:6px;margin:10px 0 4px;font-size:13px;">
      <label style="display:flex;gap:8px;align-items:center;cursor:pointer;">
        <input type="radio" name="cl-billing" value="month" checked> Monthly · ${escapeHtml(p.label)}
      </label>
      <label style="display:flex;gap:8px;align-items:center;cursor:pointer;">
        <input type="radio" name="cl-billing" value="year"> Annual · ${escapeHtml(fmtMoney(annual.price))}/yr${annual.saves > 0 ? ` (save ${escapeHtml(fmtMoney(annual.saves))})` : ''}
      </label>
    </div>` : '';

  const perks = p.isSubscription
    ? ['A new release every month', 'Everything released so far, while you are a member', 'End your membership anytime from the course page']
    : ['Learn → Rewire → Measure method', 'Self-paced · lifetime access', 'Works on desktop and mobile'];

  return `
    <aside class="cl-buy" id="cl-buy">
      <div class="cl-buy-media">
        <span class="cl-buy-media-mark">${escapeHtml((course.short || course.title).slice(0, 12))}</span>
        <span class="cl-buy-media-eyebrow">${escapeHtml(course.eyebrow || '')}</span>
      </div>
      <div class="cl-buy-body">
        ${priceHtml}
        ${planHtml}
        ${billingHtml}
        ${cta}
        ${!enrolled && _membershipSlugs.has(course.slug) && !isCertification(course.slug, course) ? `
        <div class="cl-price-note" style="margin-top:10px;">Included in <a href="/membership" style="color:inherit;text-decoration:underline;">The One Percent Membership</a>, from $${PLANS.founding.month} a month, with every other course in it.</div>` : ''}
        <div id="cl-cta-msg" class="cl-cta-msg"></div>
        <ul class="cl-buy-perks">
          ${perks.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
        </ul>
        ${live && !p.isFree && !p.isSubscription ? `
        <div class="cl-promo" id="cl-promo">
          <button type="button" class="cl-promo-toggle" id="cl-promo-toggle">Have a promo code?</button>
          <div class="cl-promo-row" id="cl-promo-row" hidden>
            <input type="text" id="cl-promo-input" class="cl-promo-input" placeholder="PROMO CODE"
                   autocomplete="off" autocapitalize="characters" spellcheck="false">
            <button type="button" class="cl-promo-apply" id="cl-promo-apply">Apply</button>
          </div>
          <div class="cl-promo-msg" id="cl-promo-msg"></div>
        </div>` : ''}
        <div class="cl-buy-links">
          <button type="button" class="cl-share" id="cl-share" aria-label="Share this course">Share ↗</button>
        </div>
      </div>
    </aside>`;
}

/**
 * The yearly price a monthly membership offers, or null. `saves` is what a
 * year of monthly payments would cost beyond it.
 */
function annualOption(course) {
  const pr = course.pricing || {};
  if (pr.mode !== 'subscription' || (pr.interval || 'month') !== 'month') return null;
  const price = Number(pr.annualPrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  const monthly = priceInfo(course).amount;
  const saves = typeof monthly === 'number' ? Math.round((monthly * 12 - price) * 100) / 100 : 0;
  return { price, saves };
}

// ─── Behavior ─────────────────────────────────────────────────────────────

function bindAccordion() {
  const btn = document.getElementById('cl-expand-all');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const secs = Array.from(document.querySelectorAll('.cl-sec'));
    const anyClosed = secs.some((s) => !s.open);
    secs.forEach((s) => { s.open = anyClosed; });
    btn.textContent = anyClosed ? 'Collapse all sections' : 'Expand all sections';
  });
}

function bindDescription() {
  const desc = document.getElementById('cl-desc');
  const btn = document.getElementById('cl-desc-more');
  if (!desc || !btn) return;
  // No clamp needed for short descriptions.
  if (desc.scrollHeight <= 320) {
    desc.classList.remove('is-clamped');
    btn.remove();
    return;
  }
  btn.addEventListener('click', () => {
    const clamped = desc.classList.toggle('is-clamped');
    btn.textContent = clamped ? 'Show more ⌄' : 'Show less ⌃';
  });
}

function bindShare(course) {
  const btn = document.getElementById('cl-share');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const url = location.origin + '/course.html?course=' + encodeURIComponent(course.slug);
    try {
      if (navigator.share) {
        await navigator.share({ title: course.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        btn.textContent = '✓ Link copied';
        setTimeout(() => { btn.textContent = 'Share ↗'; }, 2000);
      }
    } catch (e) { /* user dismissed */ }
  });
}

function ctaMsg(text) {
  const el = document.getElementById('cl-cta-msg');
  if (el) el.textContent = text || '';
}

function requireLoginRedirect() {
  location.assign('/login.html?next=' + encodeURIComponent(location.pathname + location.search));
}

// The promo code the buyer has applied (validated server-side first). Passed
// into createCheckoutSession, which re-validates and prices it in — this
// variable is a convenience, never the authority.
let appliedPromo = null;

function bindPromo(course) {
  const toggle = document.getElementById('cl-promo-toggle');
  const row = document.getElementById('cl-promo-row');
  const input = document.getElementById('cl-promo-input');
  const apply = document.getElementById('cl-promo-apply');
  const msg = document.getElementById('cl-promo-msg');
  if (!toggle || !row || !input || !apply) return;

  toggle.addEventListener('click', () => {
    row.hidden = !row.hidden;
    if (!row.hidden) input.focus();
  });
  const applyCode = async () => {
    const code = input.value.trim().toUpperCase();
    if (!code) return;
    if (firebaseReady && !currentUser()) { requireLoginRedirect(); return; }
    apply.disabled = true;
    apply.textContent = '…';
    msg.textContent = '';
    msg.classList.remove('is-error', 'is-ok');
    try {
      const res = await httpsCallable(functions, 'validateCoupon')({
        code, kind: 'course', id: course.slug
      });
      const d = res && res.data;
      appliedPromo = d.code;
      msg.classList.add('is-ok');
      msg.textContent = d.isFree
        ? `${d.code} applied — this enrollment is fully covered.`
        : `${d.code} applied — ${fmtMoney(d.discountedPrice)} instead of ${fmtMoney(d.originalPrice)}.`;
      const enrollBtn = document.getElementById('cl-enroll');
      if (enrollBtn) enrollBtn.textContent = d.isFree ? 'Claim your seat' : 'Enroll now';
    } catch (err) {
      appliedPromo = null;
      msg.classList.add('is-error');
      msg.textContent = err.message || 'That code could not be applied.';
    } finally {
      apply.disabled = false;
      apply.textContent = 'Apply';
    }
  };
  apply.addEventListener('click', applyCode);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCode(); });

  // Promo links: /course.html?course=x&promo=CODE pre-applies the code, so
  // Anthony can hand out one URL instead of a code to type.
  const fromUrl = new URLSearchParams(location.search).get('promo');
  if (fromUrl && firebaseReady && currentUser()) {
    input.value = fromUrl.trim().toUpperCase();
    row.hidden = false;
    applyCode();
  } else if (fromUrl) {
    input.value = fromUrl.trim().toUpperCase();
    row.hidden = false;
  }
}

function fmtMoney(n) {
  return '$' + (Number.isInteger(n) ? n : n.toFixed(2));
}

// Someone without an account pressed Enroll. Most people arriving from an
// email have never signed up, so send them to sign-up (it links to log-in for
// anyone who has an account) and remember that they were joining, and on which
// plan: back on this page with ?join=1, checkout resumes by itself instead of
// asking them to find the button again.
function joinRedirect() {
  const q = new URLSearchParams(location.search);
  q.set('join', '1');
  const billingInput = document.querySelector('input[name="cl-billing"]:checked');
  if (billingInput) q.set('billing', billingInput.value); else q.delete('billing');
  const planInput = document.querySelector('input[name="cl-plan"]:checked');
  if (planInput && planInput.value) q.set('plan', planInput.value); else q.delete('plan');
  location.assign('/signup.html?next=' + encodeURIComponent(location.pathname + '?' + q.toString()));
}

// Back from sign-up (or log-in) with ?join=1: restore the chosen plan and
// carry on to checkout, once. The param is dropped first so a reload or the
// back button from Stripe never starts a second checkout.
function resumeJoin(enrolled) {
  const q = new URLSearchParams(location.search);
  if (q.get('join') !== '1') return;
  const billing = q.get('billing');
  const plan = q.get('plan');
  q.delete('join'); q.delete('billing'); q.delete('plan');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  if (enrolled || (firebaseReady && !currentUser())) return;
  const pick = (name, value) => {
    if (!value) return;
    const el = document.querySelector(`input[name="${name}"][value="${CSS.escape(value)}"]`);
    if (el) el.checked = true;
  };
  pick('cl-billing', billing);
  pick('cl-plan', plan);
  const btn = document.getElementById('cl-enroll');
  if (btn && !btn.disabled) btn.click();
}

function bindEnroll(course) {
  const btn = document.getElementById('cl-enroll');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (firebaseReady && !currentUser()) { joinRedirect(); return; }
    const p = priceInfo(course);
    btn.disabled = true;
    btn.textContent = p.isFree ? 'Enrolling…' : 'Opening secure checkout…';
    try {
      if (p.isFree || !firebaseReady) {
        await enrollInCourse(course.slug);
        location.assign(`/courses.html?course=${encodeURIComponent(course.slug)}`);
      } else {
        const planInput = document.querySelector('input[name="cl-plan"]:checked');
        const plan = planInput && planInput.value ? planInput.value : undefined;
        const billingInput = document.querySelector('input[name="cl-billing"]:checked');
        const billing = billingInput ? billingInput.value : undefined;
        const res = await httpsCallable(functions, 'createCheckoutSession')({
          slug: course.slug,
          plan,
          billing,
          refCode: getRefCode() || undefined,
          couponCode: plan ? undefined : (appliedPromo || undefined)
        });
        const data = res && res.data;
        if (data && data.enrolled) {
          // 100% promo code: enrolled server-side, no payment page.
          location.assign(`/courses.html?course=${encodeURIComponent(course.slug)}`);
          return;
        }
        const url = data && data.url;
        if (!url) throw new Error('Checkout could not be started.');
        location.assign(url);
      }
    } catch (err) {
      console.warn('[course-landing] enroll failed', err);
      btn.disabled = false;
      btn.textContent = p.isFree ? 'Enroll free' : 'Enroll now';
      ctaMsg(err.message || 'Could not start enrollment. Please try again.');
    }
  });
}

function bindNotify(course) {
  const btn = document.getElementById('cl-notify');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (firebaseReady && !currentUser()) { requireLoginRedirect(); return; }
    btn.disabled = true;
    btn.textContent = 'Adding you…';
    try {
      await httpsCallable(functions, 'registerCourseInterest')({ slug: course.slug, title: course.title });
      btn.textContent = "✓ You're on the list";
    } catch (err) {
      console.warn('[course-landing] notify failed', err);
      btn.disabled = false;
      btn.textContent = 'Notify me when enrollment opens';
      ctaMsg(err.message || 'Could not add you to the waitlist. Please try again.');
    }
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────

function notFoundHtml() {
  return `
    <div class="cl-body"><div class="cl-block" style="text-align:center; padding:80px 20px;">
      <h1 class="cl-title" style="font-size:34px;">Course not found</h1>
      <p class="cl-subtitle">This course may have moved or is no longer available.</p>
      <a class="btn btn-primary" href="/courses" style="margin-top:16px; display:inline-block;">Browse the Course Library →</a>
    </div></div>`;
}

async function main() {
  // Publicly viewable — never redirect to login just for looking, and never
  // block rendering on a slow auth handshake (race against a short timeout;
  // the CTA re-checks currentUser() at click time anyway).
  const withTimeout = (p, ms) => Promise.race([
    p, new Promise((resolve) => setTimeout(() => resolve(null), ms))
  ]);

  let user = null;
  if (firebaseReady) {
    try { user = await withTimeout(onAuthReady(), 4000); } catch (e) {}
  }

  // If Firestore is slow/unreachable, render from the built-in registry
  // (getCourses falls back to the seed data automatically).
  try { await withTimeout(loadCourses(), 5000); } catch (e) {}
  try { if (user) await withTimeout(loadEnrollments(), 4000); } catch (e) {}

  const slug = new URLSearchParams(location.search).get('course');
  const course = getCourseBySlug(slug, { includeInactive: false });

  if (!course) {
    root().innerHTML = notFoundHtml();
    return;
  }

  document.title = `${course.title} | The One Percent Academy`;
  if (firebaseReady) await loadMembershipSlugs();
  const enrolled = !!user && isEnrolled(course.slug);

  root().innerHTML = `
    ${heroHtml(course)}
    <div class="cl-body">
      <div class="cl-cols">
        <div class="cl-main">
          ${learnHtml(course)}
          ${methodHtml()}
          ${includesHtml(course)}
          ${curriculumHtml(course)}
          ${requirementsHtml(course)}
          ${descriptionHtml(course)}
          <div id="cl-reviews"></div>
          ${instructorHtml()}
          ${moreCoursesHtml(course)}
        </div>
        ${purchaseCardHtml(course, { enrolled })}
      </div>
    </div>`;

  bindAccordion();
  bindDescription();
  bindShare(course);
  bindEnroll(course);
  bindPromo(course);
  bindNotify(course);
  resumeJoin(enrolled);
  renderReviews(course);

  // Shell + chip. Navigation and sign-out live in the sidebar, so the chip
  // keeps only search, the bell and the avatar.
  try {
    let profile = null;
    if (user) { try { profile = await getUserProfile(user.uid); } catch (e) {} }
    renderShell({ current: 'courses' });
    renderTopbar({ user, profile, role: null, currentPage: null, links: [], withSignOut: false });
  } catch (e) {}
}

main();
