// Members directory — cards showing avatar, name, bio preview, progress %.

import { firebaseReady } from './firebase.js';
import { onAuthReady } from './auth.js';
import { ensureOnboarded } from './onboarding-guard.js';
import { renderTopbar } from './topbar.js';
import { getRoleInfo } from './roles.js';
import { listMembers, getUserProfile, avatarHtml, escapeHtml } from './community.js';
import { PAGE, pageOf, moreLabel } from './paging-core.js';

const $ = (id) => document.getElementById(id);
const TOTAL_MODULES = 7; // 7 completable modules per spec (progress = completedCount / 7)

function memberCardHtml(m) {
  // completedCount may come from members subcollection digest OR from the user doc (owner view).
  const cc = typeof m.completedCount === 'number' ? m.completedCount : 0;
  const pct = Math.min(100, Math.round((cc / TOTAL_MODULES) * 100));
  const role = m.role || null;
  const roleBadge = role === 'owner'
    ? `<span class="c-role-badge c-role-owner">Owner</span>`
    : role === 'admin' ? `<span class="c-role-badge c-role-admin">Admin</span>` : '';
  const bio = m.bio ? escapeHtml(m.bio).slice(0, 120) : 'No bio yet.';
  return `
    <a class="c-member-card" href="/profile?uid=${encodeURIComponent(m.uid)}">
      ${avatarHtml(m, 56)}
      <div class="c-member-name">${escapeHtml(m.displayName || m.email || 'Member')} ${roleBadge}</div>
      <div class="c-member-bio">${bio}</div>
      <div class="c-member-progress">
        <div class="c-progress-bar"><div class="c-progress-fill" style="width:${pct}%"></div></div>
        <span class="c-progress-pct">${pct}%</span>
      </div>
    </a>
  `;
}

async function main() {
  if (!firebaseReady) {
    $('grid').innerHTML = `<div class="auth-error">Firebase is unavailable.</div>`;
    return;
  }
  const u = await onAuthReady();
  if (!u) {
    location.replace('/login.html?next=' + encodeURIComponent('/members.html'));
    return;
  }
  if (!(await ensureOnboarded(u))) return;
  const info = await getRoleInfo();
  const profile = (await getUserProfile(u.uid)) || {};
  const me = {
    uid: u.uid,
    email: u.email,
    displayName: profile.displayName || u.displayName || u.email,
    avatarUrl: profile.avatarUrl || null
  };
  renderTopbar({ user: me, profile, role: info.role, currentPage: 'members' });

  const members = await listMembers({ role: info.role, companyId: info.companyId });
  if (!members.length) {
    $('grid').innerHTML = `
      <div class="c-empty">
        <div class="c-empty-title">No members yet</div>
        <p>Invite teammates from the admin console to see them here.</p>
      </div>`;
    return;
  }

  // Owner: enrich by fetching user docs individually to pull bio/avatar.
  // Company/members subcollection already has displayName/avatar digest; for
  // owner path (all users) we already have full doc data.
  // Members subcollection doesn't include bio/avatarUrl, so each card needs
  // one profile read. That is done a page at a time, for the cards actually
  // on screen, instead of for the whole roster up front.
  const needsEnrich = info.role !== 'owner' && !!info.companyId;
  const enrich = async (list) => {
    if (!needsEnrich) return;
    await Promise.all(list.filter((m) => !m._enriched).map(async (m) => {
      m._enriched = true;
      try {
        const p = await getUserProfile(m.uid);
        if (p) {
          m.bio = p.bio || m.bio || '';
          m.avatarUrl = p.avatarUrl || m.avatarUrl || null;
          m.role = p.role || m.role || null;
        }
      } catch (e) { /* best-effort */ }
    }));
  };

  let shown = PAGE.members;
  const draw = async () => {
    const page = pageOf(members, shown);
    await enrich(page.rows);
    $('grid').innerHTML = page.rows.map(memberCardHtml).join('') + (page.remaining
      ? `<div class="members-more" style="grid-column:1 / -1; text-align:center; padding:8px 0 4px;">
           <button type="button" class="btn btn-secondary" data-members-more>${escapeHtml(moreLabel(page.remaining, PAGE.members, 'members'))}</button>
         </div>` : '');
    const b = $('grid').querySelector('[data-members-more]');
    if (b) b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Loading…';
      shown += PAGE.members;
      await draw();
    });
  };
  await draw();
}

main();
