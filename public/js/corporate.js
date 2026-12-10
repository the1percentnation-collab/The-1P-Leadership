// Corporate page (/corporate.html) — Alignment Audit request capture.
//
// The Alignment Audit is the top of the corporate funnel: a free, structured
// 45-minute session that produces a written scorecard within 48 hours. It is
// the call to action on every corporate surface, so requests get their own
// lead route ('alignment-audit') rather than sharing the generic speaking
// form — they need to be findable in the CRM as a distinct pipeline.

import { functions, firebaseReady } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import { friendlyError } from './friendly-error.js';
import { mountScheduler } from './booking-embed.js';

const $ = (id) => document.getElementById(id);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function setMsg(text, kind) {
  const el = $('audit-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'form-msg' + (kind ? ' ' + kind : '');
}

function init() {
  const form = $('audit-form');
  if (!form) return;

  const consentTextFor = (id) => {
    const label = document.querySelector(`label[for="${id}"] .consent-text`);
    return label ? label.innerText.replace(/\s+/g, ' ').trim() : '';
  };

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();

    const name = $('a-name').value.trim();
    const email = $('a-email').value.trim();
    if (!name) { setMsg('Please add your name.', 'err'); $('a-name').focus(); return; }
    if (!EMAIL_RE.test(email)) { setMsg('Please add a valid email.', 'err'); $('a-email').focus(); return; }

    if (!firebaseReady) {
      setMsg('The form is unavailable right now. Email anthonybrown@the1pnation.com and we\'ll set it up directly.', 'err');
      return;
    }

    const btn = $('audit-submit');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    setMsg('');

    // Only non-empty answers are kept; submitLeadForm bounds and trims them
    // server-side and writes the set onto the CRM contact's activity.
    const fields = {
      organization: $('a-org').value.trim(),
      role: $('a-role').value.trim(),
      field: $('a-field').value,
      team_size: $('a-size').value,
      format: $('a-format').value,
      situation: $('a-problem').value.trim()
    };
    Object.keys(fields).forEach((k) => { if (!fields[k]) delete fields[k]; });

    try {
      await httpsCallable(functions, 'submitLeadForm')({
        formType: 'alignment-audit',
        name,
        email,
        phone: $('a-phone').value.trim() || undefined,
        fields,
        // Per-box state plus the exact wording shown, read from the DOM so what
        // is stored is what the person saw; the legacy boolean rides along.
        consent: $('a-sms').checked || $('a-mkt').checked,
        consents: { sms: $('a-sms').checked, marketing: $('a-mkt').checked },
        consentText: { sms: consentTextFor('a-sms'), marketing: consentTextFor('a-mkt') }
      });
      form.style.display = 'none';
      const done = $('audit-success');
      done.classList.add('show');
      const grid = form.closest('.audit-grid');
      if (grid) grid.classList.add('booking');
      // The request is saved. Put the calendar in front of them while they
      // are still here: a booking made now needs no back-and-forth, and it
      // ends the follow-up sequence on its own (onAppointmentBooked). An
      // audit event type of its own wins over the general booking page.
      mountScheduler({
        frame: $('audit-scheduler'),
        fallback: $('audit-scheduler-link'),
        keys: ['auditSchedulerUrl', 'schedulerUrl']
      }).catch(() => {});
      done.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.warn('[corporate] audit request failed', e);
      btn.disabled = false;
      btn.textContent = 'Request my Alignment Audit →';
      setMsg(friendlyError(e, 'Could not send that. Please try again, or email anthonybrown@the1pnation.com.'), 'err');
    }
  });
}

init();
