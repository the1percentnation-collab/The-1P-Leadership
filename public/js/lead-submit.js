// lead-submit.js: the one way a public form sends a lead.
//
//   await sendLead(functions)({ formType: 'speaking', name, email, fields });
//
// It is submitLeadForm with two things added, so no form has to remember
// them: how the visitor arrived (js/attribution.js) rides along with the
// lead, and once the lead is saved, analytics is told a lead came in.
//
// The capture points that have their own callable (insurance, events, product
// interest, advance copies, member onboarding) use the same two pieces:
//
//   await httpsCallable(functions, 'registerForEvent')(withArrival({ ... }));
//   leadSent('event');

import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { leadAttribution, trackLead } from './attribution.js';

export function sendLead(functions) {
  return async (payload = {}) => {
    const res = await httpsCallable(functions, 'submitLeadForm')({ ...payload, attribution: leadAttribution() });
    trackLead(payload.formType);
    return res;
  };
}

/** The payload, with how the visitor arrived added. */
export function withArrival(payload = {}) {
  return { ...payload, attribution: leadAttribution() };
}

/** Tell analytics a lead came in, for the forms that do not use sendLead. */
export function leadSent(kind) {
  trackLead(kind);
}
