// Be the One They Call (/be-the-one): saves the seat.
//
// Kept apart from agent-training-page.js, which loads it in the background,
// so the dates, countdown and video never wait on Firebase.

import { functions, firebaseReady } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { sendLead, withArrival } from './lead-submit.js';

/** Saves the lead, then returns the Zoom link if there is one, else ''. */
export async function saveSeat({ name, email, phone, fields, eventId }) {
  if (!firebaseReady) throw new Error('Firebase is not configured.');
  await sendLead(functions)({
    formType: 'agent-training', name, email, phone: phone || undefined, fields, consent: false
  });
  if (!eventId) return '';
  try {
    const res = await httpsCallable(functions, 'registerForEvent')(withArrival({ eventId, name, email, phone }));
    const url = (res && res.data && res.data.joinUrl) || '';
    return /^https:\/\//.test(url) ? url : '';
  } catch (e) {
    // The seat is already saved. The link can still go out by email.
    console.warn('[be-the-one] event registration skipped', e && e.message);
    return '';
  }
}
