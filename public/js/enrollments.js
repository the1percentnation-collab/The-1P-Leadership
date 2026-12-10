// Enrollments — tracks which courses the signed-in user has signed up for.
//
// Storage: `users/{uid}.enrolledCourseSlugs` (array). Enrollment writes are
// SERVER-SIDE: free courses go through the `enrollFree` callable and paid
// courses are written by the Stripe webhook after checkout. Firestore rules
// freeze `enrolledCourseSlugs` on self-updates.
//
// Fallback: localStorage when Firebase is unavailable (offline read cache).

import { isEmptyCourse } from './catalog-core.js';
import { auth, db, functions, firebaseReady } from './firebase.js';
import {
  doc, getDoc, collection, getDocs
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { loadCourses, getCourses, getCourseBySlug, priceInfo, isToolkitItem } from './courses-data.js';
import { isActiveMember, memberHasCourse } from './membership-core.js';

const LS_KEY = '1p_academy_enrollments';

let _cache = null;
let _cacheUid = null;
// The One Percent Membership: the member's own record, and the slugs their
// membership opens. Kept apart from enrollment so callers can tell a course
// someone owns from one their membership opens.
let _member = { active: false, membership: null, slugs: new Set() };

export function membershipState() { return _member; }
export function hasThroughMembership(slug) { return _member.active && _member.slugs.has(slug); }

function lsGet() {
  try { return new Set(JSON.parse(localStorage.getItem(LS_KEY) || '[]')); }
  catch (e) { return new Set(); }
}
function lsSet(set) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(Array.from(set))); } catch (e) {}
}

export async function loadEnrollments({ force = false } = {}) {
  // Make sure the merged course list is ready for enrolledCourses() etc.
  try { await loadCourses(); } catch (e) {}

  if (!firebaseReady || !auth || !auth.currentUser) {
    // Offline / signed-out: local cache is all we have.
    _cache = lsGet();
    _cacheUid = null;
    return _cache;
  }

  const uid = auth.currentUser.uid;
  if (!force && _cacheUid === uid && _cache) return _cache;

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    const data = snap.exists() ? snap.data() : {};
    const slugs = Array.isArray(data.enrolledCourseSlugs) ? data.enrolledCourseSlugs : [];
    // Firestore is authoritative — the local cache is only a fallback when
    // remote reads fail (merging it in would let users grant themselves
    // paid-course access via localStorage).
    _cache = new Set(slugs);
    _cacheUid = uid;
    lsSet(_cache);

    // Active members also hold every live course on the membership list
    // (certifications excluded in membership-core and in the rules).
    _member = { active: isActiveMember(data), membership: data.membership || null, slugs: new Set() };
    if (_member.active) {
      try {
        const cfg = await getDoc(doc(db, 'config', 'membership'));
        const config = cfg.exists() ? cfg.data() : null;
        for (const c of getCourses()) {
          if (c.status === 'live' && memberHasCourse(data, config, c.slug, c)) {
            _member.slugs.add(c.slug);
            _cache.add(c.slug);
          }
        }
      } catch (e) { console.warn('[enrollments] membership list unavailable', e); }
    }

    // Legacy migration: users with 1P-CLC progress from before enrollments
    // shipped get enrolled server-side (the callable verifies the progress).
    // Only bare-id docs ('0'…'6', the old CLC player's format) count —
    // Firestore-authored courses namespace theirs as `{slug}__m{id}`, and
    // those must not trigger the migration (the server re-checks this).
    if (!_cache.has('1p-clc-leader')) {
      try {
        const progSnap = await getDocs(collection(db, 'users', uid, 'progress'));
        if (progSnap.docs.some((d) => !d.id.includes('__'))) {
          await httpsCallable(functions, 'enrollFree')({ slug: '1p-clc-leader', legacy: true });
          _cache.add('1p-clc-leader');
          lsSet(_cache);
        }
      } catch (e) { /* best-effort; ignore */ }
    }
  } catch (e) {
    console.warn('[enrollments] load failed, using local cache', e);
    _cache = lsGet();
  }

  return _cache;
}

// Enrolls the current user in a FREE live course (server-side via callable).
// Paid courses must go through checkout — see startCheckout in courses-page.
export async function enrollInCourse(slug) {
  await loadCourses();
  const known = getCourseBySlug(slug);
  if (!known) throw new Error(`Unknown course: ${slug}`);
  // Beta is deliberately not self-serve: access is granted by an admin, one
  // tester at a time. The message stays the same as any other closed course
  // so a stray link never advertises that a beta exists.
  if (known.status !== 'live') throw new Error('This course isn\'t available to join yet.');

  const price = priceInfo(known);
  if (!price.isFree && firebaseReady) {
    throw new Error('This course requires checkout to enroll.');
  }

  if (firebaseReady && auth && auth.currentUser) {
    await httpsCallable(functions, 'enrollFree')({ slug });
  }

  if (!_cache) _cache = new Set();
  _cache.add(slug);
  lsSet(_cache);
}

export function isEnrolled(slug) {
  return _cache ? _cache.has(slug) : false;
}

// A bundle is an offer, not content: buying it enrolls the member in the
// course it wraps, so the bundle record itself stays out of "My courses".
// Keyed on `kind`, not `bundleHref`: a bundle-only course also carries a
// bundleHref (its landing page points buyers at the bundle), and filtering on
// that hid the course itself from the people who had just bought it.
//
// `includeToolkit: false` drops Toolkit items (free series that run on the
// course player but are listed under /toolkit) for the places that show a
// member their courses. Access checks and targeting keep the default.
export function enrolledCourses({ includeToolkit = true } = {}) {
  const set = _cache || new Set();
  return getCourses().filter((c) => set.has(c.slug) && c.kind !== 'bundle'
    && (includeToolkit || !isToolkitItem(c)));
}

// Courses you could still buy. A course marked `sellable: false` is only
// reachable through a bundle, so it never appears here (its bundle does),
// and a course in `beta` has no public face at all: it is listed to nobody
// but the testers who already hold it, who see it under "Your courses".
// A checkout option of another offer (`optionOf`, e.g. the paperback
// variant of the I Can't bundle) is chosen on that offer's page, never listed.
// A Toolkit item is listed under /toolkit instead.
export function availableCourses() {
  const set = _cache || new Set();
  return getCourses().filter((c) =>
    !set.has(c.slug) && c.sellable !== false && c.status !== 'beta' && !c.optionOf
    && !isToolkitItem(c) && !isEmptyCourse(c));
}
