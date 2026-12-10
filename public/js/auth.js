// Auth module — login, signup, Google OAuth, password reset, invite-code flow, signout.
// Exposes `onAuthReady(cb)` which resolves once the first auth state fires.

import { auth, db, functions, firebaseReady } from './firebase.js';
import { startSessionGuard } from './session.js';
import { clearRoleCache } from './roles.js';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signOut as fbSignOut,
  updateProfile,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import {
  doc, getDoc, setDoc, serverTimestamp, arrayRemove
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

const OWNER_EMAIL = 'the1percentnation@gmail.com';

// Course progress, lesson notes and workbook answers are cached in this
// browser under keys that carry no account id. When a DIFFERENT account signs
// in on the same browser, that cache belongs to someone else: left in place it
// was shown to the new account and uploaded into their record. It is cleared
// here, before any page code reads it. The same account signing back in keeps
// its cache, so nothing a member wrote on this device is lost.
const LAST_UID_KEY = '1p_last_uid';
// Reading and listening positions belong here too: a new buyer on a browser
// someone else had used was opened on that person's last chapter, with the
// library showing the book 96% finished.
const ACCOUNT_KEYS = ['1p_clc_state', 'icant-course-v1', '1p_listen_last'];
const ACCOUNT_PREFIXES = ['1p_note_', '1p_course_progress_', '1p_wb_', '1p_book_pos_'];
function forgetOtherAccountsLocalData(uid) {
  try {
    const last = localStorage.getItem(LAST_UID_KEY);
    if (last && last !== uid) {
      const doomed = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (ACCOUNT_KEYS.includes(k) || ACCOUNT_PREFIXES.some((p) => k.startsWith(p)))) doomed.push(k);
      }
      doomed.forEach((k) => localStorage.removeItem(k));
    }
    localStorage.setItem(LAST_UID_KEY, uid);
  } catch (e) { /* storage blocked: nothing cached to leak */ }
}

let _authReadyResolve;
const _authReadyPromise = new Promise((r) => { _authReadyResolve = r; });
let _currentUser = null;

if (firebaseReady) {
  onAuthStateChanged(auth, (u) => {
    _currentUser = u;
    if (u) forgetOtherAccountsLocalData(u.uid);
    _authReadyResolve(u);
  });
} else {
  // If Firebase failed to init, resolve immediately with null so callers don't hang.
  _authReadyResolve(null);
}

export function onAuthReady(cb) {
  if (typeof cb === 'function') _authReadyPromise.then(cb);
  return _authReadyPromise;
}

export function currentUser() {
  return _currentUser;
}

// Ensure a users/{uid} doc exists. Creates with owner role if email matches bootstrap email.
export async function ensureUserDoc(user, extra = {}) {
  if (!user) return null;
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  const isOwnerEmail = (user.email || '').toLowerCase() === OWNER_EMAIL;
  if (!snap.exists()) {
    const data = {
      email: user.email || null,
      displayName: user.displayName || extra.displayName || null,
      role: isOwnerEmail ? 'owner' : (extra.role || 'user'),
      companyId: extra.companyId || null,
      tier: extra.tier || 'individual',
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp()
    };
    await setDoc(ref, data);
    return data;
  } else {
    // Touch lastActiveAt; upgrade role to owner for the bootstrap email if missing.
    const patch = { lastActiveAt: serverTimestamp() };
    const cur = snap.data();
    if (isOwnerEmail && cur.role !== 'owner') patch.role = 'owner';
    await setDoc(ref, patch, { merge: true });
    return { ...cur, ...patch };
  }
}

export async function loginEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  await ensureUserDoc(cred.user);
  return cred.user;
}

export async function signupEmail({ email, password, displayName, inviteCode, communityInviteToken }) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (displayName) {
    try { await updateProfile(cred.user, { displayName }); } catch (e) {}
  }
  await ensureUserDoc(cred.user, { displayName });

  // The account now exists. From here, nothing may throw out of this function:
  // the caller treats a rejection as "sign-up failed" and stays on the form,
  // but retrying then hits auth/email-already-in-use, so the user is stranded
  // signed-in on the signup page with no way forward. A bad or used invite
  // code is reported back as a warning instead, and the caller continues into
  // the app.
  let inviteWarning = null;
  if (inviteCode) {
    try {
      await acceptInvite(inviteCode);
    } catch (e) {
      console.warn('[auth] invite accept failed', e);
      inviteWarning = (e && e.message)
        ? `Your account was created, but the invite code could not be applied: ${e.message}`
        : 'Your account was created, but the invite code could not be applied.';
    }
  }
  if (communityInviteToken) {
    try { await acceptCommunityInvite(communityInviteToken); }
    catch (e) { console.warn('[auth] community invite accept failed', e); }
  }
  // Callers that care can read `inviteWarning` off the returned user object.
  if (inviteWarning) {
    try { cred.user.inviteWarning = inviteWarning; } catch (e) { /* non-fatal */ }
  }
  return cred.user;
}

export async function loginGoogle() {
  const provider = new GoogleAuthProvider();
  // Always show the account chooser so users with multiple Google accounts
  // can pick one instead of being silently signed in with the last-used one.
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  await ensureUserDoc(cred.user);
  return cred.user;
}

export async function resetPassword(email) {
  return sendPasswordResetEmail(auth, email);
}

export async function signOut() {
  // Drop the cached role first — after sign-out there is no currentUser to key it by.
  try { clearRoleCache(); } catch (e) {}
  // Stop this device's push notifications for the account that is leaving,
  // so a shared device does not keep showing their alerts to the next person.
  try {
    const token = localStorage.getItem('fcmTokenHere');
    const u = auth.currentUser;
    if (u && token && token !== 'off') {
      await setDoc(doc(db, 'users', u.uid), { fcmTokens: arrayRemove(token) }, { merge: true });
      localStorage.removeItem('fcmTokenHere');
    }
  } catch (e) { /* best effort; sign-out must still happen */ }
  return fbSignOut(auth);
}

export async function acceptInvite(code) {
  const call = httpsCallable(functions, 'acceptInvite');
  const res = await call({ code });
  return res.data;
}

export async function acceptCommunityInvite(token) {
  const call = httpsCallable(functions, 'acceptCommunityInvite');
  const res = await call({ token });
  return res.data;
}

export async function createCommunityInvite(opts = {}) {
  const call = httpsCallable(functions, 'createCommunityInvite');
  const res = await call(opts);
  return res.data;
}

/**
 * The signed-in member's own referral link + running totals.
 * Returns { token, url, joined, activated, pointsEarned, pointsPerReferral }.
 * The token is stable — the server mints it once and returns the same one
 * forever, so a member's referrals never split across codes.
 */
export async function getMyReferralCode() {
  const call = httpsCallable(functions, 'getMyReferralCode');
  const res = await call({});
  return res.data;
}

export async function bootstrapOwner() {
  const call = httpsCallable(functions, 'bootstrapOwner');
  const res = await call({});
  // Force token refresh so the new custom claim is visible.
  try { await auth.currentUser.getIdToken(true); } catch (e) {}
  return res.data;
}

// Redirect helper used by pages that require auth.
export async function requireAuth(redirectTo = '/login.html') {
  const u = await onAuthReady();
  if (!u) {
    const next = encodeURIComponent(location.pathname + location.search);
    location.replace(`${redirectTo}?next=${next}`);
    return null;
  }
  // Enforce idle + absolute session limits on every authenticated page. This
  // may itself sign the user out and redirect if the session has already
  // expired (e.g. a tab left open overnight).
  startSessionGuard();
  return u;
}
