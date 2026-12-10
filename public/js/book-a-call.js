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

  await mountScheduler({
    frame: document.getElementById('scheduler-frame'),
    fallback: document.getElementById('scheduler-fallback')
  });
}

main();
