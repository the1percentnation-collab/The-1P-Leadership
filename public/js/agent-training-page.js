// Be the One They Call (/be-the-one): dates, countdown, video and sign-up.
//
// The form goes through submitLeadForm as formType 'agent-training'. A plain
// seat is tagged "Agent Training". Someone who also asks to talk about the
// team is tagged as a recruit by the server (functions/index.js).
//
// Callback-only: this page is not one of the declared SMS opt-in points, so
// it shows no text-message boxes and asserts no consent.

import { TRAINING, schedule, dayLabel, timeLabel } from './agent-training-data.js';
import { friendlyError } from './friendly-error.js';
import './attribution.js';

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Loads in the background, so the page reads fine without Firebase. A failed
// load is forgotten, so pressing the button again tries again.
let signup = null;
function loadSignup() {
  if (!signup) signup = import('./agent-training-signup.js').catch((e) => { signup = null; throw e; });
  return signup;
}

// ── Dates and countdown ──────────────────────────────────────────────────
function renderDates() {
  const s = schedule();
  if (!s) return;
  all('[data-dates]').forEach((el) => {
    el.textContent = `${dayLabel(s.night1)} + ${dayLabel(s.night2)} · ${timeLabel(s.night1)}`;
  });
  all('[data-night="1"]').forEach((el) => { el.textContent = `Night 1 · ${dayLabel(s.night1)}`; });
  all('[data-night="2"]').forEach((el) => { el.textContent = `Night 2 · ${dayLabel(s.night2)}`; });

  const box = $('countdown');
  let timer = null;
  const tick = () => {
    const left = Math.floor((s.next - Date.now()) / 1000);
    if (left <= 0) { box.textContent = 'We are live now.'; clearInterval(timer); return; }
    box.innerHTML = [[Math.floor(left / 86400), 'days'], [Math.floor(left / 3600) % 24, 'hrs'], [Math.floor(left / 60) % 60, 'min'], [left % 60, 'sec']]
      .map(([n, unit]) => `<span><b>${String(n).padStart(2, '0')}</b>${unit}</span>`).join('');
  };
  timer = setInterval(tick, 1000);
  tick();
  box.hidden = false;
}

// ── Video and stories ────────────────────────────────────────────────────
function renderVideo() {
  if (!TRAINING.videoUrl) return;
  const v = document.createElement('video');
  Object.assign(v, { src: TRAINING.videoUrl, poster: '/assets/founder-stage-banner.jpg', controls: true, playsInline: true, preload: 'metadata' });
  if (TRAINING.captionsUrl) {
    const t = document.createElement('track');
    Object.assign(t, { kind: 'captions', srclang: 'en', label: 'English', src: TRAINING.captionsUrl, default: true });
    v.append(t);
  }
  $('bo-media').classList.add('has-video');
  $('bo-media').replaceChildren(v);
}

function renderStories() {
  if (!TRAINING.stories.length) return;
  $('stories-list').replaceChildren(...TRAINING.stories.map((s) => {
    const fig = document.createElement('figure');
    const quote = document.createElement('blockquote');
    const who = document.createElement('figcaption');
    quote.textContent = s.quote;
    who.textContent = s.name;
    fig.append(quote, who);
    return fig;
  }));
  $('stories').hidden = false;
}

// ── Sign-up ──────────────────────────────────────────────────────────────
const dialog = $('seat-dialog');

function openSeat(seat) {
  document.querySelector(`input[name="seat"][value="${seat}"]`).checked = true;
  dialog.showModal();
}

function say(text, isErr) {
  $('bo-msg').textContent = text || '';
  $('bo-msg').classList.toggle('is-error', !!isErr);
}

async function submit(e) {
  e.preventDefault();
  say('');
  const name = $('bo-name').value.trim();
  const email = $('bo-email').value.trim();
  const phone = $('bo-phone').value.trim();
  const state = $('bo-state').value.trim();
  const licensed = $('bo-licensed').value;
  const stuck = $('bo-stuck').value;
  const seat = document.querySelector('input[name="seat"]:checked').value;
  if (!name) { say('Please enter your name.', true); $('bo-name').focus(); return; }
  if (!EMAIL_RE.test(email)) { say('Please enter a valid email address.', true); $('bo-email').focus(); return; }
  if (!licensed) { say('Please tell us where you are with your license.', true); $('bo-licensed').focus(); return; }

  const btn = $('bo-submit');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Saving your seat…';

  const s = schedule();
  const fields = { seat, licensed, training: s ? dayLabel(s.night1) : 'next dates' };
  if (state) fields.state = state;
  if (stuck) fields.stuck_on = stuck;

  let zoom = '';
  try {
    const { saveSeat } = await loadSignup();
    zoom = await saveSeat({ name, email, phone, fields, eventId: TRAINING.eventId });
  } catch (err) {
    // Never confirm a seat that was not saved.
    console.warn('[be-the-one] sign-up failed', err);
    say(friendlyError(err, 'We could not save that. Check your connection and try again, or reach us through the Contact page.'), true);
    btn.disabled = false;
    btn.textContent = label;
    return;
  }

  $('bo-when').textContent = s
    ? `${dayLabel(s.night1)} and ${dayLabel(s.night2)}, ${timeLabel(s.night1)}. Put both on your calendar now.`
    : 'The next dates are being set. We will email you the dates and the Zoom link.';
  $('bo-talk').hidden = seat !== 'conversation';
  if (zoom) $('bo-zoom').href = zoom;
  $('bo-zoom').hidden = !zoom;
  $('bo-form').hidden = true;
  $('seat-title').textContent = 'Your seat is saved.';
  $('bo-done').hidden = false;
  $('bo-done').focus();
}

renderDates();
renderVideo();
renderStories();
all('[data-seat]').forEach((b) => b.addEventListener('click', () => openSeat(b.dataset.seat)));
$('seat-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
$('bo-form').addEventListener('submit', submit);
loadSignup().catch((e) => console.warn('[be-the-one] sign-up did not load yet', e));
