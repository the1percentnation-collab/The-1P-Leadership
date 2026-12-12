// Financial services lead capture — public page, no purchase path.
//
// Three forms, all through the registerServiceInterest callable:
//   - Bookkeeping: routed to the partner firm's CRM company (Royal Balance
//     Bookkeeping) via config/leadRouting.
//   - Insurance: live. A real inquiry that is worked like any other lead.
//   - Investment planning: still a waitlist until that license is held.
//
// The page is a public marketing page on the shared shell (assets/site.css,
// assets/site-fx.js), so there is no member top bar here and no sign-in check.

import { functions, firebaseReady } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { friendlyError } from './friendly-error.js';
import { withArrival, leadSent } from './lead-submit.js';

const $ = (id) => document.getElementById(id);

function consentTextFor(id) {
  const label = document.querySelector(`label[for="${id}"] .consent-text`);
  return label ? label.innerText.replace(/\s+/g, ' ').trim() : '';
}

// The tap-to-answer pills and the free-text box become one note, so the
// server, the CRM activity and the owner's alert all read it as one answer.
// The server keeps 500 characters; the text box allows 380 to leave room.
function notesFrom({ picks, lead, textId }) {
  const picked = [...document.querySelectorAll(`input[name="${picks}"]:checked`)].map((i) => i.value);
  const typed = $(textId).value.trim();
  const parts = [];
  if (picked.length) parts.push(`${lead}: ${picked.join(', ')}.`);
  if (typed) parts.push(typed);
  return parts.join(' ').slice(0, 500) || undefined;
}

function bindForm({ formId, msgId, doneId, payload, check }) {
  const form = $(formId);
  const msg = $(msgId);
  const done = $(doneId);
  if (!form) return;
  const say = (text, isError) => {
    msg.textContent = text;
    msg.classList.toggle('is-error', !!isError);
  };
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!firebaseReady) {
      say('The form is unavailable right now. Please email us instead.', true);
      return;
    }
    // A form may hold the send for one thing it needs, and say what it is.
    const problem = check ? check() : null;
    if (problem) {
      say(problem.message, true);
      if (problem.focus) problem.focus.focus();
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    say('Sending…');
    try {
      const sent = payload();
      await httpsCallable(functions, 'registerServiceInterest')(withArrival(sent));
      leadSent(`financial-${sent.service}`);
      form.reset();
      btn.disabled = false;
      say('');
      // The form gives way to what happens next, so a sent request cannot be
      // mistaken for one still waiting to be sent.
      if (done) {
        form.hidden = true;
        done.hidden = false;
        done.focus({ preventScroll: true });
        done.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else {
        say('✓ Received. We will be in touch.');
      }
    } catch (e) {
      console.warn('[financial-services] submit failed', e);
      btn.disabled = false;
      say(friendlyError(e, 'Could not send. Please try again.'), true);
    }
  });
}

function main() {
  bindForm({
    formId: 'bk-form',
    msgId: 'bk-msg',
    doneId: 'bk-done',
    // The phone number is optional. It is asked for only when the person has
    // ticked a text message box, because a text needs a number to go to.
    check: () => (($('bk-sms').checked || $('bk-mkt').checked) && !$('bk-phone').value.trim()
      ? { message: 'Add your phone number to get text messages, or untick the text message boxes.', focus: $('bk-phone') }
      : null),
    payload: () => ({
      service: 'bookkeeping',
      name: $('bk-name').value.trim(),
      email: $('bk-email').value.trim(),
      phone: $('bk-phone').value.trim() || undefined,
      businessName: $('bk-business').value.trim() || undefined,
      notes: notesFrom({ picks: 'bk-need', lead: 'Needs help with', textId: 'bk-notes' }),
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
    doneId: 'ins-done',
    payload: () => ({
      service: 'insurance',
      name: $('ins-name').value.trim(),
      email: $('ins-email').value.trim(),
      phone: $('ins-phone').value.trim() || undefined,
      notes: notesFrom({ picks: 'ins-protect', lead: 'Wants to protect', textId: 'ins-notes' }),
      consent: $('ins-consent').checked
    })
  });

  bindForm({
    formId: 'wl-form',
    msgId: 'wl-msg',
    doneId: 'wl-done',
    payload: () => ({
      service: 'investments-waitlist',
      name: $('wl-name').value.trim(),
      email: $('wl-email').value.trim(),
      consent: $('wl-consent').checked
    })
  });
}

main();
