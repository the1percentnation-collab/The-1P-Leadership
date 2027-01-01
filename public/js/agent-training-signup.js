// Be the One They Call (/be-the-one): the calls to the server.
//
// Kept apart from agent-training-page.js, which loads it in the background,
// so the page never waits on Firebase to be readable.

import { functions, firebaseReady } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { sendLead } from './lead-submit.js';

/** { night1, night2, videoUrl, vipOpen } */
export async function loadTraining() {
  if (!firebaseReady) return {};
  return (await httpsCallable(functions, 'getAgentTraining')()).data || {};
}

/** Saves the lead and the seat. Returns { emailed, vip, night1, night2, zoomUrl }, or null. */
export async function saveSeat({ name, email, phone, fields }) {
  if (!firebaseReady) throw new Error('Firebase is not configured.');
  const res = await sendLead(functions)({
    formType: 'agent-training', name, email, phone: phone || undefined, fields, consent: false
  });
  return (res && res.data && res.data.training) || null;
}

/** The address of the VIP checkout for this email. */
export async function vipCheckout(email) {
  return (await httpsCallable(functions, 'createTrainingCheckout')({ email })).data.url;
}
