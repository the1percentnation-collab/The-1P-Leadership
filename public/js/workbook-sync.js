// Keeps a course's workbook answers on the member's account as well as in
// this browser, so they follow the member to any device.
//
// One document per course: users/{uid}/workbook/{slug}. The rules let only
// the member read or write it. The page text promises "only you can see
// this", and unlike course progress there is no staff view of it.
//
// Everything here is best effort. A failed read or write leaves the answers
// in the browser exactly as before; it never blocks a lesson from opening.

import { auth, db, firebaseReady } from './firebase.js';
import {
  doc, getDoc, setDoc, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { mergeAnswers, hasNewerThan } from './workbook-sync-core.js';

const SAVE_DELAY_MS = 1500;

function ref(slug) {
  return doc(db, 'users', auth.currentUser.uid, 'workbook', slug);
}
const signedIn = () => !!(firebaseReady && auth && auth.currentUser);

/** The account's copy, or null when there is none (or it cannot be read). */
export async function pullAnswers(slug) {
  if (!signedIn()) return null;
  try {
    const snap = await getDoc(ref(slug));
    if (!snap.exists()) return null;
    const d = snap.data() || {};
    return { answers: d.answers || {}, at: d.at || {} };
  } catch (e) {
    console.warn('[workbook-sync] could not load saved answers', e);
    return null;
  }
}

export async function pushAnswers(slug, copy) {
  if (!signedIn()) return false;
  try {
    await setDoc(ref(slug), {
      answers: copy.answers || {},
      at: copy.at || {},
      updatedAt: serverTimestamp()
    });
    return true;
  } catch (e) {
    console.warn('[workbook-sync] could not save answers', e);
    return false;
  }
}

/**
 * Brings this browser and the account into step. Returns the merged copy the
 * page should show. `local` is { answers, at } from this browser.
 */
export async function syncAnswers(slug, local) {
  const remote = await pullAnswers(slug);
  const merged = mergeAnswers(local, remote);
  if (signedIn() && hasNewerThan(merged, remote)) await pushAnswers(slug, merged);
  return merged;
}

/**
 * A saver for answers as they are typed: waits for a pause, then writes the
 * whole copy. `read()` returns the current { answers, at }. The pending write
 * is flushed when the tab is hidden or closed, so the last sentence typed
 * before switching away is not lost.
 */
export function createAnswerSaver(slug, read) {
  let timer = null;
  const flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    pushAnswers(slug, read());
  };
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', flush);
  return {
    queue() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; pushAnswers(slug, read()); }, SAVE_DELAY_MS);
    },
    flush
  };
}
