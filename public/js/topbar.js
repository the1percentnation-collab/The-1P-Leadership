// Shared topbar renderer (Phase 3 follow-up).
//
// Replaces the per-page renderChip() boilerplate with one call site:
//
//   import { renderTopbar, defaultTopbarLinks } from './topbar.js';
//
//   renderTopbar({
//     user: u,
//     profile,                       // { displayName, avatarUrl } | null
//     role: info.role,               // 'owner' | 'admin' | 'user' | null
//     currentPage: 'crm',            // omit the page's own self-link
//   });
//
// Pages that want a non-default link set pass `links: [...]` (each entry
// is `{ href, label }`). A `withBell: false` flag disables the bell on
// pages where notifications would be noise (e.g. resource pages on
// public sub-domains).
//
// The bell + unread popover live entirely inside this module so every
// page benefits from the inbox without each one re-implementing the
// listener. Cost per page: one bounded onSnapshot (limit 20) on the
// caller's notifications subcollection.

import { auth, db, functions, firebaseReady } from './firebase.js';
import { signOut } from './auth.js';
import { cachedRoleInfo } from './roles.js';
import { mountConsoleShell } from './academy-shell.js';
import { mountMobileNav } from './mobile-nav.js';
import {
  collection, doc, query, where, orderBy, limit, onSnapshot, updateDoc
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

// ────────────────────────────────────────────────────────────────
// Default link set
// ────────────────────────────────────────────────────────────────

const ALL_LINKS = [
  { key: 'dashboard',  href: '/dashboard.html', label: 'Dashboard' },
  { key: 'community',  href: '/community.html', label: 'Community' },
  { key: 'members',    href: '/members.html',   label: 'Members' },
  { key: 'profile',    href: '/profile.html',   label: 'Profile' },
  { key: 'crm',        href: '/crm.html',       label: 'CRM',       requires: 'admin' },
  { key: 'campaigns',  href: '/campaigns.html', label: 'Campaigns', requires: 'admin' },
  { key: 'admin',      href: '/admin.html',     label: 'Admin',     requires: 'admin' },
  { key: 'owner',      href: '/owner.html',     label: 'Owner',     requires: 'owner' }
];

function roleAllows(roleRequired, role) {
  if (!roleRequired) return true;
  if (roleRequired === 'admin') return role === 'admin' || role === 'owner';
  if (roleRequired === 'owner') return role === 'owner';
  return true;
}

// Privileged destinations live in the sidebar (academy-shell.js, and the CRM
// shell's own rail), not the topbar. Their hrefs are still dropped from the
// chip links so no page's topbar grows a second route to them.
const PRIVILEGED_HREFS = [
  '/crm.html', '/manage-store.html', '/manage-courses.html', '/manage-library.html',
  '/manage-products.html', '/manage-announcements.html', '/manage-affiliates.html',
  '/certification-admin.html', '/admin.html', '/beta-admin.html', '/scorecards.html', '/agreements.html', '/owner.html'
];

/**
 * Returns the role-aware default link set with the active page filtered out.
 * `currentPage` is one of the keys in ALL_LINKS (e.g. 'community', 'crm').
 */
export function defaultTopbarLinks({ role = null, currentPage = null } = {}) {
  return ALL_LINKS
    .filter((l) => roleAllows(l.requires, role))
    .filter((l) => l.key !== currentPage)
    .map(({ href, label }) => ({ href, label }));
}

// ────────────────────────────────────────────────────────────────
// Avatar (kept inline so topbar.js doesn't import community.js — that
// module pulls firebase-storage and avatar uploads, which not every
// page should pay for at load time).
// ────────────────────────────────────────────────────────────────

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initials(name) {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/);
  return (parts.slice(0, 2).map((p) => p[0] || '').join('').toUpperCase()) || '?';
}

function avatarHtml(profile, size = 28) {
  const name = (profile && (profile.displayName || profile.authorName)) || '';
  const src = profile && (profile.avatarUrl || profile.authorAvatar);
  const s = `width:${size}px; height:${size}px; font-size:${Math.round(size * 0.38)}px;`;
  if (src) return `<div class="c-avatar" style="${s}"><img src="${escapeHtml(src)}" alt="" loading="lazy"></div>`;
  return `<div class="c-avatar c-avatar-initials" style="${s}">${escapeHtml(initials(name))}</div>`;
}

function fmtRelative(ts) {
  if (!ts) return 'just now';
  const ms = ts.toMillis ? ts.toMillis() : (ts instanceof Date ? ts.getTime() : Number(ts));
  if (!ms) return 'just now';
  const diff = Date.now() - ms;
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  try { return new Date(ms).toLocaleDateString(); } catch (e) { return `${d}d ago`; }
}

// ────────────────────────────────────────────────────────────────
// Bell — unread notifications listener + popover
// ────────────────────────────────────────────────────────────────

const bellState = {
  unsub: null,
  unread: [],
  showing: false,
  mountId: null,
  outsideClickBound: false
};

// Line icons drawn on a 24px grid, stroked in currentColor so each row's tone
// class sets the color. Same style as the bell and search buttons.
const NOTIF_ICON_PATHS = {
  like: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  comment: '<path d="M5 5h14v10h-9l-4 4v-4H5z"/>',
  new_thread: '<path d="M4 6h16M4 12h10M4 18h7"/><path d="M18 14v6M15 17h6"/>',
  mention: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.3 6.7"/>',
  channel_request: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M13.5 9.5l2 2"/>',
  channel_access_granted: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>',
  channel_access_denied: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  course_reminder: '<circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2.5 1.5M10 3h4"/>',
  course_deadline: '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/>',
  hot_lead: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2-4.2.3 1.6 1 2.4 2 2.7-.4-2.8.2-5.8 1-8.5z"/>',
  new_signup: '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6"/>',
  license_renewal: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 10h8M8 14h5"/>',
  plan_checkin: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
  plan_review: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.8"/>',
  plan_shared: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 7.5a3 3 0 0 1 0 5.5M17.5 19a5.5 5.5 0 0 0-2-4.2"/>',
  announcement: '<path d="M4 10v4h3l8 4V6l-8 4H4zM18.5 9.5a3.5 3.5 0 0 1 0 5"/>',
  course_granted: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5v4.5c3 2.4 8 2.4 11 0v-4.5M21.5 9.5V14"/>',
  default: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>'
};

// hot: someone reached for them or a clock is running. win: something was
// given to them. Everything else stays neutral.
const NOTIF_TONES = {
  like: 'hot',
  mention: 'hot',
  announcement: 'hot',
  course_deadline: 'hot',
  plan_review: 'hot',
  course_granted: 'win',
  new_signup: 'win',
  channel_access_granted: 'win'
};

function notifIcon(type) {
  const paths = NOTIF_ICON_PATHS[type] || NOTIF_ICON_PATHS.default;
  const tone = NOTIF_TONES[type] || 'neutral';
  return `<span class="c-notif-icon c-notif-icon--${tone}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg></span>`;
}

function channelLabel(n) {
  return escapeHtml(n.channelName || n.category || 'a channel');
}

function notifLine(n) {
  const who = escapeHtml(n.fromName || 'Someone');
  if (n.type === 'announcement') return escapeHtml(n.title || 'New announcement');
  if (n.type === 'course_granted') return `You've been added to ${escapeHtml(n.title || 'a new course')}`;
  if (n.type === 'like') return `${who} liked your post`;
  if (n.type === 'comment') return `${who} commented on your post`;
  if (n.type === 'mention') return `${who} mentioned you`;
  if (n.type === 'new_thread') {
    const count = Number(n.threadCount) || 1;
    return count > 1
      ? `${count} new threads in ${channelLabel(n)}`
      : `${who} posted in ${channelLabel(n)}`;
  }
  if (n.type === 'channel_request') return `${who} requested access to ${channelLabel(n)}`;
  if (n.type === 'channel_access_granted') return `You now have access to ${channelLabel(n)}`;
  if (n.type === 'channel_access_denied') return `Your request for ${channelLabel(n)} wasn't approved`;
  if (n.type === 'course_reminder') return `Time to get to work: ${who}`;
  if (n.type === 'course_deadline') return `Deadline check-in: ${who}`;
  if (n.type === 'plan_checkin') return `Weekly check-in: ${escapeHtml(n.title || 'your goal')}`;
  if (n.type === 'plan_review') return `Time to review: ${escapeHtml(n.title || 'your goal')}`;
  if (n.type === 'plan_shared') return `${who} shared a goal with you`;
  // CRM and licensing notices carry their own headline.
  if (n.type === 'hot_lead') return escapeHtml(n.title || 'A hot lead came in');
  if (n.type === 'new_signup') return escapeHtml(n.title || 'Someone signed up');
  if (n.type === 'license_renewal') return escapeHtml(n.title || 'Your license is due for renewal');
  if (n.title) return escapeHtml(n.title);
  return `${who} did something`;
}

/** Channel-access notifications carry no postId — link to the channel itself. */
function isChannelNotif(n) {
  return !!n && typeof n.type === 'string' && n.type.startsWith('channel_');
}

function notifHref(n) {
  // Course work reminders and announcements carry their own site-relative
  // link. Only same-site paths are honored: a bell click never leaves the portal.
  if (n && typeof n.link === 'string' && n.link.startsWith('/') && !n.link.startsWith('//')) return n.link;
  if (n && n.type === 'announcement') return '/dashboard';
  if (isChannelNotif(n) && n.category) {
    return `/community.html?channel=${encodeURIComponent(n.category)}`;
  }
  if (!n || !n.postId) return '/community.html';
  const channel = n.category || 'general';
  return `/community.html?channel=${encodeURIComponent(channel)}#post-${encodeURIComponent(n.postId)}`;
}

function getBadgeEl() {
  const root = bellState.mountId ? document.getElementById(bellState.mountId) : null;
  return root ? root.querySelector('#bell-badge') : null;
}

function getPopoverEl() {
  const root = bellState.mountId ? document.getElementById(bellState.mountId) : null;
  return root ? root.querySelector('#notif-popover') : null;
}

// The bell has to be hard to miss when something is waiting: it glows red
// while anything is unread, swings once when a new one arrives mid-session,
// and the tab title carries the count so it shows from other tabs too.
let lastBellCount = null;
let baseTitle = null;

function renderBellBadge() {
  const badge = getBadgeEl();
  if (!badge) return;
  const count = bellState.unread.length;
  const bell = badge.closest('.c-bell');

  if (baseTitle == null) baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
  document.title = count > 0 ? `(${count >= 20 ? '20+' : count}) ${baseTitle}` : baseTitle;

  if (bell) {
    bell.classList.toggle('has-unread', count > 0);
    bell.setAttribute('aria-label', count > 0 ? `Notifications, ${count} unread` : 'Notifications');
    // Not on first paint: only something that arrives while they are here.
    if (lastBellCount != null && count > lastBellCount) {
      bell.classList.remove('ring');
      void bell.offsetWidth;
      bell.classList.add('ring');
      bell.addEventListener('animationend', () => bell.classList.remove('ring'), { once: true });
    }
  }
  lastBellCount = count;

  if (count <= 0) {
    badge.hidden = true;
    badge.textContent = '0';
    return;
  }
  badge.hidden = false;
  badge.textContent = count >= 20 ? '20+' : String(count);
}

function renderNotifPopover() {
  const pop = getPopoverEl();
  if (!pop) return;
  const rows = bellState.unread;
  const headerHtml = `
    <div class="c-notif-head">
      <span class="c-notif-title">Notifications</span>
      <button class="c-notif-mark-all" id="notif-mark-all" ${rows.length ? '' : 'disabled'}>Mark all read</button>
    </div>
  `;
  const bodyHtml = rows.length ? rows.map((n) => {
    // Access requests are actionable from the bell so staff can approve from a
    // phone without opening the community page. The buttons sit inside the <a>,
    // so their handlers must stopPropagation or the row navigates away.
    // When the channel asks applicants questions, DON'T offer a one-tap Approve
    // here — the answers don't fit in a notification row, and approving an
    // application you haven't read defeats the point of collecting one. Those
    // link through to the channel's review panel instead.
    const isRequest = n.type === 'channel_request' && n.category && n.fromUid;
    const hasAnswers = isRequest && Number(n.answerCount || 0) > 0;
    const actions = !isRequest ? '' : hasAnswers
      ? `<div class="c-notif-actions">
           <span class="c-notif-review">Open the channel to read their answers →</span>
         </div>`
      : `<div class="c-notif-actions">
           <button class="c-notif-approve" data-approve="${escapeHtml(n.category)}" data-uid="${escapeHtml(n.fromUid)}" data-notif-id="${escapeHtml(n.id)}">Approve</button>
           <button class="c-notif-deny" data-deny="${escapeHtml(n.category)}" data-uid="${escapeHtml(n.fromUid)}" data-notif-id="${escapeHtml(n.id)}">Deny</button>
         </div>`;
    return `
    <a class="c-notif-row unread" data-notif="${escapeHtml(n.id)}" href="${escapeHtml(notifHref(n))}">
      ${notifIcon(n.type)}
      ${avatarHtml({ avatarUrl: n.fromAvatar, displayName: n.fromName }, 28)}
      <div class="c-notif-body">
        <div class="c-notif-line">${notifLine(n)}</div>
        ${n.preview ? `<div class="c-notif-preview">${escapeHtml(n.preview)}</div>` : ''}
        <div class="c-notif-time">${fmtRelative(n.createdAt)}</div>
        ${actions}
      </div>
    </a>`;
  }).join('') : `<div class="c-notif-empty">You're all caught up.</div>`;
  pop.innerHTML = headerHtml + `<div class="c-notif-list">${bodyHtml}</div>`;

  pop.querySelectorAll('.c-notif-row').forEach((a) => {
    a.addEventListener('click', async (e) => {
      const id = a.dataset.notif;
      // Mark read in the background; let the navigation proceed.
      try { await markNotifReadById(id); } catch (er) {}
      bellState.showing = false;
      pop.hidden = true;
      // The default <a href> navigates to /community.html?channel=…#post-…
      // which community-page.js handles via its hashchange + initial-hash code.
    });
  });

  pop.querySelectorAll('[data-approve], [data-deny]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      // Keep the row from navigating and the popover from closing.
      e.preventDefault();
      e.stopPropagation();
      const approve = btn.hasAttribute('data-approve');
      const channelKey = btn.getAttribute(approve ? 'data-approve' : 'data-deny');
      const uid = btn.dataset.uid;
      const row = btn.closest('.c-notif-body');
      btn.disabled = true;
      try {
        const call = httpsCallable(functions, 'decideChannelAccess');
        await call({ channelKey, uid, approve });
        if (row) {
          row.querySelector('.c-notif-actions').outerHTML =
            `<div class="c-notif-decided">${approve ? 'Approved ✓' : 'Denied'}</div>`;
        }
        try { await markNotifReadById(btn.dataset.notifId); } catch (er) {}
      } catch (err) {
        btn.disabled = false;
        if (row) {
          const holder = row.querySelector('.c-notif-actions');
          if (holder) holder.insertAdjacentHTML('beforeend',
            `<span class="c-notif-err">${escapeHtml(err.message || 'Failed')}</span>`);
        }
      }
    });
  });

  const markAll = pop.querySelector('#notif-mark-all');
  if (markAll) markAll.addEventListener('click', async () => {
    const ids = bellState.unread.map((n) => n.id);
    await Promise.all(ids.map((id) => markNotifReadById(id).catch(() => {})));
  });
}

async function markNotifReadById(notifId) {
  const user = auth && auth.currentUser;
  if (!user || !notifId || !firebaseReady) return;
  try {
    await updateDoc(doc(db, 'users', user.uid, 'notifications', notifId), { read: true });
  } catch (e) {
    console.warn('[topbar] markNotifRead failed', e);
  }
}

// ────────────────────────────────────────────────────────────────
// New-course popup. A course grant (beta approval, comp) writes an unread
// `course_granted` notification; the first page they load after that shows
// it as a modal. Rides the bell listener above, so it costs no extra reads,
// and it appears live if the grant lands while they are signed in. Either
// button marks it read, which is what keeps it from showing twice.
// ────────────────────────────────────────────────────────────────

let courseWelcomeOpen = false;

function maybeShowCourseWelcome() {
  if (courseWelcomeOpen) return;
  const n = bellState.unread.find((x) => x.type === 'course_granted');
  if (!n) return;
  courseWelcomeOpen = true;

  const href = notifHref(n);
  const img = typeof n.image === 'string' && /^(https:\/\/|\/)/.test(n.image) ? n.image : null;
  const overlay = document.createElement('div');
  overlay.className = 'c-welcome-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'c-welcome-title');
  overlay.innerHTML = `
    <div class="c-welcome-card">
      ${img ? `<div class="c-welcome-art"><img src="${escapeHtml(img)}" alt="" onerror="this.parentNode.remove()"></div>` : ''}
      <div class="c-welcome-body">
        <div class="c-welcome-kicker">New course unlocked</div>
        <h2 class="c-welcome-title" id="c-welcome-title">${escapeHtml(n.title || 'A new course')}</h2>
        <p class="c-welcome-text">${escapeHtml(n.preview || "You've been added to this course. It's in your library now and ready when you are.")}</p>
        <div class="c-welcome-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-welcome="later">Later</button>
          <a class="btn btn-primary btn-sm" data-welcome="go" href="${escapeHtml(href)}">Start the course →</a>
        </div>
      </div>
    </div>`;

  const close = async () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    await markNotifReadById(n.id);
    courseWelcomeOpen = false;
  };
  function onKey(e) { if (e.key === 'Escape') close(); }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-welcome="later"]')) close();
  });
  overlay.querySelector('[data-welcome="go"]').addEventListener('click', (e) => {
    e.preventDefault();
    close().finally(() => { location.href = href; });
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  overlay.querySelector('[data-welcome="go"]').focus();
}

function bindBellHandlers() {
  const root = document.getElementById(bellState.mountId);
  if (!root) return;
  const btn = root.querySelector('#btn-bell');
  if (btn) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = getPopoverEl();
      if (!pop) return;
      bellState.showing = !bellState.showing;
      if (bellState.showing) {
        renderNotifPopover();
        pop.hidden = false;
      } else {
        pop.hidden = true;
      }
    });
  }
  if (!bellState.outsideClickBound) {
    bellState.outsideClickBound = true;
    document.addEventListener('click', (e) => {
      if (!bellState.showing) return;
      const pop = getPopoverEl();
      const rootNow = document.getElementById(bellState.mountId);
      if (!pop || !rootNow) return;
      const bellBtn = rootNow.querySelector('#btn-bell');
      if (pop.contains(e.target) || (bellBtn && bellBtn.contains(e.target))) return;
      bellState.showing = false;
      pop.hidden = true;
    });
  }
}

function startBellListener(uid) {
  if (bellState.unsub) { try { bellState.unsub(); } catch (e) {} bellState.unsub = null; }
  if (!firebaseReady || !uid) return;
  const q = query(
    collection(db, 'users', uid, 'notifications'),
    where('read', '==', false),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  bellState.unsub = onSnapshot(q, (snap) => {
    bellState.unread = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderBellBadge();
    if (bellState.showing) renderNotifPopover();
    maybeShowCourseWelcome();
  }, (err) => {
    console.warn('[topbar] notifications listener error', err);
    bellState.unread = [];
    renderBellBadge();
  });
}

// ────────────────────────────────────────────────────────────────
// Search overlay — command-palette-style search across posts +
// people. Triggered by the topbar 🔍 button or Cmd/Ctrl-K. Calls
// the searchPosts and searchMembers callables in parallel.
// ────────────────────────────────────────────────────────────────

const searchState = {
  open: false,
  overlay: null,
  debounce: null,
  lastQuery: '',
  keyboundGlobal: false
};

function notifHrefForSearchPost(p) {
  if (!p || !p.id) return '/community.html';
  const ch = p.category || 'general';
  return `/community.html?channel=${encodeURIComponent(ch)}#post-${encodeURIComponent(p.id)}`;
}

function relativeTimeShort(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

// Exported so the Academy shell's own search field can open the same overlay
// rather than reimplementing member/post search beside it.
export function openSearch() { openSearchOverlay(); }

function openSearchOverlay() {
  if (searchState.open) return;
  if (!firebaseReady || !functions) return;

  const overlay = document.createElement('div');
  overlay.className = 'c-search-overlay';
  overlay.id = 'c-search-overlay';
  overlay.innerHTML = `
    <div class="c-search-card" role="dialog" aria-label="Search">
      <div class="c-search-input-row">
        <span class="c-search-icon-lg">🔍</span>
        <input id="c-search-input" class="c-search-input" type="text"
               placeholder="Search posts and people…" autocomplete="off"
               spellcheck="false">
        <span class="c-search-kbd">esc</span>
      </div>
      <div class="c-search-results" id="c-search-results">
        <div class="c-search-hint">Type at least 2 characters to search.</div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  searchState.overlay = overlay;
  searchState.open = true;

  const input = document.getElementById('c-search-input');
  setTimeout(() => input && input.focus(), 0);

  const close = () => {
    if (searchState.debounce) { clearTimeout(searchState.debounce); searchState.debounce = null; }
    if (searchState.overlay) searchState.overlay.remove();
    searchState.overlay = null;
    searchState.open = false;
    searchState.lastQuery = '';
  };

  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', function escClose(e) {
    if (e.key === 'Escape') {
      close();
      document.removeEventListener('keydown', escClose);
    }
  });

  input.addEventListener('input', () => {
    const q = input.value.trim();
    if (searchState.debounce) clearTimeout(searchState.debounce);
    if (!q || q.length < 2) {
      renderSearchResults({ posts: [], people: [], hint: 'Type at least 2 characters to search.' });
      return;
    }
    renderSearchResults({ loading: true });
    searchState.debounce = setTimeout(() => runSearch(q), 220);
  });
}

async function runSearch(q) {
  if (q === searchState.lastQuery && searchState.lastQuery !== '') return;
  searchState.lastQuery = q;
  try {
    const [postsRes, peopleRes] = await Promise.all([
      httpsCallable(functions, 'searchPosts')({ query: q }).then((r) => r.data).catch(() => ({ results: [] })),
      httpsCallable(functions, 'searchMembers')({ query: q }).then((r) => r.data).catch(() => ({ results: [] }))
    ]);
    renderSearchResults({
      posts: (postsRes && postsRes.results) || [],
      people: (peopleRes && peopleRes.results) || []
    });
  } catch (err) {
    renderSearchResults({ posts: [], people: [], hint: 'Search failed. Try again.' });
  }
}

function renderSearchResults({ posts = [], people = [], loading = false, hint = null }) {
  const root = document.getElementById('c-search-results');
  if (!root) return;
  if (loading) {
    root.innerHTML = `<div class="c-search-hint">Searching…</div>`;
    return;
  }
  if (hint && !posts.length && !people.length) {
    root.innerHTML = `<div class="c-search-hint">${escapeHtml(hint)}</div>`;
    return;
  }
  if (!posts.length && !people.length) {
    root.innerHTML = `<div class="c-search-hint">No matches.</div>`;
    return;
  }

  const peopleHtml = people.length ? `
    <div class="c-search-section">
      <div class="c-search-section-title">People</div>
      ${people.slice(0, 5).map((p) => `
        <a class="c-search-row" href="/profile?uid=${encodeURIComponent(p.uid)}">
          ${avatarHtml({ avatarUrl: p.avatarUrl, displayName: p.displayName }, 28)}
          <div class="c-search-row-body">
            <div class="c-search-row-title">${escapeHtml(p.displayName || 'Unknown')}</div>
          </div>
          <span class="c-search-row-meta">profile</span>
        </a>
      `).join('')}
    </div>
  ` : '';

  const postsHtml = posts.length ? `
    <div class="c-search-section">
      <div class="c-search-section-title">Posts</div>
      ${posts.slice(0, 5).map((p) => `
        <a class="c-search-row" href="${escapeHtml(notifHrefForSearchPost(p))}">
          ${avatarHtml({ avatarUrl: p.authorAvatar, displayName: p.authorName }, 28)}
          <div class="c-search-row-body">
            <div class="c-search-row-title">${escapeHtml((p.text || '').slice(0, 80))}${(p.text || '').length > 80 ? '…' : ''}</div>
            <div class="c-search-row-sub">${escapeHtml(p.authorName || 'Unknown')} · #${escapeHtml(p.category || 'general')} · ${escapeHtml(relativeTimeShort(p.createdAt))}</div>
          </div>
          <span class="c-search-row-meta">${p.likeCount || 0} ❤</span>
        </a>
      `).join('')}
    </div>
  ` : '';

  root.innerHTML = peopleHtml + postsHtml;
}

// ────────────────────────────────────────────────────────────────
// renderTopbar — the public entry point
// ────────────────────────────────────────────────────────────────

/**
 * Paint the user-chip and (optionally) wire up the notification bell.
 * Idempotent — safe to call again on role / profile change.
 */
export function renderTopbar({
  user,
  profile = null,
  role = null,
  currentPage = null,
  links = null,
  mountId = 'user-chip',
  withBell = true,
  withSearch = true,
  withSignOut = true,
  signOutLabel = 'Sign out'
} = {}) {
  const chip = document.getElementById(mountId);
  if (!chip || !user) return;

  const linkSet = (links || defaultTopbarLinks({ role, currentPage }))
    .filter((l) => !PRIVILEGED_HREFS.includes(l.href));
  const linksHtml = linkSet.map((l) =>
    `<a class="user-chip-link" href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`
  ).join('');

  // Staff on a console page get the Academy sidebar, which is where every
  // Owner / Admin tool lives. No-op for members and on pages that already
  // have a rail (the shell pages draw their own; the CRM has its own).
  mountConsoleShell(role);
  // Phones get a bottom tab bar instead of the rail and chip links.
  mountMobileNav({ role });

  const displayName = (profile && profile.displayName) || user.displayName || user.email || '';
  const avatarObj = {
    displayName,
    avatarUrl: (profile && profile.avatarUrl) || null
  };
  const avatarHtmlStr = `<a href="/profile" class="c-avatar-link" title="Your profile">${avatarHtml(avatarObj, 28)}</a>`;

  const bellHtml = withBell ? `
    <button class="c-bell" id="btn-bell" title="Notifications" aria-label="Notifications">
      <svg class="c-bell-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/>
        <path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>
        <path class="c-bell-core" d="M12 9.5v3.5"/>
      </svg>
      <span class="c-bell-badge" id="bell-badge" hidden>0</span>
    </button>
    <div class="c-notif-popover" id="notif-popover" hidden></div>
  ` : '';

  const searchHtml = withSearch ? `
    <button class="c-search-btn" id="btn-search" title="Search" aria-label="Search">
      <svg class="c-search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="10.5" cy="10.5" r="6"/>
        <path d="M15 15l5 5"/>
      </svg>
    </button>
  ` : '';

  const signOutHtml = withSignOut
    ? `<button class="btn btn-ghost" id="btn-signout">${escapeHtml(signOutLabel)}</button>`
    : '';

  chip.innerHTML = `
    ${linksHtml}
    ${searchHtml}
    ${bellHtml}
    ${avatarHtmlStr}
    <span class="user-chip-email">${escapeHtml(displayName)}</span>
    ${signOutHtml}
  `;

  if (withSignOut) {
    const out = chip.querySelector('#btn-signout');
    if (out) out.addEventListener('click', async () => {
      try { await signOut(); } catch (e) {}
      location.replace('/login.html');
    });
  }

  if (withSearch) {
    const sb = chip.querySelector('#btn-search');
    if (sb) sb.addEventListener('click', openSearchOverlay);
    if (!searchState.keyboundGlobal) {
      searchState.keyboundGlobal = true;
      document.addEventListener('keydown', (e) => {
        // Cmd/Ctrl-K opens search from anywhere.
        const isMac = navigator.platform.toUpperCase().includes('MAC');
        const meta = isMac ? e.metaKey : e.ctrlKey;
        if (meta && (e.key === 'k' || e.key === 'K')) {
          e.preventDefault();
          openSearchOverlay();
        }
      });
    }
  }

  if (withBell) {
    bellState.mountId = mountId;
    bindBellHandlers();
    startBellListener(user.uid);
  }

  // On mobile the tabs row scrolls horizontally — bring the active tab into view.
  requestAnimationFrame(() => {
    const activeTab = document.querySelector('.academy-tab.active');
    if (activeTab) {
      try { activeTab.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) {}
    }
  });
}

/**
 * First-paint topbar. Call this as soon as auth resolves, BEFORE any page data
 * loads — on console pages it mounts the staff sidebar, which is the only
 * route into the other consoles. Painting it last meant one slow or failed
 * Firestore read left the page without navigation.
 *
 * Role comes from the synchronous localStorage cache, so a returning admin gets
 * the sidebar immediately. Pass `role: null` (the default for a first-ever load)
 * and it simply appears when the page's own `renderTopbar` call lands with the
 * authoritative role. Safe to call twice — `renderTopbar` is idempotent.
 */
export function renderTopbarEarly(opts = {}) {
  const cached = cachedRoleInfo();
  renderTopbar({ role: cached ? cached.role : null, ...opts });
}

/** Stop any active bell listener. Call from `beforeunload` or on signout. */
export function teardownTopbar() {
  if (bellState.unsub) { try { bellState.unsub(); } catch (e) {} }
  bellState.unsub = null;
  bellState.unread = [];
  bellState.showing = false;
}
