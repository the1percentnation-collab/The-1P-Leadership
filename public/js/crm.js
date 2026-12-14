// CRM data layer — CRUD for contacts + notes + activities under
// companies/{companyId}/contacts/{contactId}. Matches existing module style
// (CDN modular Firebase, no bundler, graceful when offline).
//
// All mutations that touch a contact also log an activity entry and update
// `lastActivityAt` on the contact so the kanban/list can sort by recency.

import { auth, db, functions, firebaseReady } from './firebase.js';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc,
  collection, query, where, orderBy, limit, getDocs,
  serverTimestamp, arrayUnion, arrayRemove
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';
import {
  RECRUIT_TRACKS, RECRUIT_TRACK_IDS, RECRUIT_SORT_ROLES, RECRUIT_TAGS, recruitStages, recruitTrackForTags
} from './recruiting-data.js';

export const STAGES = [
  { id: 'new',         label: 'New',         color: '#A0A0A0' },
  { id: 'contacted',   label: 'Contacted',   color: '#5AA8E6' },
  { id: 'qualified',   label: 'Qualified',   color: '#9B8CE8' },
  { id: 'negotiating', label: 'Negotiating', color: '#E8C547' },
  { id: 'customer',    label: 'Customer',    color: '#56D4A8' },
  { id: 'lost',        label: 'Lost',        color: '#8B4A4A' }
];
export const STAGE_IDS = STAGES.map((s) => s.id);
export const SOURCES = ['Referral', 'Website', 'Event', 'Other'];

// Lead sources beyond the four built-ins. The company keeps its own list in
// `crmSources` on the company doc (admins may update it; the rules only guard
// adminUids). Server-side flows also write sources of their own ("Import",
// "Contact Form", "Early Access"), so a contact's source is free text, capped
// at the same 40 characters importContacts enforces.
export const SOURCE_MAX = 40;

export function cleanSource(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, SOURCE_MAX);
}

/**
 * The free-text story behind a lead's source: who referred them, which
 * event, what they asked about. Kept per contact, beside `source`, so the
 * source list stays short enough to filter on. Null when blank.
 */
export const SOURCE_DETAIL_MAX = 500;
export function cleanSourceDetail(s) {
  const t = String(s == null ? '' : s).trim().slice(0, SOURCE_DETAIL_MAX);
  return t || null;
}

/** Built-ins first, then the company's own, de-duplicated ignoring case. */
export async function listSources(companyId) {
  const out = SOURCES.slice();
  if (!firebaseReady || !companyId) return out;
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    const custom = snap.exists() ? (snap.data().crmSources || []) : [];
    custom.map(cleanSource).filter(Boolean).forEach((c) => {
      if (!out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
    });
  } catch (e) { /* the built-ins still work */ }
  return out;
}

/** The company's custom sources only, as stored. */
export async function listCustomSources(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    return snap.exists() ? (snap.data().crmSources || []).map(cleanSource).filter(Boolean) : [];
  } catch (e) { return []; }
}

/**
 * Add a source to the company list. Returns the name to use, which is the
 * existing spelling when it matches a built-in or saved source ignoring case,
 * so "referral" never becomes a second Referral.
 */
export async function addSource(companyId, name) {
  const clean = cleanSource(name);
  if (!clean) throw new Error('Enter a source name.');
  const existing = (await listSources(companyId)).find((x) => x.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  await updateDoc(doc(db, 'companies', companyId), { crmSources: arrayUnion(clean) });
  return clean;
}

/** Remove a custom source from the list. Contacts already tagged keep it. */
export async function removeSource(companyId, name) {
  await updateDoc(doc(db, 'companies', companyId), { crmSources: arrayRemove(name) });
}

/**
 * <option> list for a source <select>: every known source, plus `current`
 * when it is not one of them (a source written by an import or a lead form),
 * so opening the record never silently swaps it for the first option. Ends
 * with the "Add a new source" entry the pickers handle.
 */
export const ADD_SOURCE = '__add_source__';
export function sourceOptionsHtml(sources, current, { withAdd = true } = {}) {
  const list = sources.slice();
  const cur = cleanSource(current);
  if (cur && !list.some((x) => x === cur)) list.push(cur);
  return list.map((x) =>
    `<option value="${escapeHtml(x)}" ${x === cur ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')
    + (withAdd ? `<option value="${ADD_SOURCE}">+ Add a new source…</option>` : '');
}

/**
 * Wire a source <select> built by sourceOptionsHtml: picking "Add a new
 * source" prompts for a name, saves it to the company list, and selects it.
 * `onPicked(value)` fires for every real choice, new or existing.
 */
export function wireSourcePicker(select, companyId, { getSources, onPicked } = {}) {
  let last = select.value;
  select.addEventListener('change', async () => {
    if (select.value !== ADD_SOURCE) {
      last = select.value;
      if (onPicked) await onPicked(last);
      return;
    }
    const name = prompt(`New lead source (up to ${SOURCE_MAX} characters):`, '');
    if (!cleanSource(name)) { select.value = last; return; }
    try {
      const saved = await addSource(companyId, name);
      const sources = getSources ? await getSources() : await listSources(companyId);
      select.innerHTML = sourceOptionsHtml(sources, saved);
      select.value = saved;
      last = saved;
      if (onPicked) await onPicked(saved);
    } catch (err) {
      select.value = last;
      alert('Could not add that source: ' + (err.message || err));
    }
  });
}

export function stageMeta(id) {
  return STAGES.find((s) => s.id === id) || STAGES[0];
}

function contactsCol(companyId) {
  return collection(db, 'companies', companyId, 'contacts');
}
function contactRef(companyId, contactId) {
  return doc(db, 'companies', companyId, 'contacts', contactId);
}
function notesCol(companyId, contactId) {
  return collection(db, 'companies', companyId, 'contacts', contactId, 'notes');
}
function activitiesCol(companyId, contactId) {
  return collection(db, 'companies', companyId, 'contacts', contactId, 'activities');
}

// ────────────────────────────────────────────────────────────────
// Activity log (client writes; rules enforce shape)
// ────────────────────────────────────────────────────────────────
async function logActivity(companyId, contactId, { type, description, meta }) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payload = {
    type,
    description: description || '',
    actorUid: user.uid,
    actorName: user.displayName || user.email || 'Unknown',
    createdAt: serverTimestamp()
  };
  if (meta && typeof meta === 'object') payload.meta = meta;
  await addDoc(activitiesCol(companyId, contactId), payload);
  // Touch lastActivityAt on the contact.
  try {
    await updateDoc(contactRef(companyId, contactId), {
      lastActivityAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (e) { /* contact may be mid-deletion */ }
}

// ────────────────────────────────────────────────────────────────
// Contacts
// ────────────────────────────────────────────────────────────────
export async function listContacts(companyId, { ownerUid = null, stage = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  const parts = [contactsCol(companyId)];
  if (stage) parts.push(where('stage', '==', stage));
  if (ownerUid) parts.push(where('ownerUid', '==', ownerUid));
  parts.push(orderBy('lastActivityAt', 'desc'));
  try {
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    // Fallback: the composite index may not be built yet, or lastActivityAt may be null
    // for freshly-created contacts. Retry with no ordering.
    try {
      const snap = await getDocs(contactsCol(companyId));
      let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (stage) rows = rows.filter((r) => r.stage === stage);
      if (ownerUid) rows = rows.filter((r) => r.ownerUid === ownerUid);
      rows.sort((a, b) => {
        const ta = a.lastActivityAt && a.lastActivityAt.toMillis ? a.lastActivityAt.toMillis() : 0;
        const tb = b.lastActivityAt && b.lastActivityAt.toMillis ? b.lastActivityAt.toMillis() : 0;
        return tb - ta;
      });
      return rows;
    } catch (e2) {
      console.warn('[crm] listContacts failed', e2);
      return [];
    }
  }
}

export async function getContact(companyId, contactId) {
  if (!firebaseReady || !companyId || !contactId) return null;
  const snap = await getDoc(contactRef(companyId, contactId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

export async function createContact(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!companyId) throw new Error('companyId required');
  const stage = STAGE_IDS.includes(data.stage) ? data.stage : 'new';
  const payload = {
    name: (data.name || '').trim() || 'Unnamed contact',
    // Lowercased on the way in. Every other surface that matches a contact —
    // lead forms, member sync, CSV import — normalizes before comparing, and
    // Firestore equality is case-sensitive, so a capitalized address typed in
    // here used to be invisible to all of them and collect a duplicate.
    email: data.email ? data.email.trim().toLowerCase() : null,
    phone: data.phone ? data.phone.trim() : null,
    companyName: data.companyName ? data.companyName.trim() : null,
    source: cleanSource(data.source) || 'Other',
    sourceDetail: cleanSourceDetail(data.sourceDetail),
    stage,
    tags: Array.isArray(data.tags) ? data.tags.filter(Boolean).slice(0, 20) : [],
    ownerUid: data.ownerUid || user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: user.uid,
    lastActivityAt: serverTimestamp(),
    // Written as an explicit null, never left absent. Firestore range queries
    // skip documents where the ordered field is missing, so an absent field
    // would make a brand-new lead invisible to every "who needs contacting?"
    // query — under-reporting silently, which is the worst way to be wrong.
    // Null is queryable: `where('lastContactedAt','==',null)` is the
    // never-contacted cohort.
    lastContactedAt: null,
    lastContactChannel: null,
    lastContactDirection: null
  };
  const ref = await addDoc(contactsCol(companyId), payload);
  // Log initial activity.
  try {
    await logActivity(companyId, ref.id, {
      type: 'contact_created',
      description: `Created contact ${payload.name}`
    });
  } catch (e) { /* best-effort */ }
  return { id: ref.id, ...payload };
}

export async function updateContact(companyId, contactId, patch = {}) {
  if (!firebaseReady) throw new Error('Offline');
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const allowed = ['name', 'email', 'phone', 'companyName', 'source', 'sourceDetail', 'ownerUid'];
  // doNotCall is deliberately NOT here — it goes through setDoNotCall so the
  // consent change always lands in the activity trail.
  const clean = {};
  allowed.forEach((k) => {
    if (patch[k] !== undefined) clean[k] = patch[k];
  });
  // Same normalization as createContact — an edit must not reintroduce the
  // mixed-case address that breaks email matching.
  if (typeof clean.email === 'string') clean.email = clean.email.trim().toLowerCase();
  if (clean.source !== undefined) clean.source = cleanSource(clean.source) || 'Other';
  if (clean.sourceDetail !== undefined) clean.sourceDetail = cleanSourceDetail(clean.sourceDetail);
  clean.updatedAt = serverTimestamp();
  clean.lastActivityAt = serverTimestamp();
  await updateDoc(contactRef(companyId, contactId), clean);
}

// Dedicated stage mutator — also logs a stage_changed activity with from/to meta.
export async function changeStage(companyId, contactId, fromStage, toStage) {
  if (!STAGE_IDS.includes(toStage)) throw new Error('Invalid stage');
  await updateDoc(contactRef(companyId, contactId), {
    stage: toStage,
    updatedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp()
  });
  try {
    await logActivity(companyId, contactId, {
      type: 'stage_changed',
      description: `Stage: ${fromStage || '—'} → ${toStage}`,
      meta: { from: fromStage || null, to: toStage }
    });
  } catch (e) { /* best-effort */ }
}

export async function addTag(companyId, contactId, tag) {
  const t = (tag || '').trim();
  if (!t) return;
  const c = await getContact(companyId, contactId);
  if (!c) return;
  const tags = Array.isArray(c.tags) ? c.tags.slice() : [];
  if (tags.includes(t)) return;
  tags.push(t);
  await updateDoc(contactRef(companyId, contactId), {
    tags, updatedAt: serverTimestamp(), lastActivityAt: serverTimestamp()
  });
  try {
    await logActivity(companyId, contactId, {
      type: 'tag_added',
      description: `Tag added: ${t}`,
      meta: { tag: t }
    });
  } catch (e) {}
}

// ── Recruiting pipeline ──────────────────────────────────────────────────
// A recruit's track and stage live on the contact (recruiting-data.js). The
// page only writes the two fields. The server sees the write and does the
// rest in one place: stamps the date, adds the timeline line, ends the
// follow-up for the stage they left and starts any sequence waiting for the
// new one (followRecruitStage in functions/index.js).

/** Every contact in the recruiting pipeline, newest stage move first. */
export async function listRecruits(companyId) {
  if (!firebaseReady || !companyId) return [];
  const snap = await getDocs(query(contactsCol(companyId), where('recruitTrack', 'in', RECRUIT_TRACK_IDS)));
  const at = (c) => (c.recruitStageAt && c.recruitStageAt.toMillis ? c.recruitStageAt.toMillis() : 0);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => at(b) - at(a));
}

/**
 * Contacts tagged as recruits that are not on the board: the ones who were
 * in the CRM before the pipeline existed. Each comes back with the team its
 * tags point to. New recruits never show here, the server places them.
 */
export async function listUnplacedRecruits(companyId) {
  if (!firebaseReady || !companyId) return [];
  const snap = await getDocs(query(contactsCol(companyId), where('tags', 'array-contains-any', RECRUIT_TAGS)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((c) => !RECRUIT_TRACK_IDS.includes(c.recruitTrack))
    .map((c) => ({ id: c.id, track: recruitTrackForTags(c.tags), createdAt: c.createdAt || null }))
    .filter((c) => c.track);
}

/**
 * File those recruits at Applied. This is filing, not a move: recruitStageSeen
 * is written with the stage, so the server takes it as already handled. No
 * timeline line, no sequence, no email. The date is the day they entered the
 * CRM, so someone who has waited a month shows as waiting a month.
 */
export async function placeExistingRecruits(companyId, recruits) {
  let failed = 0;
  for (const r of recruits || []) {
    if (!r || !RECRUIT_TRACK_IDS.includes(r.track)) continue;
    try {
      await updateDoc(contactRef(companyId, r.id), {
        recruitTrack: r.track,
        recruitStage: 'applied',
        recruitStageSeen: `${r.track}:applied`,
        recruitStageAt: r.createdAt || serverTimestamp()
      });
    } catch (e) { failed++; }
  }
  if (failed) throw new Error(`${failed} could not be saved. Reload and try again.`);
}

/** Move a recruit to a stage of a track. Both must be real. */
export async function setRecruitStage(companyId, contactId, track, stage) {
  if (!recruitStages(track).some((s) => s.id === stage)) throw new Error('That is not a recruiting stage.');
  await updateDoc(contactRef(companyId, contactId), {
    recruitTrack: track,
    recruitStage: stage,
    updatedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp()
  });
}

/**
 * Sort a recruit whose role was not known onto a team. The role's tags go on
 * in the same write, so the role's own follow-up sequence starts the way it
 * would have from the Join the Team form. A stage the new team does not have
 * falls back to Applied.
 */
export async function sortRecruit(companyId, contactId, roleKey, currentStage) {
  const role = RECRUIT_SORT_ROLES.find((r) => r.key === roleKey);
  if (!role) throw new Error('That role is not on the list.');
  const stage = recruitStages(role.track).some((s) => s.id === currentStage) ? currentStage : 'applied';
  await updateDoc(contactRef(companyId, contactId), {
    tags: arrayUnion('Recruiting', ...role.tags),
    recruitTrack: role.track,
    recruitStage: stage,
    updatedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp()
  });
  try {
    await logActivity(companyId, contactId, {
      type: 'tag_added',
      description: `Sorted into ${RECRUIT_TRACKS[role.track].label} as ${role.label}`,
      meta: { tags: role.tags }
    });
  } catch (e) { /* best-effort */ }
}

/** Put a contact into the recruiting pipeline by hand, at Applied. */
export async function addToRecruiting(companyId, contactId, track) {
  if (!RECRUIT_TRACK_IDS.includes(track)) throw new Error('That team is not on the list.');
  await updateDoc(contactRef(companyId, contactId), {
    recruitTrack: track,
    recruitStage: 'applied',
    updatedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp()
  });
}

export async function removeTag(companyId, contactId, tag) {
  const c = await getContact(companyId, contactId);
  if (!c) return;
  const tags = (c.tags || []).filter((x) => x !== tag);
  await updateDoc(contactRef(companyId, contactId), {
    tags, updatedAt: serverTimestamp(), lastActivityAt: serverTimestamp()
  });
  try {
    await logActivity(companyId, contactId, {
      type: 'tag_removed',
      description: `Tag removed: ${tag}`,
      meta: { tag }
    });
  } catch (e) {}
}

// Delete via Cloud Function (recursive cascade). Falls back to client-side
// recursion if the callable isn't available.
/**
 * Do-not-call flag. Kept out of the generic updateContact whitelist on purpose:
 * this is a consent decision, and "who turned it off and when" is exactly the
 * question asked after a complaint. Mirrors how smsOptedOut is recorded by the
 * inbound SMS webhook.
 */
export async function setDoNotCall(companyId, contactId, value) {
  const on = value === true;
  await updateDoc(contactRef(companyId, contactId), {
    doNotCall: on,
    doNotCallAt: on ? serverTimestamp() : null,
    updatedAt: serverTimestamp()
  });
  await logActivity(companyId, contactId, {
    type: on ? 'dnc_added' : 'dnc_removed',
    description: on
      ? 'Added to the do-not-call list.'
      : 'Removed from the do-not-call list.',
    meta: { doNotCall: on }
  });
}

/**
 * Record SMS consent given outside a web form (verbally on a call, usually).
 * Server-side on purpose: firestore.rules refuses client writes to the
 * smsConsent fields so every consent change carries a named actor.
 */
export async function recordSmsConsent(companyId, contactId, note) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'recordSmsConsent');
  const res = await call({ companyId, contactId, note });
  return res.data;
}

/**
 * A one-line account of where a contact's SMS consent stands, for the record
 * header. Returns null when nothing is recorded either way.
 */
export function smsConsentSummary(c) {
  if (!c) return null;
  if (c.smsOptedOut === true) return 'Replied STOP — texting blocked.';
  // Texting first is permission to answer, nothing more. Older records kept
  // it in the consent fields with this wording.
  const textedFirst = /^Texted us first/.test(c.smsConsentText || '');
  if (c.smsConsent === true && !textedFirst) {
    const when = c.smsConsentAt ? fmtDate(c.smsConsentAt) : null;
    const how = /recorded by/i.test(c.smsConsentText || '') ? 'recorded manually' : 'via web form';
    return `SMS consent ${how}${when ? ', ' + when : ''}.`;
  }
  if (c.smsConversationalAt || textedFirst) {
    return 'Texted you first. You can reply; sequence and marketing texts are not sent.';
  }
  if (c.smsConsent === false) return 'Declined SMS consent on the web form.';
  return null;
}

/**
 * May a person answer this contact by text, one to one? The same rule the
 * server applies to a text typed in the CRM: consent on a form, or they
 * texted first, and never after STOP.
 */
export function smsReplyAllowed(c) {
  if (!c || c.smsOptedOut === true) return false;
  return c.smsConsent === true || !!c.smsConversationalAt;
}

export async function deleteContact(companyId, contactId) {
  if (!firebaseReady) throw new Error('Offline');
  try {
    const call = httpsCallable(functions, 'deleteContact');
    const res = await call({ companyId, contactId });
    return res.data || { ok: true };
  } catch (e) {
    console.warn('[crm] deleteContact callable failed, falling back to client delete', e);
    // Client fallback — best-effort recursion. Requires rules to permit deletes.
    try {
      const [notes, acts] = await Promise.all([
        getDocs(notesCol(companyId, contactId)),
        getDocs(activitiesCol(companyId, contactId))
      ]);
      await Promise.all([
        ...notes.docs.map((d) => deleteDoc(d.ref)),
        ...acts.docs.map((d) => deleteDoc(d.ref))
      ]);
      await deleteDoc(contactRef(companyId, contactId));
      return { ok: true, clientFallback: true };
    } catch (e2) {
      throw e2;
    }
  }
}

// ────────────────────────────────────────────────────────────────
// Notes
// ────────────────────────────────────────────────────────────────
// `max` reads only the newest rows; 0 keeps the old read-everything behaviour.
export async function listNotes(companyId, contactId, { max = 0 } = {}) {
  if (!firebaseReady) return [];
  try {
    const parts = [notesCol(companyId, contactId), orderBy('createdAt', 'desc')];
    if (max) parts.push(limit(max));
    const q = query(...parts);
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    console.warn('[crm] listNotes failed', e);
    return [];
  }
}

export async function addNote(companyId, contactId, body) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const text = (body || '').trim();
  if (!text) throw new Error('Note body is empty');
  const payload = {
    body: text,
    authorUid: user.uid,
    authorName: user.displayName || user.email || 'Unknown',
    createdAt: serverTimestamp()
  };
  const ref = await addDoc(notesCol(companyId, contactId), payload);
  try {
    await logActivity(companyId, contactId, {
      type: 'note_added',
      description: text.length > 120 ? text.slice(0, 120) + '…' : text
    });
  } catch (e) { /* best-effort */ }
  return { id: ref.id, ...payload };
}

export async function deleteNote(companyId, contactId, noteId) {
  await deleteDoc(doc(db, 'companies', companyId, 'contacts', contactId, 'notes', noteId));
}

// ────────────────────────────────────────────────────────────────
// Activities
// ────────────────────────────────────────────────────────────────
export async function listActivities(companyId, contactId, { max = 0 } = {}) {
  if (!firebaseReady) return [];
  try {
    const parts = [activitiesCol(companyId, contactId), orderBy('createdAt', 'desc')];
    if (max) parts.push(limit(max));
    const q = query(...parts);
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    console.warn('[crm] listActivities failed', e);
    return [];
  }
}

// Exposed so the contact-page can log manual interactions (call, meeting, etc).
// ────────────────────────────────────────────────────────────────
// Contact recency — `lastContactedAt`, the honest one.
//
// `lastActivityAt` is touched by logActivity on every mutation: a tag edit, a
// stage move, a field save, a CSV import, even an unsubscribe. That makes it a
// record-changed timestamp, not a relationship timestamp, and a lead nobody has
// spoken to in six weeks reads as freshly worked. `lastContactedAt` moves only
// when someone actually reached the lead or the lead reached us.
//
// Server-side writers live in functions/index.js (lastContactedFields).
// ────────────────────────────────────────────────────────────────

/** Manual activity types that represent a human actually reaching the lead. */
const MANUAL_CONTACT_CHANNELS = {
  manual_call: 'call',
  manual_meeting: 'meeting',
  manual_email: 'email'
};

/** Dispositions where a human being was actually on the other end.
 *  A voicemail is a message delivered, so it counts; a no-answer or a dead
 *  number is an attempt, and an attempt is not contact. */
const CONTACTED_DISPOSITIONS = new Set(['connected', 'booked', 'callback', 'voicemail']);

export function markContacted(companyId, contactId, channel, direction = 'out') {
  if (!firebaseReady || !companyId || !contactId || !channel) return Promise.resolve();
  return updateDoc(contactRef(companyId, contactId), {
    lastContactedAt: serverTimestamp(),
    lastContactChannel: channel,
    lastContactDirection: direction
  }).catch(() => { /* the contact may be mid-deletion */ });
}

export const CONTACT_FRESHNESS = [
  { id: 'warm',     maxDays: 7,    label: 'Warm',     color: '#56D4A8' },
  { id: 'cooling',  maxDays: 14,   label: 'Cooling',  color: '#E8C547' },
  { id: 'stagnant', maxDays: 30,   label: 'Stagnant', color: '#E89A47' },
  { id: 'cold',     maxDays: null, label: 'Cold',     color: '#8B4A4A' }
];

const CHANNEL_WORD = { email: 'Emailed', sms: 'Texted', call: 'Called', meeting: 'Met' };

/**
 * How long since anyone actually reached this lead.
 *
 * A contact that has never been reached is its own state, not "cold": a lead
 * that arrived this morning and a lead ignored for six weeks are different
 * problems and should not share a colour.
 */
export function contactFreshness(contact) {
  const at = toDate(contact && contact.lastContactedAt);
  if (!at) {
    return { id: 'never', label: 'Never contacted', short: 'Never', color: '#6E6E6E', days: null, never: true };
  }
  const days = Math.floor((Date.now() - at.getTime()) / 86400000);
  const band = CONTACT_FRESHNESS.find((b) => b.maxDays === null || days < b.maxDays);
  const verb = CHANNEL_WORD[contact.lastContactChannel]
    || (contact.lastContactDirection === 'in' ? 'Heard from' : 'Contacted');
  const ago = days === 0 ? 'today' : (days === 1 ? 'yesterday' : `${days}d ago`);
  return {
    id: band.id,
    label: band.label,
    short: days === 0 ? 'Today' : `${days}d`,
    color: band.color,
    days,
    never: false,
    // "Emailed 12d ago" / "Heard from them yesterday" — the tooltip text.
    detail: contact.lastContactDirection === 'in'
      ? `They reached out ${ago}`
      : `${verb} ${ago}`
  };
}

export async function addManualActivity(companyId, contactId, { type, description, meta }) {
  await logActivity(companyId, contactId, { type, description, meta });
  // Logging "I called them" is a record of real contact, so it resets the
  // clock. Logging a note or a stage move is not, and does not.
  const channel = MANUAL_CONTACT_CHANNELS[type];
  if (channel) await markContacted(companyId, contactId, channel, 'out');
}

// ────────────────────────────────────────────────────────────────
// Company admins list (for the owner dropdown on contact page)
// ────────────────────────────────────────────────────────────────
export async function listCompanyAdmins(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const companySnap = await getDoc(doc(db, 'companies', companyId));
    if (!companySnap.exists()) return [];
    const adminUids = companySnap.data().adminUids || [];
    if (!adminUids.length) return [];
    const members = await getDocs(collection(db, 'companies', companyId, 'members'));
    const byUid = {};
    members.docs.forEach((d) => { byUid[d.id] = d.data(); });
    const admins = adminUids.map((uid) => ({
      uid,
      displayName: (byUid[uid] && byUid[uid].displayName) || null,
      email: (byUid[uid] && byUid[uid].email) || null
    }));
    // An admin can be on the company's adminUids with no members doc: the
    // owner, and anyone made admin directly rather than through an invite.
    // Without a fallback the Owner field shows their raw uid. Fill the gap
    // from the signed-in user, then from users/{uid}, which the rules let an
    // owner, the user themself, or a same-company admin read.
    const me = auth && auth.currentUser;
    await Promise.all(admins.map(async (a) => {
      if (a.displayName || a.email) return;
      if (me && me.uid === a.uid) {
        a.displayName = me.displayName || null;
        a.email = me.email || null;
        if (a.displayName || a.email) return;
      }
      try {
        const u = await getDoc(doc(db, 'users', a.uid));
        if (u.exists()) {
          const d = u.data() || {};
          a.displayName = d.displayName || d.name || null;
          a.email = d.email || null;
        }
      } catch (err) { /* not readable by this caller; the label falls back */ }
    }));
    return admins;
  } catch (e) {
    console.warn('[crm] listCompanyAdmins failed', e);
    return [];
  }
}

// ────────────────────────────────────────────────────────────────
// Formatting helpers
// ────────────────────────────────────────────────────────────────
export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtDate(ts) {
  if (!ts) return '—';
  try {
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    const now = Date.now();
    const diff = now - d.getTime();
    const day = 86400000;
    if (diff < day) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    if (diff < 7 * day) {
      return Math.floor(diff / day) + 'd ago';
    }
    return d.toLocaleDateString();
  } catch (e) { return '—'; }
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  try {
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch (e) { return '—'; }
}

// Money formatter for deal values ($). Whole dollars, grouped.
export function fmtMoney(n) {
  const v = Number(n);
  if (!isFinite(v)) return '$0';
  try {
    return v.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  } catch (e) { return '$' + Math.round(v); }
}

// Returns a JS Date from a Firestore Timestamp | Date | millis | ISO string.
export function toDate(ts) {
  if (!ts) return null;
  try { return ts.toDate ? ts.toDate() : new Date(ts); } catch (e) { return null; }
}

// ════════════════════════════════════════════════════════════════
// PIPELINES — configurable deal stages. The default pipeline is seeded
// from STAGES so existing contact.stage strings keep resolving 1:1.
// ════════════════════════════════════════════════════════════════
export const DEFAULT_PIPELINE_STAGES = [
  { id: 'new',         label: 'New',         color: '#A0A0A0', order: 0, probability: 0.10 },
  { id: 'contacted',   label: 'Contacted',   color: '#5AA8E6', order: 1, probability: 0.25 },
  { id: 'qualified',   label: 'Qualified',   color: '#9B8CE8', order: 2, probability: 0.50 },
  { id: 'negotiating', label: 'Negotiating', color: '#E8C547', order: 3, probability: 0.75 },
  { id: 'customer',    label: 'Won',         color: '#56D4A8', order: 4, probability: 1.00, won: true },
  { id: 'lost',        label: 'Lost',        color: '#8B4A4A', order: 5, probability: 0.00, lost: true }
];

function pipelinesCol(companyId) { return collection(db, 'companies', companyId, 'pipelines'); }
function pipelineRef(companyId, id) { return doc(db, 'companies', companyId, 'pipelines', id); }
function opportunitiesCol(companyId) { return collection(db, 'companies', companyId, 'opportunities'); }
function opportunityRef(companyId, id) { return doc(db, 'companies', companyId, 'opportunities', id); }
function tasksCol(companyId) { return collection(db, 'companies', companyId, 'tasks'); }
function taskRef(companyId, id) { return doc(db, 'companies', companyId, 'tasks', id); }

export async function listPipelines(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(pipelinesCol(companyId));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { console.warn('[crm] listPipelines failed', e); return []; }
}

// Returns the default pipeline, creating + seeding it on first run.
export async function ensureDefaultPipeline(companyId) {
  if (!firebaseReady || !companyId) return null;
  const existing = await listPipelines(companyId);
  const def = existing.find((p) => p.isDefault) || existing[0];
  if (def) return def;
  const user = auth.currentUser;
  const payload = {
    name: 'Sales Pipeline',
    isDefault: true,
    stages: DEFAULT_PIPELINE_STAGES,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: user ? user.uid : null
  };
  const ref = await addDoc(pipelinesCol(companyId), payload);
  return { id: ref.id, ...payload };
}

export async function updatePipeline(companyId, pipelineId, patch = {}) {
  const clean = {};
  if (patch.name !== undefined) clean.name = patch.name;
  if (patch.stages !== undefined) clean.stages = patch.stages;
  clean.updatedAt = serverTimestamp();
  await updateDoc(pipelineRef(companyId, pipelineId), clean);
}

// ════════════════════════════════════════════════════════════════
// OPPORTUNITIES (deals) — carry revenue. Many per contact.
// ════════════════════════════════════════════════════════════════
export async function listOpportunities(companyId, { pipelineId = null, status = null, contactId = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  const parts = [opportunitiesCol(companyId)];
  if (pipelineId) parts.push(where('pipelineId', '==', pipelineId));
  if (status) parts.push(where('status', '==', status));
  if (contactId) parts.push(where('contactId', '==', contactId));
  try {
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    // Index may be building — fall back to unfiltered read + client filter.
    try {
      const snap = await getDocs(opportunitiesCol(companyId));
      let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (pipelineId) rows = rows.filter((r) => r.pipelineId === pipelineId);
      if (status) rows = rows.filter((r) => r.status === status);
      if (contactId) rows = rows.filter((r) => r.contactId === contactId);
      return rows;
    } catch (e2) { console.warn('[crm] listOpportunities failed', e2); return []; }
  }
}

export async function getOpportunity(companyId, oppId) {
  if (!firebaseReady || !companyId || !oppId) return null;
  const snap = await getDoc(opportunityRef(companyId, oppId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function createOpportunity(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!companyId) throw new Error('companyId required');
  const payload = {
    title: (data.title || '').trim() || 'Untitled deal',
    contactId: data.contactId || null,
    contactName: data.contactName || null,
    pipelineId: data.pipelineId || null,
    stageId: data.stageId || 'new',
    value: Number(data.value) || 0,
    status: data.status || 'open',
    expectedCloseAt: data.expectedCloseAt || null,
    wonAt: null,
    lostAt: null,
    lostReason: null,
    ownerUid: data.ownerUid || user.uid,
    source: data.source || null,
    stripeSessionId: null,
    amountPaid: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: user.uid,
    lastActivityAt: serverTimestamp()
  };
  const ref = await addDoc(opportunitiesCol(companyId), payload);
  if (payload.contactId) {
    try {
      await logActivity(companyId, payload.contactId, {
        type: 'deal_created',
        description: `Deal created: ${payload.title} (${fmtMoney(payload.value)})`,
        meta: { opportunityId: ref.id, value: payload.value }
      });
    } catch (e) {}
  }
  return { id: ref.id, ...payload };
}

export async function updateOpportunity(companyId, oppId, patch = {}) {
  const allowed = ['title', 'value', 'expectedCloseAt', 'ownerUid', 'source', 'contactId', 'contactName', 'pipelineId'];
  const clean = {};
  allowed.forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  clean.updatedAt = serverTimestamp();
  clean.lastActivityAt = serverTimestamp();
  await updateDoc(opportunityRef(companyId, oppId), clean);
}

// Move a deal to a new stage. Stage flags (won/lost) drive the deal status.
export async function setOppStage(companyId, oppId, { toStageId, fromStageId, toStageLabel, won, lost, contactId } = {}) {
  const patch = {
    stageId: toStageId,
    updatedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp()
  };
  if (won) { patch.status = 'won'; patch.wonAt = serverTimestamp(); }
  else if (lost) { patch.status = 'lost'; patch.lostAt = serverTimestamp(); }
  else { patch.status = 'open'; patch.wonAt = null; patch.lostAt = null; }
  await updateDoc(opportunityRef(companyId, oppId), patch);
  if (contactId) {
    try {
      await logActivity(companyId, contactId, {
        type: won ? 'deal_won' : (lost ? 'deal_lost' : 'deal_stage_changed'),
        description: `Deal stage: ${fromStageId || '—'} → ${toStageLabel || toStageId}`,
        meta: { opportunityId: oppId, from: fromStageId || null, to: toStageId }
      });
    } catch (e) {}
  }
}

export async function deleteOpportunity(companyId, oppId) {
  await deleteDoc(opportunityRef(companyId, oppId));
}

// ════════════════════════════════════════════════════════════════
// TASKS — follow-ups, optionally linked to a contact/opportunity.
// ════════════════════════════════════════════════════════════════
export async function listTasks(companyId, { assigneeUid = null, status = null, contactId = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  const parts = [tasksCol(companyId)];
  if (assigneeUid) parts.push(where('assigneeUid', '==', assigneeUid));
  if (status) parts.push(where('status', '==', status));
  if (contactId) parts.push(where('contactId', '==', contactId));
  try {
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    try {
      const snap = await getDocs(tasksCol(companyId));
      let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (assigneeUid) rows = rows.filter((r) => r.assigneeUid === assigneeUid);
      if (status) rows = rows.filter((r) => r.status === status);
      if (contactId) rows = rows.filter((r) => r.contactId === contactId);
      return rows;
    } catch (e2) { console.warn('[crm] listTasks failed', e2); return []; }
  }
}

/**
 * Which pile a task belongs in. Lifted out of tasks.js so the standalone task
 * list and the contact card cannot drift on what "overdue" means — they were
 * about to grow two copies of this.
 */
export function taskBucket(t) {
  if (!t || t.status === 'done') return 'done';
  const due = toDate(t.dueAt);
  if (!due) return 'nodate';
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
  if (due < startOfToday) return 'overdue';
  if (due <= endOfToday) return 'today';
  return 'upcoming';
}

export async function createTask(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!companyId) throw new Error('companyId required');
  const payload = {
    title: (data.title || '').trim() || 'Untitled task',
    contactId: data.contactId || null,
    contactName: data.contactName || null,
    opportunityId: data.opportunityId || null,
    assigneeUid: data.assigneeUid || user.uid,
    dueAt: data.dueAt || null,
    status: 'open',
    priority: ['low', 'normal', 'high'].includes(data.priority) ? data.priority : 'normal',
    completedAt: null,
    completedByUid: null,
    remindedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: user.uid
  };
  const ref = await addDoc(tasksCol(companyId), payload);
  if (payload.contactId) {
    try {
      await logActivity(companyId, payload.contactId, {
        type: 'task_created',
        description: `Task: ${payload.title}`,
        meta: { taskId: ref.id }
      });
    } catch (e) {}
  }
  return { id: ref.id, ...payload };
}

export async function updateTask(companyId, taskId, patch = {}) {
  const allowed = ['title', 'dueAt', 'assigneeUid', 'priority', 'contactId', 'contactName', 'opportunityId'];
  const clean = {};
  allowed.forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  clean.updatedAt = serverTimestamp();
  await updateDoc(taskRef(companyId, taskId), clean);
}

export async function completeTask(companyId, taskId, { contactId, title } = {}) {
  const user = auth.currentUser;
  await updateDoc(taskRef(companyId, taskId), {
    status: 'done',
    completedAt: serverTimestamp(),
    completedByUid: user ? user.uid : null,
    updatedAt: serverTimestamp()
  });
  if (contactId) {
    try {
      await logActivity(companyId, contactId, {
        type: 'task_completed',
        description: `Task completed: ${title || ''}`.trim(),
        meta: { taskId }
      });
    } catch (e) {}
  }
}

export async function reopenTask(companyId, taskId) {
  await updateDoc(taskRef(companyId, taskId), {
    status: 'open', completedAt: null, completedByUid: null, updatedAt: serverTimestamp()
  });
}

export async function deleteTask(companyId, taskId) {
  await deleteDoc(taskRef(companyId, taskId));
}

// ════════════════════════════════════════════════════════════════
// APPOINTMENTS — meetings/bookings, optionally linked to a contact.
// ════════════════════════════════════════════════════════════════
function appointmentsCol(companyId) { return collection(db, 'companies', companyId, 'appointments'); }
function appointmentRef(companyId, id) { return doc(db, 'companies', companyId, 'appointments', id); }

export async function listAppointments(companyId, { contactId = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  const parts = [appointmentsCol(companyId)];
  if (contactId) parts.push(where('contactId', '==', contactId));
  try {
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    try {
      const snap = await getDocs(appointmentsCol(companyId));
      let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (contactId) rows = rows.filter((r) => r.contactId === contactId);
      return rows;
    } catch (e2) { console.warn('[crm] listAppointments failed', e2); return []; }
  }
}

export async function createAppointment(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!companyId) throw new Error('companyId required');
  const payload = {
    title: (data.title || '').trim() || 'Appointment',
    contactId: data.contactId || null,
    contactName: data.contactName || null,
    startAt: data.startAt || null,
    durationMin: Number(data.durationMin) || 30,
    location: data.location || null,
    status: 'scheduled',
    ownerUid: data.ownerUid || user.uid,
    notes: data.notes || null,
    // When Google Calendar is connected, onAppointmentWritten reads this to
    // decide whether the contact gets a calendar invite (an email to them).
    inviteContact: data.inviteContact === true,
    remindedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: user.uid
  };
  const ref = await addDoc(appointmentsCol(companyId), payload);
  if (payload.contactId) {
    try {
      await logActivity(companyId, payload.contactId, {
        type: 'appointment_created',
        description: `Appointment: ${payload.title}`,
        meta: { appointmentId: ref.id }
      });
    } catch (e) {}
  }
  return { id: ref.id, ...payload };
}

export async function updateAppointment(companyId, apptId, patch = {}) {
  const allowed = ['title', 'startAt', 'durationMin', 'location', 'notes', 'contactId', 'contactName', 'ownerUid', 'inviteContact'];
  const clean = {};
  allowed.forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  // Rescheduling re-arms the reminder.
  if (patch.startAt !== undefined) clean.remindedAt = null;
  clean.updatedAt = serverTimestamp();
  await updateDoc(appointmentRef(companyId, apptId), clean);
}

export async function setAppointmentStatus(companyId, apptId, status, { contactId } = {}) {
  await updateDoc(appointmentRef(companyId, apptId), { status, updatedAt: serverTimestamp() });
  if (contactId) {
    try {
      await logActivity(companyId, contactId, {
        type: 'appointment_status',
        description: `Appointment ${status}`,
        meta: { appointmentId: apptId, status }
      });
    } catch (e) {}
  }
}

export async function deleteAppointment(companyId, apptId) {
  await deleteDoc(appointmentRef(companyId, apptId));
}

// ════════════════════════════════════════════════════════════════
// SMS conversations. Sending goes through the sendSms callable;
// messages are written server-side. Reads are client-side.
// ════════════════════════════════════════════════════════════════
function conversationsCol(companyId) { return collection(db, 'companies', companyId, 'conversations'); }

export async function listConversations(companyId, { max = 0 } = {}) {
  if (!firebaseReady || !companyId) return [];
  try {
    const parts = [conversationsCol(companyId), orderBy('lastMessageAt', 'desc')];
    if (max) parts.push(limit(max));
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    try {
      const snap = await getDocs(conversationsCol(companyId));
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      rows.sort((a, b) => {
        const ta = a.lastMessageAt && a.lastMessageAt.toMillis ? a.lastMessageAt.toMillis() : 0;
        const tb = b.lastMessageAt && b.lastMessageAt.toMillis ? b.lastMessageAt.toMillis() : 0;
        return tb - ta;
      });
      return max ? rows.slice(0, max) : rows;
    } catch (e2) { console.warn('[crm] listConversations failed', e2); return []; }
  }
}

// Always returned oldest first. With `max`, only the newest `max` are read.
export async function listMessages(companyId, contactId, { max = 0 } = {}) {
  if (!firebaseReady || !companyId || !contactId) return [];
  try {
    const col = collection(db, 'companies', companyId, 'conversations', contactId, 'messages');
    if (max) {
      const snap = await getDocs(query(col, orderBy('createdAt', 'desc'), limit(max)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })).reverse();
    }
    const snap = await getDocs(query(col, orderBy('createdAt', 'asc')));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { console.warn('[crm] listMessages failed', e); return []; }
}

export async function sendSms(companyId, contactId, body) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'sendSms');
  const res = await call({ companyId, contactId, body });
  return res.data || { ok: true };
}

export async function markConversationRead(companyId, contactId) {
  try {
    await updateDoc(doc(db, 'companies', companyId, 'conversations', contactId), {
      unreadCount: 0, updatedAt: serverTimestamp()
    });
  } catch (e) { /* best-effort */ }
}

// ════════════════════════════════════════════════════════════════
// CRM ASSISTANT — the audit trail.
//
// companies/{cid}/aiPlans holds every change the assistant staged: the prompt
// that caused it, its reasoning, each item with before and after, and after
// approval the per-item results. Rules make it admin-readable and
// server-written only, so nothing here can forge or edit the record.
//
// This is also where shadowed stage proposals live — staged and recorded but
// never applied, so the decision to enable stage writes can be made on evidence
// rather than hope.
// ════════════════════════════════════════════════════════════════

function aiPlansCol(companyId) { return collection(db, 'companies', companyId, 'aiPlans'); }

export async function listAiPlans(companyId, { max = 50 } = {}) {
  if (!firebaseReady || !companyId) return [];
  try {
    // Ordered on one field only, with no where clause. A status filter here
    // would need a composite index, and a bad index declaration is what took
    // the backend deploy down when this feature first shipped. Filtering
    // happens in memory instead.
    const snap = await getDocs(query(aiPlansCol(companyId), orderBy('createdAt', 'desc'), limit(max)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { console.warn('[crm] listAiPlans failed', e); return []; }
}

export async function revertAiPlan(companyId, planId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'crmAssistantRevert');
  const res = await call({ companyId, planId });
  return res.data || { ok: true };
}

/**
 * A plan's real state.
 *
 * Nothing sweeps expired plans: one that was staged and never approved keeps
 * `status: 'pending'` forever, and only discovers it has expired if somebody
 * tries to apply it. Trusting the stored status would show week-old dead
 * proposals as though they were still awaiting a decision.
 */
export function aiPlanState(plan) {
  if (!plan) return 'unknown';
  if (plan.status === 'pending') {
    const exp = toDate(plan.expiresAt);
    if (exp && exp.getTime() < Date.now()) return 'expired';
  }
  return plan.status || 'unknown';
}

/** Applied, something actually landed, and still inside the 7-day window the
 *  crmAssistantRevert callable enforces. */
export function aiPlanRevertable(plan) {
  if (!plan) return false;
  if (!['applied', 'partially_applied'].includes(plan.status)) return false;
  if (!(plan.results || []).some((r) => r.status === 'applied')) return false;
  const at = toDate(plan.appliedAt);
  if (!at) return false;
  return Date.now() - at.getTime() <= 7 * 86400000;
}

/**
 * Every stage change the assistant proposed but was never allowed to make.
 *
 * This is the evaluation set behind CRM_STAGE_WRITES_ENABLED. Read flat across
 * all plans, it answers the only question that matters before switching stage
 * writes on: would I have been happy if these had gone through?
 */
export function shadowedStageItems(plans) {
  const out = [];
  (plans || []).forEach((p) => {
    (p.items || []).forEach((i, idx) => {
      if (i.kind !== 'stage' || !i.shadowed) return;
      out.push({
        planId: p.planId || p.id,
        itemIndex: idx,
        contactId: i.contactId,
        contactName: i.contactName,
        from: (i.before && i.before.stage) || null,
        to: (i.after && i.after.stage) || null,
        reason: (i.after && i.after.reason) || null,
        userPrompt: p.userPrompt || null,
        createdAt: p.createdAt || null,
        automationWarnings: p.automationWarnings || []
      });
    });
  });
  return out;
}

// ════════════════════════════════════════════════════════════════
// EMAIL — two-way, per contact.
//
// Outbound goes through the sendContactEmail callable (SendGrid); inbound
// arrives on the inboundEmailWebhook (SendGrid Inbound Parse) addressed to
// reply+<companyId>.<contactId>@<reply domain>. Both land in the same
// contacts/{id}/emails collection, which is server-written and client-read:
// nothing here can forge or edit a message, only read the record.
// ════════════════════════════════════════════════════════════════

export const DEFAULT_EMAIL_SETTINGS = {
  fromEmail: '',       // blank = the CRM default (anthonybrown@the1pnation.com)
  fromName: '',
  replyTo: '',
  signature: '',
  forwardInboundTo: '' // a copy of every inbound reply to a real mailbox
};

export async function listContactEmails(companyId, contactId) {
  if (!firebaseReady || !companyId || !contactId) return [];
  try {
    const col = collection(db, 'companies', companyId, 'contacts', contactId, 'emails');
    const snap = await getDocs(query(col, orderBy('createdAt', 'asc')));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { console.warn('[crm] listContactEmails failed', e); return []; }
}

/**
 * Send from a contact card. `threadKey`/`inReplyTo` are set when replying
 * from an existing thread so the message stays in it — both in our own
 * timeline and in the lead's mail client.
 */
export async function sendContactEmail(companyId, contactId, { subject, bodyText, bodyHtml, threadKey, inReplyTo } = {}) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'sendContactEmail');
  const res = await call({
    companyId, contactId, subject,
    bodyText: bodyText || '',
    bodyHtml: bodyHtml || '',
    threadKey: threadKey || '',
    inReplyTo: inReplyTo || ''
  });
  return res.data || { ok: true };
}

export async function markContactEmailsRead(companyId, contactId) {
  if (!firebaseReady) return;
  try {
    const call = httpsCallable(functions, 'markContactEmailsRead');
    await call({ companyId, contactId });
  } catch (e) { /* best-effort: a stale badge is not worth an error toast */ }
}

/** Group a flat email list into threads, newest thread first. */
export function groupEmailThreads(emails) {
  const byKey = new Map();
  (emails || []).forEach((e) => {
    const k = e.threadKey || e.id;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(e);
  });
  const at = (e) => (e && e.createdAt && e.createdAt.toMillis ? e.createdAt.toMillis() : 0);
  const threads = [...byKey.entries()].map(([key, msgs]) => {
    msgs.sort((a, b) => at(a) - at(b));
    const last = msgs[msgs.length - 1];
    return {
      key,
      messages: msgs,
      subject: msgs[0].subject || last.subject || '(no subject)',
      lastAt: at(last),
      unread: msgs.some((m) => m.direction === 'in' && m.read === false)
    };
  });
  threads.sort((a, b) => b.lastAt - a.lastAt);
  return threads;
}

/** Company-wide sending identity. Stored on the company doc, like `dialer`. */
export async function getEmailSettings(companyId) {
  if (!firebaseReady || !companyId) return { ...DEFAULT_EMAIL_SETTINGS };
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    const d = snap.exists() ? (snap.data().email || {}) : {};
    return { ...DEFAULT_EMAIL_SETTINGS, ...d };
  } catch (e) { return { ...DEFAULT_EMAIL_SETTINGS }; }
}

export async function updateEmailSettings(companyId, patch = {}) {
  const clean = {};
  Object.keys(DEFAULT_EMAIL_SETTINGS).forEach((k) => {
    if (patch[k] !== undefined) clean[`email.${k}`] = String(patch[k] || '').trim();
  });
  if (!Object.keys(clean).length) return;
  await updateDoc(doc(db, 'companies', companyId), clean);
}

// ── Owner alerts ─────────────────────────────────────────────────
// A hot lead (Alignment Audit, speaking request, contact form, a team's
// Focus Tax report, a Priority Lead) always rings the bell and sends a push.
// The text to the owner's phone is an extra, off until it is switched on here
// with a number. Stored on the company as alerts.{hotLeadText, hotLeadPhone}.
export const DEFAULT_ALERT_SETTINGS = { hotLeadText: false, hotLeadPhone: '' };

/** "+14055551234" from however a US or international number was typed, or ''. */
export function normalizeAlertPhone(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  const digits = t.replace(/\D/g, '');
  let out = '';
  if (t.startsWith('+')) out = '+' + digits;
  else if (digits.length === 10) out = '+1' + digits;
  else if (digits.length === 11 && digits.startsWith('1')) out = '+' + digits;
  return /^\+[1-9]\d{9,14}$/.test(out) ? out : '';
}

export async function getAlertSettings(companyId) {
  if (!firebaseReady || !companyId) return { ...DEFAULT_ALERT_SETTINGS };
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    const d = snap.exists() ? (snap.data().alerts || {}) : {};
    return { hotLeadText: d.hotLeadText === true, hotLeadPhone: String(d.hotLeadPhone || '') };
  } catch (e) { return { ...DEFAULT_ALERT_SETTINGS }; }
}

export async function updateAlertSettings(companyId, { hotLeadText, hotLeadPhone } = {}) {
  await updateDoc(doc(db, 'companies', companyId), {
    'alerts.hotLeadText': hotLeadText === true,
    'alerts.hotLeadPhone': String(hotLeadPhone || '')
  });
}

/** Sends the test text to the saved number. Resolves to the masked number. */
export async function sendHotLeadTestText(companyId) {
  if (!firebaseReady) throw new Error('Offline');
  const res = await httpsCallable(functions, 'testHotLeadText')({ companyId });
  return (res.data && res.data.to) || '';
}

/**
 * Class and mastermind sign-ups (/matrix, /class) that arrived before the CRM
 * kept them. dryRun counts them and changes nothing. Returns
 * { classes, signups, synced, skipped, failed, dryRun }.
 */
export async function syncClassSignups(companyId, { dryRun = false } = {}) {
  if (!firebaseReady) throw new Error('Offline');
  const res = await httpsCallable(functions, 'syncClassSignupsToCrm', { timeout: 300000 })({ companyId, dryRun });
  return res.data || {};
}

/**
 * Paid orders from before purchases reached the CRM. dryRun counts them and
 * changes nothing. Returns
 * { orders, added, already, skipped, failed, buyers, revenue, dryRun, more }.
 */
export async function syncPastBuyers(companyId, { dryRun = false } = {}) {
  if (!firebaseReady) throw new Error('Offline');
  const res = await httpsCallable(functions, 'syncPastBuyersToCrm', { timeout: 540000 })({ companyId, dryRun });
  return res.data || {};
}

// ════════════════════════════════════════════════════════════════
// CALLS — dialer call logs. A call doc is created client-side the moment
// dialing starts (the softphone knows the state before any webhook fires)
// and is then enriched server-side by voiceStatusWebhook with the duration
// and recording URL. Every completed call also lands in the contact's
// activity feed, so the timeline stays the one place to read a lead's
// history regardless of which surface the call was placed from.
// ════════════════════════════════════════════════════════════════

/**
 * Dispositions are required — a call with no outcome is a call that didn't
 * happen as far as the pipeline is concerned. `advanceTo` moves the contact's
 * stage when the outcome implies it; `followUp` asks the UI to open the task
 * or appointment modal straight after logging.
 */
export const CALL_DISPOSITIONS = [
  { id: 'connected',      label: 'Connected',      key: '1', advanceTo: 'contacted' },
  { id: 'booked',         label: 'Booked',         key: '2', advanceTo: 'qualified', followUp: 'appointment' },
  { id: 'callback',       label: 'Callback',       key: '3', advanceTo: 'contacted', followUp: 'task' },
  { id: 'voicemail',      label: 'Voicemail',      key: '4', advanceTo: 'contacted' },
  { id: 'no_answer',      label: 'No answer',      key: '5' },
  { id: 'not_interested', label: 'Not interested', key: '6', advanceTo: 'lost' },
  { id: 'bad_number',     label: 'Bad number',     key: '7' }
];
export const DISPOSITION_IDS = CALL_DISPOSITIONS.map((d) => d.id);

export function dispositionMeta(id) {
  return CALL_DISPOSITIONS.find((d) => d.id === id) || null;
}

function callsCol(companyId) { return collection(db, 'companies', companyId, 'calls'); }
function callRef(companyId, callId) { return doc(db, 'companies', companyId, 'calls', callId); }

export async function listCalls(companyId, { contactId = null, agentUid = null, max = 50 } = {}) {
  if (!firebaseReady || !companyId) return [];
  const parts = [callsCol(companyId)];
  if (contactId) parts.push(where('contactId', '==', contactId));
  if (agentUid) parts.push(where('agentUid', '==', agentUid));
  parts.push(orderBy('createdAt', 'desc'), limit(max));
  try {
    const snap = await getDocs(query(...parts));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    // Same fallback the rest of this module uses: the composite index may not
    // be built yet, and createdAt is null for a call still being written.
    try {
      const snap = await getDocs(callsCol(companyId));
      let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (contactId) rows = rows.filter((r) => r.contactId === contactId);
      if (agentUid) rows = rows.filter((r) => r.agentUid === agentUid);
      rows.sort((a, b) => {
        const ta = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
        const tb = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
        return tb - ta;
      });
      return rows.slice(0, max);
    } catch (e2) { console.warn('[crm] listCalls failed', e2); return []; }
  }
}

export async function createCallLog(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!companyId) throw new Error('companyId required');
  const payload = {
    contactId: data.contactId || null,
    contactName: data.contactName || null,
    contactPhone: data.contactPhone || null,
    direction: data.direction === 'in' ? 'in' : 'out',
    mode: ['softphone', 'bridge', 'manual'].includes(data.mode) ? data.mode : 'manual',
    status: data.status || 'queued',
    disposition: null,
    dispositionNote: null,
    twilioCallSid: data.twilioCallSid || null,
    durationSec: null,
    agentUid: user.uid,
    agentName: user.displayName || user.email || 'Unknown',
    startedAt: data.startedAt || serverTimestamp(),
    endedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(callsCol(companyId), payload);
  return { id: ref.id, ...payload };
}

export async function updateCallLog(companyId, callId, patch = {}) {
  // recordingUrl / recordingStatus are deliberately absent: the rules reject
  // them from a client, because they end up in an <audio src> on the timeline.
  const allowed = ['status', 'twilioCallSid', 'durationSec', 'endedAt', 'mode', 'contactPhone'];
  const clean = {};
  allowed.forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  if (!Object.keys(clean).length) return;
  clean.updatedAt = serverTimestamp();
  await updateDoc(callRef(companyId, callId), clean);
}

/**
 * Close out a call. Writes the outcome onto the call doc and mirrors it into
 * the contact's activity feed via the same logActivity path every other
 * mutation uses.
 *
 * A connecting disposition also stamps `lastContactedAt`. This used to claim
 * `lastActivityAt` "stays honest" and drive the dialer's coldest-first order
 * off it — it does not: that field moves on tag edits and stage saves too, so
 * the coldest-first queue was sorting on record churn as much as on outreach.
 */
export async function setCallDisposition(companyId, callId, { disposition, note, contactId, durationSec } = {}) {
  if (!DISPOSITION_IDS.includes(disposition)) throw new Error('Unknown disposition');
  const patch = {
    disposition,
    dispositionNote: (note || '').trim() || null,
    updatedAt: serverTimestamp()
  };
  if (durationSec != null) patch.durationSec = Number(durationSec) || 0;
  await updateDoc(callRef(companyId, callId), patch);
  if (contactId) {
    const meta = dispositionMeta(disposition);
    const mins = durationSec ? ` (${Math.floor(durationSec / 60)}m ${durationSec % 60}s)` : '';
    try {
      await logActivity(companyId, contactId, {
        type: 'call_logged',
        description: `Call — ${meta ? meta.label : disposition}${mins}${patch.dispositionNote ? ': ' + patch.dispositionNote : ''}`,
        meta: { callId, disposition, durationSec: durationSec || null }
      });
    } catch (e) { /* the contact may have been deleted mid-call */ }
    if (CONTACTED_DISPOSITIONS.has(disposition)) {
      await markContacted(companyId, contactId, 'call', 'out');
    }
  }
}

export async function deleteCallLog(companyId, callId) {
  await deleteDoc(callRef(companyId, callId));
}

// ────────────────────────────────────────────────────────────────
// Voice callables. Each one throws a readable error when calling is not
// configured yet; dialer-core.js turns that into the "not set up" dock state
// rather than letting it surface as an unhandled rejection.
// ────────────────────────────────────────────────────────────────

export async function getVoiceToken(companyId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'getVoiceToken');
  const res = await call({ companyId });
  return res.data;
}

/**
 * The server's consent check, called immediately before the browser dials.
 * Returns { ok, to, callerId }. A rejection is a hard stop: do-not-call is not
 * something to fall back past.
 */
export async function authorizeCall(companyId, contactId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'authorizeCall');
  const res = await call({ companyId, contactId });
  return res.data;
}

export async function startBridgeCall(companyId, contactId, callId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'startBridgeCall');
  const res = await call({ companyId, contactId, callId });
  return res.data;
}

export async function dropVoicemail(companyId, callSid, dropId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'dropVoicemail');
  const res = await call({ companyId, callSid, dropId });
  return res.data;
}

// ────────────────────────────────────────────────────────────────
// Dialer configuration. Company-wide settings (recording mode, quiet hours,
// caller ID) live on the company doc — admins can already update it, so this
// needs no new rules and no extra read on every page. Per-agent preferences
// (softphone vs. cell bridge, and the cell number) live on users/{uid},
// which the user may already self-update.
// ────────────────────────────────────────────────────────────────

export const DEFAULT_DIALER_SETTINGS = {
  recordingMode: 'off',        // 'off' | 'announce' | 'on'
  quietHoursEnabled: true,
  quietHoursStart: 21,         // local hour after which calling is discouraged
  quietHoursEnd: 8,            // local hour before which calling is discouraged
  autoAdvanceSec: 3
};

export async function getDialerSettings(companyId) {
  if (!firebaseReady || !companyId) return { ...DEFAULT_DIALER_SETTINGS };
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    const d = snap.exists() ? (snap.data().dialer || {}) : {};
    return { ...DEFAULT_DIALER_SETTINGS, ...d };
  } catch (e) { return { ...DEFAULT_DIALER_SETTINGS }; }
}

export async function updateDialerSettings(companyId, patch = {}) {
  const clean = {};
  Object.keys(DEFAULT_DIALER_SETTINGS).forEach((k) => {
    if (patch[k] !== undefined) clean[`dialer.${k}`] = patch[k];
  });
  if (!Object.keys(clean).length) return;
  await updateDoc(doc(db, 'companies', companyId), clean);
}

export async function getAgentPrefs(uid) {
  if (!firebaseReady || !uid) return { callMode: 'softphone', mobilePhone: null };
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    const d = snap.exists() ? snap.data() : {};
    return {
      callMode: d.callMode === 'bridge' ? 'bridge' : 'softphone',
      mobilePhone: d.mobilePhone || null
    };
  } catch (e) { return { callMode: 'softphone', mobilePhone: null }; }
}

export async function updateAgentPrefs(uid, patch = {}) {
  const clean = {};
  if (patch.callMode !== undefined) clean.callMode = patch.callMode === 'bridge' ? 'bridge' : 'softphone';
  if (patch.mobilePhone !== undefined) clean.mobilePhone = (patch.mobilePhone || '').trim() || null;
  if (!Object.keys(clean).length) return;
  await setDoc(doc(db, 'users', uid), clean, { merge: true });
}

/**
 * TCPA quiet hours. Returns a reason string when the given time is outside
 * the allowed window, or null when it is fine to dial. The UI asks for an
 * explicit confirm rather than blocking outright — the rule is about consent,
 * and a returned call the lead asked for at 9pm is legitimate.
 *
 * Note this uses the AGENT's local clock. Per-contact timezone would be more
 * correct, but the contact record has no timezone field today and guessing one
 * from an area code is worse than being honest about the limitation.
 */
export function quietHoursWarning(settings, when = new Date()) {
  const s = { ...DEFAULT_DIALER_SETTINGS, ...(settings || {}) };
  if (!s.quietHoursEnabled) return null;
  const h = when.getHours();
  const start = Number(s.quietHoursStart);
  const end = Number(s.quietHoursEnd);
  const inside = start > end ? (h >= start || h < end) : (h >= start && h < end);
  if (!inside) return null;
  return `It is ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} locally, inside your quiet hours (${start}:00–${end}:00).`;
}

/** Can this contact be called at all? Mirrors the smsOptedOut guard. */
export function callBlockReason(contact) {
  if (!contact) return 'No contact selected.';
  if (contact.doNotCall === true) return 'This contact is on your do-not-call list.';
  if (!contact.phone) return 'This contact has no phone number.';
  return null;
}

// ────────────────────────────────────────────────────────────────
// Google Calendar integration. Tokens never reach the client: the status
// mirror at companies/{cid}/integrations/google is all the browser can read,
// and connecting/disconnecting go through callables on the Admin SDK.
// ────────────────────────────────────────────────────────────────

export async function getGoogleCalendarStatus(companyId) {
  if (!firebaseReady || !companyId) return { connected: false };
  try {
    const snap = await getDoc(doc(db, 'companies', companyId, 'integrations', 'google'));
    return snap.exists() ? { connected: false, ...snap.data() } : { connected: false };
  } catch (e) { return { connected: false }; }
}

/** Returns the Google consent URL to send the browser to. */
export async function startGoogleCalendarConnect(companyId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'googleOAuthStart');
  const res = await call({ companyId, returnTo: location.pathname + location.search });
  return res.data && res.data.url;
}

export async function disconnectGoogleCalendar(companyId) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'googleDisconnect');
  const res = await call({ companyId });
  return res.data;
}

/** Best-effort: renew the push channel if it is close to expiring. */
export async function ensureGoogleWatch(companyId) {
  if (!firebaseReady || !companyId) return null;
  try {
    const call = httpsCallable(functions, 'ensureGoogleWatch');
    const res = await call({ companyId });
    return res.data;
  } catch (e) { return null; }
}

// ════════════════════════════════════════════════════════════════
// MESSAGE TEMPLATES — saved SMS/email snippets with {{merge}} fields.
// Rendering lives in merge-fields.js; this is just storage.
// ════════════════════════════════════════════════════════════════
function templatesCol(companyId) { return collection(db, 'companies', companyId, 'messageTemplates'); }

export async function listTemplates(companyId, { channel = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(templatesCol(companyId));
    let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (channel) rows = rows.filter((r) => r.channel === channel);
    // Most-used first, then by name — the picker is a speed tool.
    rows.sort((a, b) => (b.useCount || 0) - (a.useCount || 0) || String(a.name || '').localeCompare(String(b.name || '')));
    return rows;
  } catch (e) { console.warn('[crm] listTemplates failed', e); return []; }
}

export async function createTemplate(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payload = {
    name: (data.name || '').trim() || 'Untitled',
    channel: data.channel === 'email' ? 'email' : 'sms',
    subject: data.channel === 'email' ? ((data.subject || '').trim() || null) : null,
    body: (data.body || '').trim(),
    category: (data.category || '').trim() || null,
    useCount: 0,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  if (!payload.body) throw new Error('Template body is empty');
  const ref = await addDoc(templatesCol(companyId), payload);
  return { id: ref.id, ...payload };
}

export async function updateTemplate(companyId, templateId, patch = {}) {
  const allowed = ['name', 'subject', 'body', 'category', 'channel'];
  const clean = {};
  allowed.forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  clean.updatedAt = serverTimestamp();
  await updateDoc(doc(db, 'companies', companyId, 'messageTemplates', templateId), clean);
}

export async function deleteTemplate(companyId, templateId) {
  await deleteDoc(doc(db, 'companies', companyId, 'messageTemplates', templateId));
}

/** Best-effort usage counter so the picker floats the real favourites. */
export async function bumpTemplateUse(companyId, templateId) {
  try {
    const ref = doc(db, 'companies', companyId, 'messageTemplates', templateId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, { useCount: (snap.data().useCount || 0) + 1, lastUsedAt: serverTimestamp() });
  } catch (e) { /* not worth surfacing */ }
}

/** Company display name, for {{companyName}}. Cached per page load. */
let _companyNameCache = {};
export async function getCompanyName(companyId) {
  if (!firebaseReady || !companyId) return '';
  if (_companyNameCache[companyId] !== undefined) return _companyNameCache[companyId];
  try {
    const snap = await getDoc(doc(db, 'companies', companyId));
    _companyNameCache[companyId] = snap.exists() ? (snap.data().name || '') : '';
  } catch (e) { _companyNameCache[companyId] = ''; }
  return _companyNameCache[companyId];
}

// ════════════════════════════════════════════════════════════════
// VOICEMAIL DROPS — prerecorded greetings for the dialer's one-click drop.
// The audio is uploaded to Storage by the browser; the doc (and its play
// token) is created by the registerVoicemailDrop callable so the token is
// never chosen client-side.
// ════════════════════════════════════════════════════════════════
function voicemailDropsCol(companyId) { return collection(db, 'companies', companyId, 'voicemailDrops'); }

export async function listVoicemailDrops(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(voicemailDropsCol(companyId));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rows.sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0)
      || ((b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0) - (a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0)));
    return rows;
  } catch (e) { console.warn('[crm] listVoicemailDrops failed', e); return []; }
}

export async function registerVoicemailDrop(companyId, { name, storagePath, contentType, durationSec, isDefault } = {}) {
  if (!firebaseReady) throw new Error('Offline');
  const call = httpsCallable(functions, 'registerVoicemailDrop');
  const res = await call({ companyId, name, storagePath, contentType, durationSec, isDefault: !!isDefault });
  return res.data;
}

export async function setDefaultVoicemailDrop(companyId, dropId) {
  const rows = await listVoicemailDrops(companyId);
  await Promise.all(rows.map((r) => updateDoc(
    doc(db, 'companies', companyId, 'voicemailDrops', r.id),
    { isDefault: r.id === dropId, updatedAt: serverTimestamp() }
  )));
}

export async function deleteVoicemailDrop(companyId, dropId) {
  await deleteDoc(doc(db, 'companies', companyId, 'voicemailDrops', dropId));
}

// ════════════════════════════════════════════════════════════════
// SMART LISTS — saved contact filters. Evaluated client-side against the
// already-loaded contact array: the volumes here do not justify server
// queries, and it sidesteps a pile of composite indexes.
// ════════════════════════════════════════════════════════════════
function smartListsCol(companyId) { return collection(db, 'companies', companyId, 'smartLists'); }

export const DEFAULT_SMART_LISTS = [
  { name: 'Never contacted', filters: { stages: ['new'], hasPhone: true }, sort: 'coldest' },
  { name: 'No answer 3×',    filters: { noAnswerAtLeast: 3, hasPhone: true }, sort: 'coldest' },
  { name: 'Booked this week', filters: { bookedWithinDays: 7 }, sort: 'newest' }
];

export async function listSmartLists(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(smartListsCol(companyId));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    return rows;
  } catch (e) { console.warn('[crm] listSmartLists failed', e); return []; }
}

export async function createSmartList(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payload = {
    name: (data.name || '').trim() || 'Untitled list',
    filters: data.filters && typeof data.filters === 'object' ? data.filters : {},
    sort: data.sort === 'newest' ? 'newest' : 'coldest',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(smartListsCol(companyId), payload);
  return { id: ref.id, ...payload };
}

export async function updateSmartList(companyId, listId, patch = {}) {
  const clean = {};
  ['name', 'filters', 'sort'].forEach((k) => { if (patch[k] !== undefined) clean[k] = patch[k]; });
  clean.updatedAt = serverTimestamp();
  await updateDoc(doc(db, 'companies', companyId, 'smartLists', listId), clean);
}

export async function deleteSmartList(companyId, listId) {
  await deleteDoc(doc(db, 'companies', companyId, 'smartLists', listId));
}

/** Seed the three defaults for a company that has none. Idempotent. */
export async function ensureDefaultSmartLists(companyId) {
  const existing = await listSmartLists(companyId);
  if (existing.length) return existing;
  for (const l of DEFAULT_SMART_LISTS) {
    try { await createSmartList(companyId, l); } catch (e) {}
  }
  return listSmartLists(companyId);
}

/**
 * Apply a smart list's filters. `calls` (all recent calls for the company)
 * and `appointments` are optional; filters that need them are skipped when
 * they are absent rather than silently matching everything.
 */
export function applySmartList(list, contacts, { calls = null, appointments = null } = {}) {
  const f = (list && list.filters) || {};
  let rows = contacts.slice();
  if (Array.isArray(f.stages) && f.stages.length) rows = rows.filter((c) => f.stages.includes(c.stage));
  if (Array.isArray(f.tags) && f.tags.length) rows = rows.filter((c) => f.tags.some((t) => (c.tags || []).includes(t)));
  if (f.ownerUid) rows = rows.filter((c) => c.ownerUid === f.ownerUid);
  if (f.source) rows = rows.filter((c) => c.source === f.source);
  if (f.hasPhone) rows = rows.filter((c) => !!c.phone);
  if (f.hasEmail) rows = rows.filter((c) => !!c.email);
  if (f.excludeDoNotCall !== false) rows = rows.filter((c) => c.doNotCall !== true);
  if (f.lastActivityOlderThanDays) {
    const cutoff = Date.now() - Number(f.lastActivityOlderThanDays) * 86400000;
    rows = rows.filter((c) => {
      const t = c.lastActivityAt && c.lastActivityAt.toMillis ? c.lastActivityAt.toMillis() : 0;
      return t < cutoff;
    });
  }
  if (f.noAnswerAtLeast && Array.isArray(calls)) {
    const counts = {};
    calls.forEach((cl) => {
      if (cl.disposition === 'no_answer' || cl.disposition === 'voicemail') counts[cl.contactId] = (counts[cl.contactId] || 0) + 1;
    });
    rows = rows.filter((c) => (counts[c.id] || 0) >= Number(f.noAnswerAtLeast));
  }
  if (f.bookedWithinDays && Array.isArray(appointments)) {
    const cutoff = Date.now() - Number(f.bookedWithinDays) * 86400000;
    const booked = new Set(appointments
      .filter((a) => a.contactId && ((a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0) >= cutoff))
      .map((a) => a.contactId));
    rows = rows.filter((c) => booked.has(c.id));
  }
  rows.sort((a, b) => {
    const ta = a.lastActivityAt && a.lastActivityAt.toMillis ? a.lastActivityAt.toMillis() : 0;
    const tb = b.lastActivityAt && b.lastActivityAt.toMillis ? b.lastActivityAt.toMillis() : 0;
    return list && list.sort === 'newest' ? tb - ta : ta - tb;
  });
  return rows;
}

// ════════════════════════════════════════════════════════════════
// SEQUENCES — multi-step follow-up cadences, and per-contact enrollments.
// Steps are executed by runAutomationTick (Admin SDK); the client creates
// sequences, enrolls contacts, and stops enrollments, but never advances
// currentStep/nextRunAt itself — rules refuse it.
// ════════════════════════════════════════════════════════════════
function sequencesCol(companyId) { return collection(db, 'companies', companyId, 'sequences'); }
function enrollmentsCol(companyId) { return collection(db, 'companies', companyId, 'enrollments'); }

export const SEQUENCE_TRIGGERS = [
  { id: 'manual',       label: 'Manual only' },
  { id: 'stage_change', label: 'Contact enters a stage' },
  { id: 'disposition',  label: 'Call logged with an outcome' },
  { id: 'tag_added',    label: 'Tag added' },
  { id: 'appointment_booked', label: 'Books an appointment' },
  { id: 'purchase',     label: 'Makes a purchase' },
  { id: 'recruit_stage', label: 'Recruit reaches a recruiting stage' },
  // The only trigger that is a silence, not an event. The clock looks once a
  // day (functions/index.js enrollQuietLeads, rules in functions/quiet-leads.js).
  { id: 'went_quiet', label: 'Lead goes quiet (no contact for N days)' }
];

// "Lead goes quiet": the days of silence it waits for, and how long after
// that mark a lead still qualifies. The server holds the same numbers
// (functions/quiet-leads.js); a test compares them.
export const QUIET_DAYS_DEFAULT = 30;
export const QUIET_WINDOW_DAYS = 14;
// The same floor and ceiling the server applies (functions/quiet-leads.js),
// so the editor never shows a number the server will not use.
export const QUIET_DAYS_MIN = 7;
export const QUIET_DAYS_MAX = 365;
export function clampQuietDays(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return QUIET_DAYS_DEFAULT;
  return Math.min(QUIET_DAYS_MAX, Math.max(QUIET_DAYS_MIN, n));
}

/** "Alignment Audit, Priority Lead" -> ['Alignment Audit', 'Priority Lead']. */
export function parseTagList(text) {
  const seen = new Set();
  return String(Array.isArray(text) ? text.join(',') : (text || '')).split(',')
    .map((t) => t.trim().replace(/^#/, '')).filter((t) => {
      const k = t.toLowerCase();
      if (!t || seen.has(k)) return false;
      seen.add(k); return true;
    }).slice(0, 20);
}

// What a "Makes a purchase" sequence can be narrowed to. The ids are the
// kinds recordCrmPurchase reports (functions/index.js PURCHASE_KINDS).
export const PURCHASE_KINDS = [
  { id: 'course',          label: 'A course or certification' },
  { id: 'product',         label: 'A store product (book, audiobook)' },
  { id: 'membership',      label: 'The membership' },
  { id: 'license-renewal', label: 'A license renewal' },
  { id: 'hand-sale',       label: 'A book sold by hand' }
];

export async function listSequences(companyId) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(sequencesCol(companyId));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    return rows;
  } catch (e) { console.warn('[crm] listSequences failed', e); return []; }
}

export async function getSequence(companyId, sequenceId) {
  const snap = await getDoc(doc(db, 'companies', companyId, 'sequences', sequenceId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

function cleanSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map((s, i) => ({
    order: i,
    channel: ['sms', 'email', 'task'].includes(s.channel) ? s.channel : 'sms',
    delayHours: Math.max(0, Number(s.delayHours) || 0),
    templateId: s.templateId || null,
    subject: (s.subject || '').trim() || null,
    body: (s.body || '').trim() || null
  }));
}

export async function createSequence(companyId, data = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const payload = {
    name: (data.name || '').trim() || 'Untitled sequence',
    active: data.active !== false,
    trigger: {
      type: SEQUENCE_TRIGGERS.some((t) => t.id === (data.trigger && data.trigger.type)) ? data.trigger.type : 'manual',
      value: (data.trigger && data.trigger.value) || null
    },
    steps: cleanSteps(data.steps),
    stopOnReply: data.stopOnReply !== false,
    // Read by stopEnrollmentsForContact: false keeps this sequence running
    // when the contact books or buys.
    stopOnBooking: data.stopOnBooking !== false,
    stopOnPurchase: data.stopOnPurchase !== false,
    // Read by autoEnroll: with tags named, only contacts carrying one of
    // them are enrolled.
    onlyIfTagged: parseTagList(data.onlyIfTagged),
    // Read by the sequence sender: 'inquiry' texts need the first SMS consent
    // box, anything else is marketing and needs both.
    smsPurpose: data.smsPurpose === 'inquiry' ? 'inquiry' : 'marketing',
    enrolledCount: 0,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(sequencesCol(companyId), payload);
  return { id: ref.id, ...payload };
}

export async function updateSequence(companyId, sequenceId, patch = {}) {
  const clean = {};
  if (patch.name !== undefined) clean.name = (patch.name || '').trim() || 'Untitled sequence';
  if (patch.active !== undefined) clean.active = !!patch.active;
  if (patch.trigger !== undefined) clean.trigger = { type: patch.trigger.type || 'manual', value: patch.trigger.value || null };
  if (patch.steps !== undefined) clean.steps = cleanSteps(patch.steps);
  if (patch.stopOnReply !== undefined) clean.stopOnReply = !!patch.stopOnReply;
  if (patch.stopOnBooking !== undefined) clean.stopOnBooking = !!patch.stopOnBooking;
  if (patch.stopOnPurchase !== undefined) clean.stopOnPurchase = !!patch.stopOnPurchase;
  if (patch.onlyIfTagged !== undefined) clean.onlyIfTagged = parseTagList(patch.onlyIfTagged);
  if (patch.smsPurpose !== undefined) clean.smsPurpose = patch.smsPurpose === 'inquiry' ? 'inquiry' : 'marketing';
  clean.updatedAt = serverTimestamp();
  await updateDoc(doc(db, 'companies', companyId, 'sequences', sequenceId), clean);
}

/**
 * How many leads a saved "Lead goes quiet" sequence would reach today.
 * Reads only: nobody is enrolled. Resolves to
 * { days, windowDays, dailyCap, qualify, today, names, skipped }.
 */
export async function previewQuietLeads(companyId, sequenceId) {
  if (!firebaseReady) throw new Error('Offline');
  const res = await httpsCallable(functions, 'previewQuietLeads')({ companyId, sequenceId });
  return res.data || {};
}

export async function deleteSequence(companyId, sequenceId) {
  await deleteDoc(doc(db, 'companies', companyId, 'sequences', sequenceId));
}

export async function listEnrollments(companyId, { sequenceId = null, contactId = null, status = null } = {}) {
  if (!firebaseReady || !companyId) return [];
  try {
    const snap = await getDocs(enrollmentsCol(companyId));
    let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (sequenceId) rows = rows.filter((r) => r.sequenceId === sequenceId);
    if (contactId) rows = rows.filter((r) => r.contactId === contactId);
    if (status) rows = rows.filter((r) => r.status === status);
    return rows;
  } catch (e) { console.warn('[crm] listEnrollments failed', e); return []; }
}

/**
 * Enroll a contact. The first step's delay is applied from now, so a
 * sequence whose first step is "0 hours" fires on the next tick. Refuses
 * a duplicate active enrollment in the same sequence.
 */
export async function enrollContact(companyId, sequenceId, contact, { source = 'manual' } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  if (!contact || !contact.id) throw new Error('contact required');
  const seq = await getSequence(companyId, sequenceId);
  if (!seq) throw new Error('Sequence not found');
  if (!seq.steps || !seq.steps.length) throw new Error('This sequence has no steps yet');
  const dupes = await listEnrollments(companyId, { sequenceId, contactId: contact.id, status: 'active' });
  if (dupes.length) throw new Error(`${contact.name || 'This contact'} is already in this sequence`);
  const firstDelayMs = (Number(seq.steps[0].delayHours) || 0) * 3600 * 1000;
  const payload = {
    sequenceId,
    sequenceName: seq.name || null,
    contactId: contact.id,
    contactName: contact.name || null,
    status: 'active',
    currentStep: 0,
    nextRunAt: new Date(Date.now() + firstDelayMs),
    source,
    startedAt: serverTimestamp(),
    stoppedAt: null,
    stoppedReason: null,
    enrolledBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(enrollmentsCol(companyId), payload);
  try {
    await logActivity(companyId, contact.id, {
      type: 'sequence_enrolled',
      description: `Enrolled in sequence: ${seq.name}`,
      meta: { sequenceId, enrollmentId: ref.id }
    });
  } catch (e) {}
  return { id: ref.id, ...payload };
}

export async function stopEnrollment(companyId, enrollmentId, { reason = 'manual', contactId = null, sequenceName = null } = {}) {
  await updateDoc(doc(db, 'companies', companyId, 'enrollments', enrollmentId), {
    status: 'stopped', stoppedAt: serverTimestamp(), stoppedReason: reason, updatedAt: serverTimestamp()
  });
  if (contactId) {
    try {
      await logActivity(companyId, contactId, {
        type: 'sequence_stopped',
        description: `Removed from sequence${sequenceName ? ': ' + sequenceName : ''}`,
        meta: { enrollmentId, reason }
      });
    } catch (e) {}
  }
}

/** Ask the server to process due steps now (best-effort; the tick also runs on a schedule). */
export async function runAutomationNow(companyId) {
  if (!firebaseReady) return null;
  try {
    const call = httpsCallable(functions, 'runAutomationNowForCompany');
    const res = await call({ companyId });
    return res.data;
  } catch (e) { return null; }
}

/** When the automation clock last ran: { lastFinishedAt, minutesAgo, lastOk }, or null if unknown. */
export async function getAutomationClock(companyId) {
  if (!firebaseReady) return null;
  try {
    const call = httpsCallable(functions, 'getAutomationClock');
    const res = await call({ companyId });
    return res.data;
  } catch (e) { return null; }
}

/**
 * What has to be in place before a sequence is switched on: the clock, email
 * sending, where replies go, the calendar and texts. Facts only; the page
 * turns them into a list (sequence-results-core.js). null when unreachable.
 */
export async function getSequenceReadiness(companyId) {
  if (!firebaseReady || !companyId) return null;
  try {
    const call = httpsCallable(functions, 'getSequenceReadiness');
    const res = await call({ companyId });
    return res.data;
  } catch (e) { return null; }
}

/**
 * Send every message of a saved sequence to the signed-in admin's own inbox.
 * Nobody is enrolled and nothing is recorded. Throws with the server's reason.
 */
export async function sendSequenceTest(companyId, sequenceId) {
  const call = httpsCallable(functions, 'sendSequenceTest');
  const res = await call({ companyId, sequenceId });
  return res.data;
}
