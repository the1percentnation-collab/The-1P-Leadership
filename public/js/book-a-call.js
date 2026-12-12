// Book-a-call page — embeds Anthony's Zoom Scheduler booking page.
//
// The scheduler URL and the embed live in booking-embed.js, which the
// Alignment Audit form's thank-you screen shares.

import { firebaseReady } from './firebase.js';
import { onAuthReady, currentUser } from './auth.js';
import { renderTopbarEarly } from './topbar.js';
import { mountScheduler } from './booking-embed.js';

async function main() {
  try { if (firebaseReady) await onAuthReady(); } catch (e) {}
  renderTopbarEarly({ user: currentUser(), currentPage: null, links: [] });

  // /book-a-call?for=audit is the link the Alignment Audit follow-up emails
  // use: it opens the audit's own 45-minute calendar when one is set, the
  // same one the form's thank-you screen shows.
  const forAudit = new URLSearchParams(location.search).get('for') === 'audit';
  if (forAudit) {
    const h1 = document.querySelector('h1');
    if (h1) h1.textContent = 'Book Your Alignment Audit';
    const lead = document.getElementById('book-lead');
    if (lead) lead.textContent = 'Forty-five minutes on Zoom, with your team or one-on-one. Your one-page written scorecard follows within 48 hours. Use the email you sent your request from so the two stay together.';
    document.title = 'Book Your Alignment Audit | The One Percent';
  }

  await mountScheduler({
    frame: document.getElementById('scheduler-frame'),
    fallback: document.getElementById('scheduler-fallback'),
    keys: forAudit ? ['auditSchedulerUrl', 'schedulerUrl'] : ['schedulerUrl']
  });
}

main();
