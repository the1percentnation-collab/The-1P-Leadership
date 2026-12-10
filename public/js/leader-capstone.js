// Leader Coach practicum: submission form and review status, mounted into the
// slot the capstone lesson renders. Rules live in leader-capstone-core.js.

import { db, auth, firebaseReady } from './firebase.js';
import {
  collection, getDocs, addDoc, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { getNotes } from './store.js';
import {
  LEADER_SLUG, LEADER_CRITERIA, REFLECTION_MIN_WORDS,
  leaderCapstoneState, submissionProblems, cleanRecordingUrl, wordCount
} from './leader-capstone-core.js';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The signed-in member's capstone records, every course. */
export async function loadMyCapstones() {
  if (!firebaseReady || !auth.currentUser) return [];
  const snap = await getDocs(collection(db, 'users', auth.currentUser.uid, 'capstone'));
  return snap.docs.map((d) => ({ docId: d.id, ...d.data() }));
}

function scoresHtml(doc) {
  const scores = doc.rubricScores || {};
  const rows = LEADER_CRITERIA.map((c) => {
    const v = scores[c.key];
    return `<li><span>${esc(c.label)}</span><b>${Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== '' ? esc(v) : '–'} / 5</b></li>`;
  }).join('');
  const total = Number.isFinite(Number(doc.rubricTotal)) ? `<p class="lc-total">Total: <b>${esc(doc.rubricTotal)} / 20</b></p>` : '';
  const feedback = doc.feedback
    ? `<div class="lc-feedback"><div class="lc-feedback-label">Anthony's feedback</div><p>${esc(doc.feedback).replace(/\n/g, '<br>')}</p></div>`
    : '';
  return `<ul class="lc-scores">${rows}</ul>${total}${feedback}`;
}

function formHtml(resubmit) {
  return `
    <form id="leader-capstone-form" class="lc-form" novalidate>
      <label class="lc-label" for="lc-url">Link to your recording</label>
      <input id="lc-url" name="sessionUrl" type="url" inputmode="url" autocomplete="off"
        placeholder="https://" class="lc-input" required>
      <p class="lc-hint">Use a link Anthony can open without asking for access: an unlisted video, or a shared drive link set to "anyone with the link".</p>
      <label class="lc-check">
        <input type="checkbox" name="consent" value="1">
        <span>The person I coached gave written consent to be recorded and reviewed.</span>
      </label>
      <p class="lc-hint" id="lc-words"></p>
      <button type="submit" class="cp-btn cp-btn-primary">${resubmit ? 'Submit your new session' : 'Submit for review'}</button>
      <p class="lc-msg" id="lc-msg" role="status" aria-live="polite"></p>
    </form>`;
}

function stateHtml(state) {
  if (state.phase === 'approved') {
    return `
      <div class="completion-banner">
        <h3>✓ Practicum approved</h3>
        <p>Your coaching session met the standard. Finish any remaining modules and your certificate is ready.</p>
      </div>
      ${scoresHtml(state.latest)}`;
  }
  if (state.phase === 'submitted') {
    return `
      <div class="completion-banner">
        <h3>✓ Submitted. Awaiting review.</h3>
        <p>Your recording and reflection are with Anthony. Reviews take up to 5 business days, and your scores and feedback will appear here.</p>
      </div>`;
  }
  if (state.phase === 'revise') {
    return `
      <div class="callout">
        <div class="callout-label">Sent back for another take</div>
        <p>This session did not meet the standard yet. Your scores and feedback are below. Run another session, update your reflection above, and submit again.</p>
      </div>
      ${scoresHtml(state.latest)}
      ${formHtml(true)}`;
  }
  return `
    <div class="callout">
      <div class="callout-label">Ready to submit?</div>
      <p>Paste the link to your recording below. Your reflection above is sent with it. Anthony reviews each session against the four rubric criteria and scores it here.</p>
    </div>
    ${formHtml(false)}`;
}

function currentReflection(root) {
  const live = root.querySelector('[data-note-key="m6"]');
  return live ? live.value : getNotes('m6');
}

function bindForm(root, slot) {
  const form = slot.querySelector('#leader-capstone-form');
  if (!form) return;
  const msg = slot.querySelector('#lc-msg');
  const words = slot.querySelector('#lc-words');
  const showWords = () => {
    const n = wordCount(currentReflection(root));
    words.textContent = `Reflection: ${n} of ${REFLECTION_MIN_WORDS} words${n >= REFLECTION_MIN_WORDS ? ' ✓' : ''}`;
  };
  showWords();
  const area = root.querySelector('[data-note-key="m6"]');
  if (area) area.addEventListener('input', showWords);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const reflection = currentReflection(root);
    const problems = submissionProblems({
      sessionUrl: fd.get('sessionUrl'),
      reflection,
      consent: !!fd.get('consent')
    });
    if (problems.length) { msg.textContent = problems[0]; return; }
    const btn = form.querySelector('button[type="submit"]');
    try {
      btn.disabled = true;
      msg.textContent = 'Submitting…';
      await addDoc(collection(db, 'users', auth.currentUser.uid, 'capstone'), {
        courseSlug: LEADER_SLUG,
        sessionUrl: cleanRecordingUrl(fd.get('sessionUrl')),
        notes: String(reflection || '').trim().slice(0, 12000),
        clientConsent: true,
        status: 'submitted',
        submittedAt: serverTimestamp()
      });
      await mountLeaderCapstone(root);
    } catch (err) {
      console.warn('[leader-capstone] submit failed', err);
      btn.disabled = false;
      msg.textContent = 'That did not go through. Check your connection and try again.';
    }
  });
}

/** Fill the practicum slot inside a rendered capstone lesson. */
export async function mountLeaderCapstone(root) {
  const slot = root.querySelector('#leader-capstone-slot');
  if (!slot) return;
  if (!firebaseReady || !auth.currentUser) {
    slot.innerHTML = '<div class="callout"><div class="callout-label">Sign in to submit</div><p>Sign in to submit your practicum for review.</p></div>';
    return;
  }
  slot.innerHTML = '<p class="lc-hint">Loading your practicum status…</p>';
  let docs;
  try {
    docs = await loadMyCapstones();
  } catch (e) {
    console.warn('[leader-capstone] load failed', e);
    slot.innerHTML = '<div class="callout"><div class="callout-label">Could not load</div><p>Your practicum status did not load. Refresh the page to try again.</p></div>';
    return;
  }
  slot.innerHTML = stateHtml(leaderCapstoneState(docs));
  bindForm(root, slot);
}
