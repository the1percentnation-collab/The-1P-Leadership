// Financial services lead capture — public page, no purchase path.
//
// Three forms, all through the registerServiceInterest callable:
//   - Bookkeeping: routed to the partner firm's CRM company (Royal Balance
//     Bookkeeping) via config/leadRouting.
//   - Insurance: live. A real inquiry that is worked like any other lead.
//   - Investment planning: still a waitlist until that license is held.

import { functions, firebaseReady } from './firebase.js';
import { onAuthReady, currentUser } from './auth.js';
import { renderTopbarEarly } from './topbar.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { friendlyError } from './friendly-error.js';
import { withArrival, leadSent } from './lead-submit.js';

const $ = (id) => document.getElementById(id);

function consentTextFor(id) {
  const label = document.querySelector(`label[for="${id}"] .consent-text`);
  return label ? label.innerText.replace(/\s+/g, ' ').trim() : '';
}

function bindForm({ formId, msgId, payload }) {
  const form = $(formId);
  const msg = $(msgId);
  if (!form) return;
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
      const sent = payload();
      await httpsCallable(functions, 'registerServiceInterest')(withArrival(sent));
      leadSent(`financial-${sent.service}`);
      form.reset();
      msg.textContent = '✓ Received. We will be in touch.';
    } catch (e) {
      console.warn('[financial-services] submit failed', e);
      btn.disabled = false;
      msg.textContent = friendlyError(e, 'Could not send. Please try again.');
    }
  });
}

async function main() {
  try { if (firebaseReady) await onAuthReady(); } catch (e) {}
  renderTopbarEarly({ user: currentUser(), currentPage: null, links: [] });

  bindForm({
    formId: 'bk-form',
    msgId: 'bk-msg',
    payload: () => ({
      service: 'bookkeeping',
      name: $('bk-name').value.trim(),
      email: $('bk-email').value.trim(),
      phone: $('bk-phone').value.trim() || undefined,
      businessName: $('bk-business').value.trim() || undefined,
      notes: $('bk-notes').value.trim() || undefined,
      // Per-box state plus the exact wording shown, read from the DOM so what
      // is stored is what the person saw; the legacy boolean rides along.
      consent: $('bk-sms').checked || $('bk-mkt').checked,
      consents: { sms: $('bk-sms').checked, marketing: $('bk-mkt').checked },
      consentText: { sms: consentTextFor('bk-sms'), marketing: consentTextFor('bk-mkt') }
    })
  });

  // Insurance: callback only. No SMS boxes on this form, so it sends the
  // plain boolean and never `consents` (tests/sms-gate holds it to that).
  bindForm({
    formId: 'ins-form',
    msgId: 'ins-msg',
    payload: () => ({
      service: 'insurance',
      name: $('ins-name').value.trim(),
      email: $('ins-email').value.trim(),
      phone: $('ins-phone').value.trim() || undefined,
      notes: $('ins-notes').value.trim() || undefined,
      consent: $('ins-consent').checked
    })
  });

  bindForm({
    formId: 'wl-form',
    msgId: 'wl-msg',
    payload: () => ({
      service: 'investments-waitlist',
      name: $('wl-name').value.trim(),
      email: $('wl-email').value.trim(),
      consent: $('wl-consent').checked
    })
  });
}

main();
