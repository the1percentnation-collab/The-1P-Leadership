// Be the One They Call (/be-the-one): dates, countdown, video and sign-up.
//
// The form goes through submitLeadForm as formType 'agent-training', which
// saves the lead and a free seat. A VIP seat is that, then a Stripe checkout,
// so someone who stops at the payment page still has their free seat.
//
// Callback-only: this page is not one of the declared SMS opt-in points, so
// it shows no text-message boxes and asserts no consent.

import { STORIES, schedule, dayLabel, timeLabel, videoEmbed, tickerLines } from './agent-training-data.js';
import { friendlyError } from './friendly-error.js';
import './attribution.js';

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUBMIT = { free: 'Save my free seat', vip: 'Continue to payment, $99' };

let training = {};
let server = null;
// A failed load is forgotten, so pressing the button again tries again.
function loadServer() {
  if (!server) server = import('./agent-training-signup.js').catch((e) => { server = null; throw e; });
  return server;
}

// ── Dates and countdown ──────────────────────────────────────────────────
function renderDates() {
  const s = schedule(training);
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

// The scrolling banner at the top. Two copies of the lines, so the loop has
// no gap; the speed follows the length, so it reads the same however many
// lines there are. Redrawn each minute so "starts in 3 hours" stays true.
function renderTicker() {
  const lines = tickerLines(training);
  const track = $('bo-ticker-track');
  const copy = (hidden) => lines.map((t) => {
    const s = document.createElement('span');
    s.textContent = t;
    if (hidden) s.setAttribute('aria-hidden', 'true');
    return s;
  });
  track.replaceChildren(...copy(false), ...copy(true));
  // About 70 pixels a second.
  track.style.setProperty('--bo-ticker-s', `${Math.max(14, Math.round(track.scrollWidth / 2 / 70))}s`);
}

// VIP buttons wait for the switch: nobody can pay for nights with no dates.
function renderVip() {
  all('[data-seat="vip"]').forEach((b) => { b.disabled = !training.vipOpen; });
  all('[data-vip-note]').forEach((el) => { el.hidden = !!training.vipOpen; });
  $('bo-pick-vip').hidden = !training.vipOpen;
}

// ── Video and stories ────────────────────────────────────────────────────
function renderVideo() {
  const v = videoEmbed(training.videoUrl);
  if (!v) return;
  const el = document.createElement(v.type === 'iframe' ? 'iframe' : 'video');
  el.src = v.src;
  el.title = 'Anthony Brown Sr. on Be the One They Call';
  if (v.type === 'iframe') {
    el.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    el.allowFullscreen = true;
    el.referrerPolicy = 'strict-origin-when-cross-origin';
  } else {
    Object.assign(el, { controls: true, playsInline: true, preload: 'metadata' });
  }
  $('bo-video').replaceChildren(el);
}

function renderStories() {
  if (!STORIES.length) return;
  $('stories-list').replaceChildren(...STORIES.map((s) => {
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
const seatPicked = () => document.querySelector('input[name="seat"]:checked').value;
const labelSubmit = () => { $('bo-submit').textContent = SUBMIT[seatPicked()]; };

function openSeat(seat) {
  document.querySelector(`input[name="seat"][value="${seat}"]`).checked = true;
  labelSubmit();
  dialog.showModal();
}

function say(text, isErr) {
  $('bo-msg').textContent = text || '';
  $('bo-msg').classList.toggle('is-error', !!isErr);
}

/** Swap the form for a message. */
function finish(title, lines, { talk = false, zoom = '' } = {}) {
  $('seat-title').textContent = title;
  $('bo-lines').replaceChildren(...lines.map((t) => { const p = document.createElement('p'); p.textContent = t; return p; }));
  $('bo-talk').hidden = !talk;
  if (zoom) $('bo-zoom').href = zoom;
  $('bo-zoom').hidden = !zoom;
  $('bo-form').hidden = true;
  $('bo-done').hidden = false;
  if (!dialog.open) dialog.showModal();
  $('bo-done').focus();
}

async function submit(e) {
  e.preventDefault();
  say('');
  const name = $('bo-name').value.trim();
  const email = $('bo-email').value.trim();
  const phone = $('bo-phone').value.trim();
  const state = $('bo-state').value.trim();
  const licensed = $('bo-licensed').value;
  const talk = $('bo-wants-talk').checked;
  const seat = seatPicked();
  if (!name) { say('Please enter your name.', true); $('bo-name').focus(); return; }
  if (!EMAIL_RE.test(email)) { say('Please enter a valid email address.', true); $('bo-email').focus(); return; }
  if (!licensed) { say('Please tell us where you are with your license.', true); $('bo-licensed').focus(); return; }

  const btn = $('bo-submit');
  btn.disabled = true;
  btn.textContent = 'Saving your seat…';
  const again = (err, fallback) => {
    console.warn('[be-the-one] sign-up failed', err);
    say(friendlyError(err, fallback), true);
    btn.disabled = false;
    labelSubmit();
  };

  const fields = { seat, licensed, talk: talk ? 'yes' : 'no' };
  if (state) fields.state = state;

  let calls;
  let saved;
  try {
    calls = await loadServer();
    saved = await calls.saveSeat({ name, email, phone, fields });
  } catch (err) {
    // Never confirm a seat that was not saved.
    again(err, 'We could not save that. Check your connection and try again, or reach us through the Contact page.');
    return;
  }

  if (seat === 'vip') {
    try {
      btn.textContent = 'Opening checkout…';
      const url = await calls.vipCheckout(email);
      if (!/^https:\/\//.test(url || '')) throw new Error('no checkout address');
      location.assign(url);
    } catch (err) {
      again(err, 'Your free seat is saved, but the payment page did not open. Press the button to try again.');
    }
    return;
  }

  const s = schedule(training);
  const mailed = !!(saved && saved.emailed);
  finish('Your seat is saved.', s ? [
    `${dayLabel(s.night1)} and ${dayLabel(s.night2)}, ${timeLabel(s.night1)}. Put both on your calendar now.`,
    mailed ? 'Check your email for the details. If you do not see it, look in spam and mark it as safe.' : ''
  ].filter(Boolean) : [
    `The next dates are being set. We will email you the dates and the Zoom link.${mailed ? ' A first note is on its way to you now.' : ''}`
  ], { talk, zoom: saved && /^https:\/\//.test(saved.zoomUrl || '') ? saved.zoomUrl : '' });
}

// Back from Stripe.
function renderReturn() {
  const back = new URLSearchParams(location.search).get('vip');
  if (!back) return;
  if (back === 'paid') {
    finish('Your VIP seat is confirmed.', [
      'Thank you. Your VIP link, the Zoom link and the times are on their way to your email. Give it a few minutes, and check spam if you do not see it.'
    ]);
  } else if (back === 'open') {
    finish('Your free seat is saved.', ['You were not charged. If you still want the VIP seat, close this and choose it again.']);
  }
  // A refresh should show the page, not this message again.
  history.replaceState(null, '', location.pathname);
}

renderStories();
renderVip();
renderTicker();
setInterval(renderTicker, 60000);
renderReturn();
all('[data-seat]').forEach((b) => b.addEventListener('click', () => openSeat(b.dataset.seat)));
all('input[name="seat"]').forEach((r) => r.addEventListener('change', labelSubmit));
$('seat-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => {
  // After a finished sign-up, the next press starts a fresh form.
  if ($('bo-form').hidden) {
    $('bo-form').hidden = false;
    $('bo-done').hidden = true;
    $('seat-title').textContent = 'Save your seat';
    $('bo-submit').disabled = false;
  }
});
$('bo-form').addEventListener('submit', submit);

loadServer().then((m) => m.loadTraining()).then((t) => {
  training = t || {};
  renderDates();
  renderVideo();
  renderVip();
  renderTicker();
}).catch((e) => console.warn('[be-the-one] settings did not load', e));
