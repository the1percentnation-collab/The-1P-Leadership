// The Zoom Scheduler booking page, as an embed.
//
// Shared by /book-a-call and the Alignment Audit form's thank-you screen, so
// a lead who has just asked for an audit can pick the time while they are
// still on the page instead of waiting a day for an email with options.
//
// The URL comes from config/booking (world-readable by rules) so it can be
// swapped without a deploy. `auditSchedulerUrl` is optional: set it when the
// audit has its own 45-minute event type, otherwise the general booking page
// is used. The hardcoded default keeps both pages working before that doc
// exists or when Firestore is unreachable.

import { db, firebaseReady } from './firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

export const DEFAULT_SCHEDULER_URL =
  'https://scheduler.zoom.us/anthony-brown--the-one-percent-3sfu6w/the-1p-nation';

// Only a Zoom address is ever put in the frame, whatever the config doc says.
const ZOOM_URL = /^https:\/\/(scheduler\.)?zoom\.us\//;

/** The first valid scheduler URL among the named config/booking fields. */
export function pickSchedulerUrl(config, keys = ['schedulerUrl']) {
  for (const k of keys) {
    const url = config && config[k];
    if (typeof url === 'string' && ZOOM_URL.test(url)) return url;
  }
  return DEFAULT_SCHEDULER_URL;
}

/** The same page with Zoom's chrome removed, for an iframe. */
export function embedUrl(url) {
  const u = new URL(url);
  u.searchParams.set('embed', 'true');
  return u.toString();
}

export async function schedulerUrl(keys = ['schedulerUrl']) {
  if (!firebaseReady) return DEFAULT_SCHEDULER_URL;
  try {
    const snap = await getDoc(doc(db, 'config', 'booking'));
    return pickSchedulerUrl(snap.exists() ? snap.data() : null, keys);
  } catch (e) { return DEFAULT_SCHEDULER_URL; }
}

/**
 * Point an iframe (and an optional "open in a new tab" link) at the
 * scheduler. Returns the plain URL so the caller can link to it as well.
 */
export async function mountScheduler({ frame, fallback, keys } = {}) {
  const url = await schedulerUrl(keys);
  if (frame) frame.src = embedUrl(url);
  if (fallback) fallback.href = url;
  return url;
}
