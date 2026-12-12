// The Aligned Wealth client page (/aligned-wealth): one form, one job.
//
// It sends exactly what the insurance form on /financial-services sends, to
// the same callable (registerServiceInterest, service 'insurance'). The
// server tags the contact "Aligned Wealth: Client", emails the owner and
// rings the hot-lead alert, so nothing about the lead handling is new here.
//
// Callback only. This page is not a declared SMS opt-in point
// (js/consent-labels.js): it shows no SMS boxes, so it sends the plain
// `consent` boolean and never per-channel SMS consent.

import { functions, firebaseReady } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { friendlyError } from './friendly-error.js';
import { withArrival, leadSent } from './lead-submit.js';

const $ = (id) => document.getElementById(id);

const form = $('aw-form');
const msg = $('aw-msg');
const done = $('aw-done');

if (form) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!firebaseReady) {
      msg.textContent = 'The form is unavailable right now. Please email us instead.';
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    msg.textContent = 'Sending…';
    try {
      const sent = {
        service: 'insurance',
        name: $('aw-name').value.trim(),
        email: $('aw-email').value.trim(),
        phone: $('aw-phone').value.trim() || undefined,
        notes: $('aw-notes').value.trim() || undefined,
        consent: $('aw-consent').checked
      };
      await httpsCallable(functions, 'registerServiceInterest')(withArrival(sent));
      leadSent('aligned-wealth-client');
      form.reset();
      form.hidden = true;
      msg.textContent = '';
      done.hidden = false;
      done.focus();
    } catch (e) {
      console.warn('[aligned-wealth] submit failed', e);
      btn.disabled = false;
      msg.textContent = friendlyError(e, 'Could not send. Please try again.');
    }
  });
}
