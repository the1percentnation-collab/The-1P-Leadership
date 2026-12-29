// Firestore security-rules regression tests.
//
// These run against the real Firestore emulator, so every assertion is an
// actual rule evaluation rather than a reading of the rules file.
//
// Run:
//   cd tests && npm install
//   npm test
//
// Each case below pins a rule that was found broken or dangerously open in
// the September 2026 site audit. Before the fixes, six of these failed:
// individual members could not post at all, any signed-in member could read
// every other company's posts, a non-owner admin could not list the companies
// they administer, and anyone at all could read a company's invite codes.
import fs from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, getDocs, serverTimestamp,
  arrayUnion, arrayRemove
} from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-1p',
  firestore: {
    host: '127.0.0.1',
    port: 8080,
    rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  }
});

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, String(e.message || e).split('\n')[0]]); }
}

// ── Seed ───────────────────────────────────────────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  // An individual member: no companyId.
  await setDoc(doc(db, 'users/solo'), { email: 'solo@x.com', role: 'user', companyId: null });
  // A company member.
  await setDoc(doc(db, 'users/emp'), { email: 'emp@x.com', role: 'user', companyId: 'co1' });
  // A member of a different company.
  await setDoc(doc(db, 'users/emp2'), { email: 'emp2@x.com', role: 'user', companyId: 'co2' });
  // An admin added straight to adminUids, with no companyId on their user doc.
  await setDoc(doc(db, 'users/adm'), { email: 'adm@x.com', role: 'admin', companyId: null });
  // Platform staff (the owner's own team). Not an admin of any company.
  await setDoc(doc(db, 'users/stf'), { email: 'stf@x.com', role: 'staff', companyId: null });
  await setDoc(doc(db, 'companies/co1'), { name: 'Co One', adminUids: ['adm'], seatCount: 10, seatsUsed: 1 });
  await setDoc(doc(db, 'companies/co2'), { name: 'Co Two', adminUids: ['other'], seatCount: 10, seatsUsed: 1 });
  await setDoc(doc(db, 'companies/co1/invites/ABC123'), { code: 'ABC123', status: 'pending', email: 'x@y.com' });
  // Existing posts: one global, one per company.
  await setDoc(doc(db, 'posts/pGlobal'), { authorUid: 'solo', companyId: null, text: 'hi', category: 'general', likeCount: 0, commentCount: 0, pinned: false });
  await setDoc(doc(db, 'posts/pCo1'), { authorUid: 'emp', companyId: 'co1', text: 'hi', category: 'general', likeCount: 0, commentCount: 0, pinned: false });
  await setDoc(doc(db, 'posts/pCo2'), { authorUid: 'emp2', companyId: 'co2', text: 'secret', category: 'general', likeCount: 0, commentCount: 0, pinned: false });
  // Dialer + integration fixtures.
  await setDoc(doc(db, 'companies/co1/contacts/c1'), { name: 'Lead One', phone: '+15555550100', stage: 'new', tags: [] });
  await setDoc(doc(db, 'companies/co1/calls/call1'), {
    contactId: 'c1', direction: 'out', mode: 'softphone', status: 'completed',
    agentUid: 'adm', recordingUrl: 'https://api.twilio.com/real.mp3', recordingStatus: 'ready'
  });
  await setDoc(doc(db, 'companies/co1/private/googleOAuth'), { refreshToken: 'super-secret-token' });
  await setDoc(doc(db, 'companies/co1/integrations/google'), { connected: true, googleEmail: 'a@b.com' });
  await setDoc(doc(db, 'companies/co1/enrollments/e1'), { sequenceId: 's1', contactId: 'c1', status: 'active', currentStep: 0 });
  await setDoc(doc(db, 'oauthStates/st1'), { companyId: 'co1', uid: 'adm' });
  // A beta cohort record, written server-side only.
  await setDoc(doc(db, 'betaTesters/tester@x.com'), {
    email: 'tester@x.com', name: 'Tester', status: 'granted', feedbackCount: 0
  });
  // Dashboard spotlight announcement.
  await setDoc(doc(db, 'announcements/a1'), {
    title: 'Launch week', body: 'The new course opens Monday.', kind: 'course',
    priority: 10, audience: 'all', active: true, publishAt: new Date()
  });
});

const solo = env.authenticatedContext('solo').firestore();
const emp = env.authenticatedContext('emp').firestore();
const emp2 = env.authenticatedContext('emp2').firestore();
const adm = env.authenticatedContext('adm').firestore();
const stf = env.authenticatedContext('stf').firestore();
const owner = env.authenticatedContext('own', { role: 'owner' }).firestore();
const anon = env.unauthenticatedContext().firestore();

const newPost = (uid, companyId) => ({
  authorUid: uid, authorName: 'X', authorAvatar: null, authorRole: 'user',
  text: 'hello', imageUrl: null, likeCount: 0, commentCount: 0,
  companyId, category: 'general', pinned: false, mentionedUids: [],
  createdAt: serverTimestamp(), updatedAt: serverTimestamp()
});

// ── The fix: individual members can post ───────────────────────────────────
await t('individual member (no companyId) CAN create a global post',
  () => assertSucceeds(addDoc(collection(solo, 'posts'), newPost('solo', null))));

await t('owner CAN still create a global post',
  () => assertSucceeds(addDoc(collection(owner, 'posts'), newPost('own', null))));

await t('company member CAN create a post in their own company',
  () => assertSucceeds(addDoc(collection(emp, 'posts'), newPost('emp', 'co1'))));

// ── Not a hole: company scoping still enforced ─────────────────────────────
await t('company member CANNOT post into another company',
  () => assertFails(addDoc(collection(emp, 'posts'), newPost('emp', 'co2'))));

await t('company member CANNOT post globally (would escape their company)',
  () => assertFails(addDoc(collection(emp, 'posts'), newPost('emp', null))));

await t('nobody can forge authorUid',
  () => assertFails(addDoc(collection(solo, 'posts'), newPost('emp', null))));

await t('anonymous CANNOT post',
  () => assertFails(addDoc(collection(anon, 'posts'), newPost('solo', null))));

// ── The fix: posts list is no longer open to every signed-in user ──────────
await t('member CANNOT list all posts across companies',
  () => assertFails(getDocs(collection(emp, 'posts'))));

await t('member CAN list their own company posts',
  () => assertSucceeds(getDocs(query(collection(emp, 'posts'), where('companyId', '==', 'co1')))));

await t('member CANNOT list another company posts',
  () => assertFails(getDocs(query(collection(emp, 'posts'), where('companyId', '==', 'co2')))));

await t('member CAN list global posts',
  () => assertSucceeds(getDocs(query(collection(emp, 'posts'), where('companyId', '==', null)))));

await t('owner CAN list all posts',
  () => assertSucceeds(getDocs(collection(owner, 'posts'))));

// ── The fix: companies list for a non-owner admin ─────────────────────────
await t('admin in adminUids CAN list their own companies',
  () => assertSucceeds(getDocs(query(collection(adm, 'companies'), where('adminUids', 'array-contains', 'adm')))));

await t('admin CANNOT list all companies',
  () => assertFails(getDocs(collection(adm, 'companies'))));

await t('member CANNOT list companies they do not admin',
  () => assertFails(getDocs(query(collection(emp, 'companies'), where('adminUids', 'array-contains', 'adm')))));

await t('owner CAN list all companies',
  () => assertSucceeds(getDocs(collection(owner, 'companies'))));

// ── The fix: invite codes are no longer world-readable ────────────────────
await t('anonymous CANNOT read an invite code',
  () => assertFails(getDoc(doc(anon, 'companies/co1/invites/ABC123'))));

await t('unrelated member CANNOT enumerate invite codes',
  () => assertFails(getDocs(collection(emp2, 'companies/co1/invites'))));

await t('company admin CAN still read their own invites',
  () => assertSucceeds(getDocs(collection(adm, 'companies/co1/invites'))));

await t('owner CAN still read invites',
  () => assertSucceeds(getDoc(doc(owner, 'companies/co1/invites/ABC123'))));

// ── Dialer: call logs are company-scoped, recordings are server-only ──────
await t('company admin CAN read their own call logs',
  () => assertSucceeds(getDocs(collection(adm, 'companies/co1/calls'))));

await t('another company member CANNOT read call logs',
  () => assertFails(getDocs(collection(emp2, 'companies/co1/calls'))));

await t('anonymous CANNOT read call logs',
  () => assertFails(getDoc(doc(anon, 'companies/co1/calls/call1'))));

await t('company admin CAN create a call log',
  () => assertSucceeds(addDoc(collection(adm, 'companies/co1/calls'), {
    contactId: 'c1', direction: 'out', mode: 'softphone', status: 'queued', agentUid: 'adm'
  })));

await t('admin CANNOT forge a recordingUrl on create',
  () => assertFails(addDoc(collection(adm, 'companies/co1/calls'), {
    contactId: 'c1', direction: 'out', status: 'completed', agentUid: 'adm',
    recordingUrl: 'https://evil.example/x.mp3'
  })));

await t('admin CANNOT overwrite a recordingUrl on update',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/calls/call1'), {
    recordingUrl: 'https://evil.example/x.mp3'
  })));

await t('admin CAN still update a call status',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/calls/call1'), { status: 'completed' })));

// SMS consent is server-written only: the lead form and the recordSmsConsent
// callable both leave an activity naming the actor, and a client write would
// bypass that trail.
await t('admin can update a contact\'s ordinary fields',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { name: 'Lead One Renamed' })));
await t('admin cannot grant smsConsent from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { smsConsent: true })));
await t('admin cannot clear a recorded decline from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { smsConsentDeclinedAt: null })));
await t('admin cannot create a contact pre-consented',
  () => assertFails(setDoc(doc(adm, 'companies/co1/contacts/c9'), { name: 'Pre', smsConsent: true })));
// The rest of what the send gate reads is server-written too: the second
// (marketing) box, the record that someone texted first, and a STOP.
await t('admin cannot grant the marketing text box from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { smsMarketingConsent: true })));
await t('admin cannot rewrite the recorded marketing wording from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { marketingConsent: true, marketingConsentText: 'By checking this box, you agree to receive marketing and promotional text messages' })));
await t('admin cannot mark a contact as having texted first from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { smsConversationalAt: new Date() })));
await t('admin cannot clear a STOP from the client',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { smsOptedOut: false })));
await t('admin cannot create a contact carrying marketing text consent',
  () => assertFails(setDoc(doc(adm, 'companies/co1/contacts/c10'), { name: 'Pre', smsMarketingConsent: true })));
await t('admin can still edit a contact around those fields',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/contacts/c1'), { tags: ['Speaking'], stage: 'qualified' })));

// ── OAuth refresh tokens are readable by nobody, owner included ───────────
await t('company admin CANNOT read the Google refresh token',
  () => assertFails(getDoc(doc(adm, 'companies/co1/private/googleOAuth'))));

await t('OWNER CANNOT read the Google refresh token either',
  () => assertFails(getDoc(doc(owner, 'companies/co1/private/googleOAuth'))));

await t('nobody can write the private OAuth doc',
  () => assertFails(setDoc(doc(adm, 'companies/co1/private/googleOAuth'), { refreshToken: 'mine' })));

await t('nobody can read an OAuth state token',
  () => assertFails(getDoc(doc(adm, 'oauthStates/st1'))));

// ── Integration status is a read-only mirror ──────────────────────────────
await t('company admin CAN read integration status',
  () => assertSucceeds(getDoc(doc(adm, 'companies/co1/integrations/google'))));

await t('company admin CANNOT write integration status',
  () => assertFails(setDoc(doc(adm, 'companies/co1/integrations/google'), { connected: false })));

await t('another company CANNOT read integration status',
  () => assertFails(getDoc(doc(emp2, 'companies/co1/integrations/google'))));

// ── Sequence enrollments: the tick owns step advancement ──────────────────
await t('admin CAN stop an enrollment',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/enrollments/e1'), { status: 'stopped' })));

await t('admin CANNOT advance an enrollment step',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/enrollments/e1'), { currentStep: 5 })));

// ── Announcements: members read, only admins write ───────────────────────
// The dashboard spotlight is a broadcast, so every signed-in member must be
// able to read it — and no member may put words in the Academy's mouth.
await t('member CAN read an announcement',
  () => assertSucceeds(getDoc(doc(solo, 'announcements/a1'))));

await t('member CAN list announcements for the spotlight',
  () => assertSucceeds(getDocs(query(collection(emp, 'announcements'), where('active', '==', true)))));

await t('signed-out visitor CANNOT read an announcement',
  () => assertFails(getDoc(doc(anon, 'announcements/a1'))));

await t('member CANNOT create an announcement',
  () => assertFails(addDoc(collection(solo, 'announcements'), { title: 'Fake', active: true })));

await t('member CANNOT edit an announcement',
  () => assertFails(updateDoc(doc(emp, 'announcements/a1'), { title: 'Hijacked' })));

await t('staff CAN create an announcement',
  () => assertSucceeds(addDoc(collection(stf, 'announcements'), { title: 'From admin', active: true })));

await t('owner CAN edit an announcement',
  () => assertSucceeds(updateDoc(doc(owner, 'announcements/a1'), { title: 'Launch week (updated)' })));

// ── Beta cohort: owner-read, server-write only ────────────────────────────
// The record joins an applicant's identity, their note about themselves and
// their course progress. It is read through the listBetaTesters callable, so
// nothing below owner needs direct access, and no client writes it at all.
await t('owner CAN read a beta tester record',
  () => assertSucceeds(getDoc(doc(owner, 'betaTesters/tester@x.com'))));

await t('owner CAN list the beta cohort',
  () => assertSucceeds(getDocs(collection(owner, 'betaTesters'))));

await t('member CANNOT read a beta tester record',
  () => assertFails(getDoc(doc(solo, 'betaTesters/tester@x.com'))));

await t('company admin CANNOT read the beta cohort directly',
  () => assertFails(getDocs(collection(adm, 'betaTesters'))));

await t('signed-out visitor CANNOT read a beta tester record',
  () => assertFails(getDoc(doc(anon, 'betaTesters/tester@x.com'))));

await t('member CANNOT create a beta tester record',
  () => assertFails(setDoc(doc(solo, 'betaTesters/solo@x.com'), { email: 'solo@x.com', status: 'granted' })));

await t('member CANNOT promote themselves in the cohort',
  () => assertFails(updateDoc(doc(emp, 'betaTesters/tester@x.com'), { status: 'completed' })));

await t('even the owner CANNOT write a beta tester record from the client',
  () => assertFails(updateDoc(doc(owner, 'betaTesters/tester@x.com'), { status: 'completed' })));

// ── Course reviews: approved ones are public, everything else is private ──
// submitCourseReview holds every review as pending until the owner approves
// it, so the course page may only ever see approved ones. No client writes.
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'courseReviews/icant__solo'), { courseSlug: 'icant', uid: 'solo', rating: 5, status: 'approved' });
  await setDoc(doc(db, 'courseReviews/icant__emp'), { courseSlug: 'icant', uid: 'emp', rating: 2, status: 'pending' });
  await setDoc(doc(db, 'users/solo/courseCompletions/icant'), { courseSlug: 'icant' });
});

await t('signed-out visitor CAN read an approved review',
  () => assertSucceeds(getDoc(doc(anon, 'courseReviews/icant__solo'))));

await t('signed-out visitor CAN list approved reviews for a course',
  () => assertSucceeds(getDocs(query(collection(anon, 'courseReviews'),
    where('courseSlug', '==', 'icant'), where('status', '==', 'approved')))));

await t('signed-out visitor CANNOT read a pending review',
  () => assertFails(getDoc(doc(anon, 'courseReviews/icant__emp'))));

await t('another member CANNOT read a pending review',
  () => assertFails(getDoc(doc(solo, 'courseReviews/icant__emp'))));

await t('the author CAN read their own pending review',
  () => assertSucceeds(getDoc(doc(emp, 'courseReviews/icant__emp'))));

await t('owner CAN read a pending review',
  () => assertSucceeds(getDoc(doc(owner, 'courseReviews/icant__emp'))));

await t('member CANNOT write a review directly',
  () => assertFails(setDoc(doc(solo, 'courseReviews/icant__solo'), { courseSlug: 'icant', uid: 'solo', rating: 5, status: 'approved' })));

await t('member CANNOT approve their own review',
  () => assertFails(updateDoc(doc(emp, 'courseReviews/icant__emp'), { status: 'approved' })));

await t('member CAN read their own course completion',
  () => assertSucceeds(getDoc(doc(solo, 'users/solo/courseCompletions/icant'))));

await t('member CANNOT stamp a course completion themselves',
  () => assertFails(setDoc(doc(emp, 'users/emp/courseCompletions/icant'), { courseSlug: 'icant' })));

await t('nobody reads the review nudge queue from the client',
  () => assertFails(getDoc(doc(owner, 'reviewRequests/icant__solo'))));

// ── Digital library ──────────────────────────────────────────────────────
// storage.rules hands out a book's EPUB on users/{uid}.ownedBookIds alone, so
// that field must be as frozen against self-writes as enrolledCourseSlugs.

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'books/i-cant'), { title: 'I Can\'t', status: 'live', version: '1' });
  await setDoc(doc(db, 'users/reader'), { email: 'reader@x.com', role: 'user', ownedBookIds: ['i-cant'] });
});
const reader = env.authenticatedContext('reader').firestore();

await t('anyone CAN read book metadata (the library shelf and sales pages)',
  () => assertSucceeds(getDoc(doc(anon, 'books/i-cant'))));

await t('member CANNOT write book metadata',
  () => assertFails(setDoc(doc(solo, 'books/i-cant'), { title: 'x' }, { merge: true })));

await t('member CANNOT give themselves a book on update',
  () => assertFails(updateDoc(doc(solo, 'users/solo'), { ownedBookIds: ['i-cant'] })));

await t('member CANNOT create their user doc already owning a book',
  () => assertFails(setDoc(doc(env.authenticatedContext('fresh').firestore(), 'users/fresh'), {
    email: 'fresh@x.com', role: 'user', ownedBookIds: ['i-cant']
  })));

await t('member CAN create their user doc with an empty library',
  () => assertSucceeds(setDoc(doc(env.authenticatedContext('fresh2', { email: 'fresh2@x.com' }).firestore(), 'users/fresh2'), {
    email: 'fresh2@x.com', role: 'user', ownedBookIds: []
  })));

await t('member CAN still edit their profile while owning a book',
  () => assertSucceeds(updateDoc(doc(reader, 'users/reader'), { displayName: 'Reader' })));

await t('member CANNOT remove a book to swap in another',
  () => assertFails(updateDoc(doc(reader, 'users/reader'), { ownedBookIds: ['other-book'] })));

await t('member CAN save their reading position',
  () => assertSucceeds(setDoc(doc(reader, 'users/reader/bookProgress/i-cant'), {
    cfi: 'epubcfi(/6/4!/4/2/1:0)', fraction: 0.12, chapter: 'Chapter 1', bookmarks: [], updatedAt: serverTimestamp()
  })));

await t('member CAN save their place in an audiobook',
  () => assertSucceeds(setDoc(doc(reader, 'users/reader/bookProgress/i-cant-audio'), {
    cfi: '', fraction: 0.4, chapter: 'Chapter 3', bookmarks: [], track: 2, time: 312.5, updatedAt: serverTimestamp()
  })));

await t('member CANNOT save a non-integer audiobook chapter',
  () => assertFails(setDoc(doc(reader, 'users/reader/bookProgress/i-cant-audio'), {
    fraction: 0.4, track: 'two', time: 3
  })));

await t('member CANNOT read listening passes or feed links',
  () => assertFails(getDoc(doc(reader, 'audioPasses/reader_i-cant-audio'))));

await t('member CANNOT write a feed link',
  () => assertFails(setDoc(doc(reader, 'audioFeeds/reader_i-cant-audio'), { uid: 'reader', bookId: 'i-cant-audio', token: 'x' })));

await t('member CANNOT stash arbitrary fields in a reading position',
  () => assertFails(setDoc(doc(reader, 'users/reader/bookProgress/i-cant'), {
    cfi: 'x', fraction: 0.1, ownedBookIds: ['other']
  })));

await t('member CANNOT read someone else\'s reading position',
  () => assertFails(getDoc(doc(solo, 'users/reader/bookProgress/i-cant'))));

// ── Course commitments (Parkinson's Law questionnaire) ─────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'users/solo/courseCommitments/icant'), {
    goalDate: '2026-10-24', days: [1, 3, 5], reminderTime: '19:00', active: true
  });
});

await t('member CAN read their own course commitment',
  () => assertSucceeds(getDoc(doc(solo, 'users/solo/courseCommitments/icant'))));

await t('member CANNOT write a commitment directly (callable only)',
  () => assertFails(setDoc(doc(solo, 'users/solo/courseCommitments/icant'), {
    goalDate: '2026-10-24', days: [1], reminderTime: '19:00', active: true, lastRemindedDate: '2099-01-01'
  })));

await t('member CANNOT read someone else\'s course commitment',
  () => assertFails(getDoc(doc(emp, 'users/solo/courseCommitments/icant'))));

// ── My Plan: goals, journal and assessment history ──────────────────────
// Every write goes through managePlan (and recordAssessment for history),
// so the browser may read its own and write none of them.
await env.withSecurityRulesDisabled(async (ctx) => {
  const f = ctx.firestore();
  await setDoc(doc(f, 'users/solo/goals/g1'), { title: 'Get your team pointed at one shared goal', status: 'active', tasks: [] });
  await setDoc(doc(f, 'users/solo/journal/j1'), { text: 'private', date: '2026-10-21' });
  await setDoc(doc(f, 'users/solo/assessmentHistory/h1'), { slug: 'team-alignment', score: 48, dims: {} });
});

for (const path of ['goals/g1', 'journal/j1', 'assessmentHistory/h1']) {
  await t(`member CAN read their own ${path.split('/')[0]}`,
    () => assertSucceeds(getDoc(doc(solo, `users/solo/${path}`))));
  await t(`member CANNOT read someone else's ${path.split('/')[0]}`,
    () => assertFails(getDoc(doc(emp, `users/solo/${path}`))));
}

await t('member CANNOT write a goal directly (managePlan only)',
  () => assertFails(setDoc(doc(solo, 'users/solo/goals/g2'), { title: 'Skip the limit', status: 'active', tasks: [] })));

await t('member CANNOT mark their own goal shared with a coach directly',
  () => assertFails(updateDoc(doc(solo, 'users/solo/goals/g1'), { coachUid: 'emp' })));

await t('member CANNOT write a journal entry directly',
  () => assertFails(setDoc(doc(solo, 'users/solo/journal/j2'), { text: 'x' })));

await t('member CANNOT forge assessment history',
  () => assertFails(setDoc(doc(solo, 'users/solo/assessmentHistory/h2'), { slug: 'team-alignment', score: 99 })));

// ── CRM lead sources (crmSources on the company doc) and Source details ──
// The contact card's "+ Add a new source" and the CRM Settings card write
// straight to the company doc from the browser, so these pin who may.
await t('company admin CAN add a custom lead source',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1'), { crmSources: arrayUnion('Podcast') })));
await t('company admin CAN remove a custom lead source',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1'), { crmSources: arrayRemove('Podcast') })));
await t('company admin CANNOT slip an adminUids change in with a source',
  () => assertFails(updateDoc(doc(adm, 'companies/co1'), { crmSources: arrayUnion('X'), adminUids: ['adm', 'emp'] })));
await t('company member (not admin) CANNOT add a lead source',
  () => assertFails(updateDoc(doc(emp, 'companies/co1'), { crmSources: arrayUnion('Spam') })));
await t('admin of another company CANNOT add a lead source here',
  () => assertFails(updateDoc(doc(env.authenticatedContext('other').firestore(), 'companies/co1'), { crmSources: arrayUnion('Spam') })));
await t('company admin CAN set a custom source and source details on a contact',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/contacts/c1'), {
    source: 'Chamber mixer', sourceDetail: 'Referred by Mike Brandt'
  })));
await t('company member (not admin) CANNOT edit a contact source',
  () => assertFails(updateDoc(doc(emp, 'companies/co1/contacts/c1'), { sourceDetail: 'x' })));
// The Owner field falls back to users/{uid} when an admin has no members doc.
await t('admin CAN read their own user doc (owner-name fallback)',
  () => assertSucceeds(getDoc(doc(adm, 'users/adm'))));

// ── Free assessment results (written by submitAssessment) ──────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'users/solo/assessments/alignment-scorecard'), {
    slug: 'alignment-scorecard', score: 62, label: 'Grinding'
  });
});
await t('member CAN read their own assessment result',
  () => assertSucceeds(getDoc(doc(solo, 'users/solo/assessments/alignment-scorecard'))));
await t('member CAN list their own assessment results',
  () => assertSucceeds(getDocs(collection(solo, 'users/solo/assessments'))));
await t('another member CANNOT read someone else\'s assessment result',
  () => assertFails(getDoc(doc(emp, 'users/solo/assessments/alignment-scorecard'))));
await t('member CANNOT write their own assessment score (server-only)',
  () => assertFails(setDoc(doc(solo, 'users/solo/assessments/alignment-scorecard'), { score: 100 })));
await t('signed-out visitor CANNOT read assessment results',
  () => assertFails(getDoc(doc(anon, 'users/solo/assessments/alignment-scorecard'))));

// ── Reads: the essay series (written by seed-focus-tax.js) ─────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'reads/the-focus-tax'), { title: 'The Focus Tax', essays: [{ slug: 'e1', title: 'One' }] });
  await setDoc(doc(db, 'reads/the-focus-tax/essays/e1'), { title: 'One', html: '<p>Full text</p>' });
});
await t('signed-out visitor CAN read the series archive (titles only)',
  () => assertSucceeds(getDoc(doc(anon, 'reads/the-focus-tax'))));
await t('signed-out visitor CANNOT read an essay\'s full text',
  () => assertFails(getDoc(doc(anon, 'reads/the-focus-tax/essays/e1'))));
await t('any signed-in member CAN read an essay\'s full text',
  () => assertSucceeds(getDoc(doc(solo, 'reads/the-focus-tax/essays/e1'))));
await t('a member CANNOT write an essay',
  () => assertFails(setDoc(doc(solo, 'reads/the-focus-tax/essays/e1'), { html: '<p>x</p>' })));
await t('an admin CANNOT write the series from the browser (seed only)',
  () => assertFails(setDoc(doc(adm, 'reads/the-focus-tax'), { title: 'x' })));
// ── Alignment Audit scorecards (owner's builder only) ─────────────────────
await t('owner CAN create an audit scorecard',
  () => assertSucceeds(setDoc(doc(owner, 'auditScorecards/sc1'), { orgName: 'Acme', status: 'draft' })));
await t('owner CAN read and list audit scorecards',
  () => assertSucceeds(getDocs(collection(owner, 'auditScorecards'))));
await t('company admin CANNOT read an audit scorecard',
  () => assertFails(getDoc(doc(adm, 'auditScorecards/sc1'))));
await t('member CANNOT read an audit scorecard',
  () => assertFails(getDoc(doc(solo, 'auditScorecards/sc1'))));
await t('company admin CANNOT write an audit scorecard',
  () => assertFails(setDoc(doc(adm, 'auditScorecards/sc2'), { orgName: 'Sneaky' })));
await t('signed-out visitor CANNOT read an audit scorecard',
  () => assertFails(getDoc(doc(anon, 'auditScorecards/sc1'))));

// ── Speaking agreements (owner drafts; server-only once sent) ─────────────
await t('owner CAN create a draft agreement',
  () => assertSucceeds(setDoc(doc(owner, 'agreements/ag1'), { status: 'draft', client: { legalName: 'Acme' } })));
await t('owner CAN edit a draft agreement',
  () => assertSucceeds(updateDoc(doc(owner, 'agreements/ag1'), { 'client.legalName': 'Acme Corp' })));
await t('owner CANNOT mark an agreement sent or signed from the browser',
  () => assertFails(updateDoc(doc(owner, 'agreements/ag1'), { status: 'signed' })));
await t('owner CANNOT create an agreement that is already signed',
  () => assertFails(setDoc(doc(owner, 'agreements/ag2'), { status: 'signed' })));
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'agreements/agSigned'), { status: 'signed', token: 'secret' });
});
await t('owner CANNOT edit a signed agreement',
  () => assertFails(updateDoc(doc(owner, 'agreements/agSigned'), { 'snapshot.total': 1 })));
await t('owner CANNOT delete a signed agreement',
  () => assertFails(deleteDoc(doc(owner, 'agreements/agSigned'))));
await t('owner CAN delete a draft agreement',
  () => assertSucceeds(deleteDoc(doc(owner, 'agreements/ag1'))));
await t('company admin CANNOT read agreements',
  () => assertFails(getDoc(doc(adm, 'agreements/agSigned'))));
await t('signed-out visitor CANNOT read an agreement (or its token)',
  () => assertFails(getDoc(doc(anon, 'agreements/agSigned'))));

// ── The One Percent Membership ───────────────────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'users/memb'), { email: 'memb@x.com', role: 'user', membershipActive: true, membership: { status: 'active', plan: 'founding' } });
  await setDoc(doc(db, 'users/lapsed'), { email: 'lapsed@x.com', role: 'user', membershipActive: false });
  // The list deliberately includes a certification: the rules must still refuse it.
  await setDoc(doc(db, 'config/membership'), { includedSlugs: ['icant', '1p-clc'], foundingCount: 3 });
  await setDoc(doc(db, 'courses/icant/modules/m1'), { title: 'Lesson 1', html: '<p>paid</p>' });
  await setDoc(doc(db, 'courses/mindset-foundations/modules/m1'), { title: 'Lesson 1' });
  await setDoc(doc(db, 'courses/1p-clc/modules/m1'), { title: 'Certification lesson' });
});
const memb = env.authenticatedContext('memb').firestore();
const lapsed = env.authenticatedContext('lapsed').firestore();
await t('active member CAN read lessons of a course in the membership',
  () => assertSucceeds(getDoc(doc(memb, 'courses/icant/modules/m1'))));
await t('active member CANNOT read lessons of a course outside the membership',
  () => assertFails(getDoc(doc(memb, 'courses/mindset-foundations/modules/m1'))));
await t('active member CANNOT read certification lessons, even if listed',
  () => assertFails(getDoc(doc(memb, 'courses/1p-clc/modules/m1'))));
await t('lapsed member CANNOT read membership lessons',
  () => assertFails(getDoc(doc(lapsed, 'courses/icant/modules/m1'))));
await t('member CANNOT switch their own membership on',
  () => assertFails(updateDoc(doc(lapsed, 'users/lapsed'), { membershipActive: true })));
await t('member CANNOT rewrite their membership record',
  () => assertFails(updateDoc(doc(memb, 'users/memb'), { 'membership.plan': 'founding', 'membership.paidMonths': 99 })));
await t('a new account CANNOT start with a membership',
  () => assertFails(setDoc(doc(env.authenticatedContext('newbie').firestore(), 'users/newbie'), { email: 'n@x.com', role: 'user', membershipActive: true })));
await t('anyone CAN read the membership course list and founding count',
  () => assertSucceeds(getDoc(doc(anon, 'config/membership'))));
await t('admin CANNOT edit the membership list directly',
  () => assertFails(setDoc(doc(adm, 'config/membership'), { includedSlugs: ['1p-clc'] })));
await t('owner CANNOT edit the membership list directly (server only)',
  () => assertFails(setDoc(doc(owner, 'config/membership'), { includedSlugs: ['1p-clc'] })));

// ── Hand sales: orders, stock, invoice counter ─────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'orders/stripe1'), { productName: 'Paperback', amountTotal: 30, status: 'new', shipping: null });
  await setDoc(doc(db, 'orders/hand1'), { kind: 'manual', invoiceNumber: 'INV-1001', invoiceToken: 'tok', amountTotal: 20, status: 'new', payment: { status: 'unpaid' } });
  await setDoc(doc(db, 'stock/book-i-cant'), { onHand: 12, name: "I Can't" });
  await setDoc(doc(db, 'stock/book-i-cant/moves/m1'), { delta: 12, reason: 'adjust' });
  await setDoc(doc(db, 'counters/handSalesInvoice'), { next: 1002 });
});
await t('staff CAN move a Stripe order through fulfillment',
  () => assertSucceeds(updateDoc(doc(stf, 'orders/stripe1'), { status: 'shipped', updatedAt: serverTimestamp() })));
await t('staff CANNOT rewrite the amount on a Stripe order',
  () => assertFails(updateDoc(doc(stf, 'orders/stripe1'), { amountTotal: 0 })));
await t('staff CAN read a hand-sale order',
  () => assertSucceeds(getDoc(doc(stf, 'orders/hand1'))));
await t('staff CANNOT change a hand sale from the client (callable only)',
  () => assertFails(updateDoc(doc(stf, 'orders/hand1'), { status: 'shipped', updatedAt: serverTimestamp() })));
await t('staff CANNOT create an order from the client',
  () => assertFails(setDoc(doc(stf, 'orders/fake'), { kind: 'manual', amountTotal: 1, status: 'new' })));
await t('nobody signed out CAN read a hand-sale order (the invoice goes through getInvoice)',
  () => assertFails(getDoc(doc(anon, 'orders/hand1'))));
await t('a member CANNOT read a hand-sale order',
  () => assertFails(getDoc(doc(solo, 'orders/hand1'))));
await t('staff CAN read the shelf count and its history',
  () => Promise.all([
    assertSucceeds(getDoc(doc(stf, 'stock/book-i-cant'))),
    assertSucceeds(getDocs(collection(stf, 'stock/book-i-cant/moves')))
  ]));
await t('staff CANNOT set the shelf count from the client',
  () => assertFails(updateDoc(doc(stf, 'stock/book-i-cant'), { onHand: 99 })));
await t('owner CANNOT write a stock move from the client',
  () => assertFails(addDoc(collection(owner, 'stock/book-i-cant/moves'), { delta: 5 })));
await t('a member CANNOT read the shelf count',
  () => assertFails(getDoc(doc(solo, 'stock/book-i-cant'))));
await t('nobody CAN read or reset the invoice counter',
  () => Promise.all([
    assertFails(getDoc(doc(owner, 'counters/handSalesInvoice'))),
    assertFails(setDoc(doc(owner, 'counters/handSalesInvoice'), { next: 1 }))
  ]));
await t('staff CAN save hand-sale settings',
  () => assertSucceeds(setDoc(doc(stf, 'config/handSales'), { cashapp: '$One' }, { merge: true })));
await t('anyone signed out CANNOT read hand-sale settings',
  () => assertFails(getDoc(doc(anon, 'config/handSales'))));

// ── ARC readers (/arc) ─────────────────────────────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'config/arc'), { open: true, bookId: 'i-cant', limit: 50, claimed: 3 });
  await setDoc(doc(db, 'arcReaders/solo'), { uid: 'solo', email: 'solo@x.com', bookId: 'i-cant', reviewedAt: null });
});
await t('anyone CAN read whether ARC sign-ups are open',
  () => assertSucceeds(getDoc(doc(anon, 'config/arc'))));
await t('a member CANNOT open ARC sign-ups or raise the limit',
  () => assertFails(setDoc(doc(solo, 'config/arc'), { open: true, limit: 9999 }, { merge: true })));
await t('staff CAN close ARC sign-ups',
  () => assertSucceeds(setDoc(doc(stf, 'config/arc'), { open: false }, { merge: true })));
await t('staff CAN read the ARC reader list',
  () => assertSucceeds(getDocs(collection(stf, 'arcReaders'))));
await t('an ARC reader CAN read their own record (their name marks the copy)',
  () => assertSucceeds(getDoc(doc(solo, 'arcReaders/solo'))));
await t('an ARC reader CANNOT read another reader or the list',
  () => Promise.all([
    assertFails(getDoc(doc(solo, 'arcReaders/other'))),
    assertFails(getDocs(collection(solo, 'arcReaders')))
  ]));
await t('nobody CAN read or write ARC sign-up requests from the client',
  () => Promise.all([
    assertFails(getDoc(doc(anon, 'arcRequests/abc'))),
    assertFails(setDoc(doc(anon, 'arcRequests/abc'), { email: 'x@x.com' })),
    assertFails(getDoc(doc(owner, 'arcRequests/abc')))
  ]));
await t('staff CAN mark an ARC review as in',
  () => assertSucceeds(updateDoc(doc(stf, 'arcReaders/solo'), { reviewedAt: serverTimestamp() })));
await t('staff CANNOT change which book an ARC reader got',
  () => assertFails(updateDoc(doc(stf, 'arcReaders/solo'), { bookId: 'other' })));
await t('nobody CAN add an ARC reader from the client (claimArcCopy only)',
  () => Promise.all([
    assertFails(setDoc(doc(solo, 'arcReaders/emp'), { uid: 'emp', bookId: 'i-cant' })),
    assertFails(setDoc(doc(owner, 'arcReaders/emp'), { uid: 'emp', bookId: 'i-cant' }))
  ]));

// ── Campaigns: review decisions are the client's, the send is the server's ──
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'companies/co1/campaigns/cDraft'), { subject: 's', status: 'draft' });
  await setDoc(doc(db, 'companies/co1/campaigns/cSent'), { subject: 's', status: 'sent' });
  await setDoc(doc(db, 'companies/co1/campaigns/cSending'), { subject: 's', status: 'sending' });
  await setDoc(doc(db, 'companies/co1/campaigns/cLegacy'), { subject: 's', status: 'ready' });
});
await t('company admin CAN save a campaign draft',
  () => assertSucceeds(setDoc(doc(adm, 'companies/co1/campaigns/cNew'), { subject: 's', status: 'draft' })));
await t('company admin CAN approve, reject and reopen a draft',
  async () => {
    await assertSucceeds(updateDoc(doc(adm, 'companies/co1/campaigns/cDraft'), { status: 'approved', approvedBy: 'adm' }));
    await assertSucceeds(updateDoc(doc(adm, 'companies/co1/campaigns/cDraft'), { status: 'draft' }));
    await assertSucceeds(updateDoc(doc(adm, 'companies/co1/campaigns/cDraft'), { status: 'rejected' }));
    await assertSucceeds(updateDoc(doc(adm, 'companies/co1/campaigns/cDraft'), { status: 'draft' }));
  });
await t('company admin CAN set a send time on an old ready campaign',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/campaigns/cLegacy'), { sendAt: new Date() })));
await t('company admin CANNOT turn a sent campaign back into approved',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/campaigns/cSent'), { status: 'approved' })));
await t('company admin CANNOT edit a campaign that is sending',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/campaigns/cSending'), { subject: 'changed' })));
await t('company admin CANNOT mark a campaign sent or sending from the client',
  () => Promise.all([
    assertFails(updateDoc(doc(adm, 'companies/co1/campaigns/cDraft'), { status: 'sent' })),
    assertFails(setDoc(doc(adm, 'companies/co1/campaigns/cFake'), { subject: 's', status: 'sending' }))
  ]));
await t('a company member who is not an admin CANNOT approve a campaign',
  () => assertFails(updateDoc(doc(emp, 'companies/co1/campaigns/cDraft'), { status: 'approved' })));

// ── Identity and tenancy guards ─────────────────────────────────────
// The profile email is what parked course grants, CRM links and the owner's
// admin lookup match on, so it may only ever be the account's own address.
await t('a new account CANNOT claim someone else\'s email on its profile',
  () => assertFails(setDoc(doc(env.authenticatedContext('thief', { email: 'thief@x.com' }).firestore(), 'users/thief'), {
    email: 'tester@x.com', role: 'user'
  })));
await t('a new account CAN create a profile with no email field',
  () => assertSucceeds(setDoc(doc(env.authenticatedContext('noemail').firestore(), 'users/noemail'), {
    role: 'user', displayName: 'No Email'
  })));
await t('a member CANNOT change their profile email to another address',
  () => assertFails(updateDoc(doc(env.authenticatedContext('solo', { email: 'solo@x.com' }).firestore(), 'users/solo'), {
    email: 'tester@x.com'
  })));
await t('a member CAN still edit their profile with the email untouched',
  () => assertSucceeds(updateDoc(doc(solo, 'users/solo'), { displayName: 'Solo' })));

await t('a company admin CANNOT raise their own seat count',
  () => assertFails(updateDoc(doc(adm, 'companies/co1'), { seatCount: 9999 })));
await t('a company admin CANNOT change their own tier',
  () => assertFails(updateDoc(doc(adm, 'companies/co1'), { tier: 'enterprise' })));
await t('a company admin CAN still edit ordinary company settings',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1'), { name: 'Co One Renamed' })));

await t('an outsider CANNOT plant a roster row in a company they are not in',
  () => assertFails(setDoc(doc(solo, 'companies/co1/members/solo'), { uid: 'solo', displayName: 'Planted' })));
await t('a member of another company CANNOT plant a roster row',
  () => assertFails(setDoc(doc(emp2, 'companies/co1/members/emp2'), { uid: 'emp2', displayName: 'Planted' })));
await t('a company member CAN mirror their own progress digest',
  () => assertSucceeds(setDoc(doc(env.authenticatedContext('emp', { email: 'emp@x.com' }).firestore(), 'companies/co1/members/emp'), {
    uid: 'emp', email: 'emp@x.com', displayName: 'Emp', avatarUrl: null, bio: null, role: 'user',
    completedCount: 2, currentModule: 2, lastActiveAt: new Date()
  }, { merge: true })));
await t('a company member CANNOT label their roster row as an admin',
  () => assertFails(setDoc(doc(emp, 'companies/co1/members/emp'), { role: 'admin' }, { merge: true })));
await t('a company member CANNOT write fields outside the digest',
  () => assertFails(setDoc(doc(emp, 'companies/co1/members/emp'), { seatOverride: true }, { merge: true })));

await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'companies/co1/voicemailDrops/d1'), {
    name: 'Greeting', storagePath: 'companies/co1/voicemails/a.wav', playToken: 'tok'
  });
});
await t('a company admin CAN rename a voicemail drop',
  () => assertSucceeds(updateDoc(doc(adm, 'companies/co1/voicemailDrops/d1'), { name: 'New name' })));
await t('a company admin CANNOT repoint a voicemail drop at another file',
  () => assertFails(updateDoc(doc(adm, 'companies/co1/voicemailDrops/d1'), { storagePath: 'books/i-cant/book.epub' })));
await t('a company admin CANNOT create a voicemail drop outside their folder',
  () => assertFails(setDoc(doc(adm, 'companies/co1/voicemailDrops/d2'), { name: 'x', storagePath: 'companies/co2/voicemails/a.wav' })));

// ── Community: announcements and role badges ───────────────────────
const post = (over = {}) => ({
  authorUid: 'solo', authorName: 'Solo', companyId: null, text: 'hello', category: 'general',
  likeCount: 0, commentCount: 0, pinned: false, ...over
});
await t('a member CAN post in #general',
  () => assertSucceeds(setDoc(doc(solo, 'posts/pNew1'), post())));
await t('a member CANNOT post in #announcements',
  () => assertFails(setDoc(doc(solo, 'posts/pNew2'), post({ category: 'announcements' }))));
await t('a member CANNOT badge their own post as an owner',
  () => assertFails(setDoc(doc(solo, 'posts/pNew3'), post({ authorRole: 'owner' }))));
await t('the owner CAN post in #announcements with their badge',
  () => assertSucceeds(setDoc(doc(owner, 'posts/pNew4'), post({ authorUid: 'own', category: 'announcements', authorRole: 'owner' }))));

// ── Likes on a company's private posts ─────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'posts/pCo2/likes/emp2'), { at: new Date() });
  await setDoc(doc(ctx.firestore(), 'posts/pGlobal/likes/solo'), { at: new Date() });
});
await t('a member CAN read their own like',
  () => assertSucceeds(getDoc(doc(emp2, 'posts/pCo2/likes/emp2'))));
await t('a member of another company CANNOT read who liked a private post',
  () => assertFails(getDoc(doc(emp, 'posts/pCo2/likes/emp2'))));
await t('anyone signed in CAN read likes on a global post',
  () => assertSucceeds(getDoc(doc(emp, 'posts/pGlobal/likes/solo'))));

// ── Workbook answers: the member's own, and nobody else's ───────────
const wb = { answers: { m1_0: 'what I am avoiding' }, at: { m1_0: 1 }, updatedAt: new Date() };
await t('a member CAN save their workbook answers to their account',
  () => assertSucceeds(setDoc(doc(solo, 'users/solo/workbook/icant'), wb)));
await t('a member CAN read their own workbook answers back',
  () => assertSucceeds(getDoc(doc(solo, 'users/solo/workbook/icant'))));
await t('another member CANNOT read them',
  () => assertFails(getDoc(doc(emp, 'users/solo/workbook/icant'))));
await t('the owner CANNOT read them either ("only you can see them")',
  () => assertFails(getDoc(doc(owner, 'users/solo/workbook/icant'))));
await t('a company admin CANNOT read a member\'s workbook',
  () => assertFails(getDoc(doc(adm, 'users/emp/workbook/icant'))));
await t('a member CANNOT write into someone else\'s workbook',
  () => assertFails(setDoc(doc(emp, 'users/solo/workbook/icant'), wb)));
await t('a workbook doc CANNOT carry fields other than the answers',
  () => assertFails(setDoc(doc(solo, 'users/solo/workbook/icant'), { ...wb, role: 'admin' })));

// ── A client company's admin is not platform staff ────────────────────────
// users/{uid}.role == 'admin' is what every client company admin carries.
// It used to open the whole platform; it must open only their own company.
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'courses/gated'), { slug: 'gated', title: 'Gated', status: 'live' });
  await setDoc(doc(db, 'courses/gated/modules/1'), { title: 'Lesson 1', published: true });
  await setDoc(doc(db, 'coupons/SAVE10'), { code: 'SAVE10', percentOff: 10 });
  await setDoc(doc(db, 'examBank/1p-clc/questions/q1'), { prompt: 'Q', answer: 'A' });
  await setDoc(doc(db, 'certifications/cert1'), { uid: 'solo', courseSlug: '1p-clc' });
  await setDoc(doc(db, 'events/ev1'), { title: 'Webinar', startsAt: new Date() });
  await setDoc(doc(db, 'events/ev1/registrations/r1'), { email: 'guest@x.com' });
  await setDoc(doc(db, 'channels/secret'), { name: 'Secret', listed: false, visibility: 'private', memberUids: ['solo'] });
  // A company admin who also belongs to the company they run.
  await setDoc(doc(db, 'users/cadm'), { email: 'cadm@x.com', role: 'admin', companyId: 'co1' });
  await setDoc(doc(db, 'companies/co1'), { adminUids: ['adm', 'cadm'] }, { merge: true });
});
const cadm = env.authenticatedContext('cadm').firestore();
await t('company admin CANNOT read paid lesson content they did not buy',
  () => assertFails(getDoc(doc(adm, 'courses/gated/modules/1'))));
await t('company admin CANNOT edit a course or its lessons',
  () => Promise.all([
    assertFails(setDoc(doc(adm, 'courses/gated'), { title: 'Hijacked' }, { merge: true })),
    assertFails(setDoc(doc(adm, 'courses/gated/modules/1'), { title: 'Hijacked' }, { merge: true }))
  ]));
await t('company admin CANNOT read or write coupons',
  () => Promise.all([
    assertFails(getDocs(collection(adm, 'coupons'))),
    assertFails(setDoc(doc(adm, 'coupons/FREE100'), { code: 'FREE100', percentOff: 100 }))
  ]));
await t('company admin CANNOT read orders',
  () => assertFails(getDoc(doc(adm, 'orders/stripe1'))));
await t('company admin CANNOT read the exam bank or the certification register',
  () => Promise.all([
    assertFails(getDocs(collection(adm, 'examBank/1p-clc/questions'))),
    assertFails(getDocs(collection(adm, 'certifications')))
  ]));
await t('company admin CANNOT create a platform announcement or change site settings',
  () => Promise.all([
    assertFails(addDoc(collection(adm, 'announcements'), { title: 'From a client', active: true })),
    assertFails(setDoc(doc(adm, 'config/handSales'), { cashapp: '$Mine' }, { merge: true }))
  ]));
await t('company admin CANNOT edit public events or read who registered',
  () => Promise.all([
    assertFails(setDoc(doc(adm, 'events/ev1'), { title: 'Hijacked' }, { merge: true })),
    assertFails(getDocs(collection(adm, 'events/ev1/registrations')))
  ]));
await t('company admin CANNOT open a private channel they are not a member of',
  () => assertFails(getDoc(doc(adm, 'channels/secret'))));
await t('company admin still CAN work inside their own company',
  () => Promise.all([
    assertSucceeds(getDoc(doc(adm, 'companies/co1/contacts/c1'))),
    assertSucceeds(getDocs(query(collection(adm, 'companies'), where('adminUids', 'array-contains', 'adm'))))
  ]));
await t('company admin CAN post an announcement to their own company, not to everyone',
  () => Promise.all([
    assertSucceeds(setDoc(doc(cadm, 'posts/annCo1'), { authorUid: 'cadm', companyId: 'co1', text: 'Team news', category: 'announcements', authorRole: 'admin', likeCount: 0, commentCount: 0, pinned: false, createdAt: serverTimestamp() })),
    assertFails(setDoc(doc(cadm, 'posts/annGlobal'), { authorUid: 'cadm', companyId: null, text: 'Not mine', category: 'announcements', likeCount: 0, commentCount: 0, pinned: false, createdAt: serverTimestamp() }))
  ]));
await t('staff CAN read lessons, coupons and the exam bank',
  () => Promise.all([
    assertSucceeds(getDoc(doc(stf, 'courses/gated/modules/1'))),
    assertSucceeds(getDocs(collection(stf, 'coupons'))),
    assertSucceeds(getDocs(collection(stf, 'examBank/1p-clc/questions')))
  ]));
await t('a member CANNOT make themselves staff',
  () => Promise.all([
    assertFails(updateDoc(doc(solo, 'users/solo'), { role: 'staff' })),
    assertFails(updateDoc(doc(adm, 'users/adm'), { role: 'staff' }))
  ]));

// ── Agent CRMs: private to the agent, the platform owner included ─────────
const WS = 'companies/agent-ann';
const WS_COLS = ['contacts', 'pipelines', 'opportunities', 'tasks', 'smartLists', 'messageTemplates',
  'appointments', 'conversations', 'calls', 'sequences', 'enrollments', 'campaigns', 'voicemailDrops',
  'invites', 'members', 'aiPlans', 'integrations'];
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'users/ann'), { email: 'ann@x.com', role: 'user', companyId: null, crmWorkspaceId: 'agent-ann' });
  await setDoc(doc(db, 'users/bob'), { email: 'bob@x.com', role: 'user', companyId: null, crmWorkspaceId: 'agent-bob' });
  // Someone whose profile was pointed at the workspace must gain nothing.
  await setDoc(doc(db, 'users/spy'), { email: 'spy@x.com', role: 'user', companyId: 'agent-ann' });
  await setDoc(doc(db, WS), { kind: 'agent', status: 'active', agentUid: 'ann', adminUids: ['ann'], name: "Ann's CRM", seatCount: 1, seatsUsed: 0 });
  await setDoc(doc(db, 'companies/agent-bob'), { kind: 'agent', status: 'active', agentUid: 'bob', adminUids: ['bob'], name: "Bob's CRM" });
  // The owner's uid planted in adminUids: still refused.
  await setDoc(doc(db, 'companies/agent-odd'), { kind: 'agent', status: 'active', agentUid: 'x', adminUids: ['own'], name: 'Odd' });
  await setDoc(doc(db, 'companies/agent-odd/contacts/c1'), { name: 'Client' });
  for (const c of WS_COLS) await setDoc(doc(db, `${WS}/${c}/d1`), { name: 'Client', status: 'draft', authorUid: 'ann', mode: 'manual' });
  for (const c of ['notes', 'activities', 'emails']) await setDoc(doc(db, `${WS}/contacts/d1/${c}/n1`), { body: 'private', authorUid: 'ann', actorUid: 'ann' });
  await setDoc(doc(db, `${WS}/conversations/d1/messages/m1`), { body: 'private' });
});
const ann = env.authenticatedContext('ann', { email: 'ann@x.com' }).firestore();
const bob = env.authenticatedContext('bob', { email: 'bob@x.com' }).firestore();
const spy = env.authenticatedContext('spy', { email: 'spy@x.com' }).firestore();

for (const [who, db] of [['the platform owner', owner], ['staff', stf], ['another agent', bob], ['a company admin', adm], ['a member pointed at it', spy], ['a visitor', anon]]) {
  await t(`${who} CANNOT read or change anything inside an agent CRM`, () => Promise.all([
    ...WS_COLS.flatMap((c) => [
      assertFails(getDoc(doc(db, `${WS}/${c}/d1`))),
      assertFails(getDocs(collection(db, `${WS}/${c}`))),
      assertFails(setDoc(doc(db, `${WS}/${c}/planted`), { name: 'x', mode: 'manual', status: 'draft' })),
      assertFails(deleteDoc(doc(db, `${WS}/${c}/d1`)))
    ]),
    ...['notes', 'activities', 'emails'].map((c) => assertFails(getDocs(collection(db, `${WS}/contacts/d1/${c}`)))),
    assertFails(getDocs(collection(db, `${WS}/conversations/d1/messages`)))
  ]));
}
await t('the owner is refused even if their uid is in an agent CRM adminUids',
  () => assertFails(getDoc(doc(owner, 'companies/agent-odd/contacts/c1'))));
await t('the owner CANNOT add themselves, unlock, delete or create an agent CRM from a browser', () => Promise.all([
  assertFails(updateDoc(doc(owner, WS), { adminUids: ['ann', 'own'] })),
  assertFails(updateDoc(doc(owner, WS), { kind: 'team' })),
  assertFails(updateDoc(doc(owner, WS), { name: 'x' })),
  assertFails(setDoc(doc(owner, WS), { name: 'x', adminUids: ['own'] })),
  assertFails(deleteDoc(doc(owner, WS))),
  assertFails(setDoc(doc(owner, 'companies/agent-new'), { kind: 'agent', adminUids: ['own'], name: 'x' }))
]));
await t('the owner CAN still list companies and work in the ones that are not private', () => Promise.all([
  assertSucceeds(getDocs(collection(owner, 'companies'))),
  assertSucceeds(getDoc(doc(owner, 'companies/co1/contacts/c1'))),
  assertSucceeds(getDocs(collection(owner, 'companies/co1/contacts'))),
  assertSucceeds(setDoc(doc(owner, 'companies/co1/campaigns/cOwner'), { status: 'draft' })),
  assertSucceeds(updateDoc(doc(owner, 'companies/co1'), { seatCount: 11 })),
  assertSucceeds(setDoc(doc(owner, 'companies/co-new'), { name: 'New', adminUids: ['adm'], seatCount: 5, seatsUsed: 0 }))
]));
await t('nobody can turn an ordinary company into an agent CRM', () => Promise.all([
  assertFails(updateDoc(doc(owner, 'companies/co1'), { kind: 'agent' })),
  assertFails(updateDoc(doc(adm, 'companies/co1'), { kind: 'agent' }))
]));
await t('an agent CAN run contacts, notes, deals and tasks in their own CRM', () => Promise.all([
  assertSucceeds(getDoc(doc(ann, WS))),
  assertSucceeds(getDocs(query(collection(ann, 'companies'), where('adminUids', 'array-contains', 'ann')))),
  assertSucceeds(getDocs(collection(ann, `${WS}/contacts`))),
  assertSucceeds(setDoc(doc(ann, `${WS}/contacts/mine`), { name: 'Lead', phone: '555-010-0000' })),
  assertSucceeds(updateDoc(doc(ann, `${WS}/contacts/d1`), { stage: 'contacted' })),
  assertSucceeds(setDoc(doc(ann, `${WS}/contacts/d1/notes/n2`), { body: 'hi', authorUid: 'ann' })),
  assertSucceeds(setDoc(doc(ann, `${WS}/contacts/d1/activities/a2`), { type: 'x', actorUid: 'ann' })),
  assertSucceeds(setDoc(doc(ann, `${WS}/pipelines/p1`), { name: 'Sales' })),
  assertSucceeds(setDoc(doc(ann, `${WS}/opportunities/o1`), { title: 'Policy' })),
  assertSucceeds(setDoc(doc(ann, `${WS}/tasks/t1`), { title: 'Call back', status: 'open' })),
  assertSucceeds(updateDoc(doc(ann, WS), { crmSources: arrayUnion('Kitchen table') }))
]));
await t('an agent CAN log a call from their own phone, and only that kind', async () => {
  await assertSucceeds(setDoc(doc(ann, `${WS}/calls/k1`), { mode: 'manual', status: 'queued', twilioCallSid: null }));
  await assertSucceeds(updateDoc(doc(ann, `${WS}/calls/k1`), { status: 'completed', disposition: 'connected' }));
  await assertFails(setDoc(doc(ann, `${WS}/calls/k2`), { mode: 'softphone', status: 'queued' }));
  await assertFails(updateDoc(doc(ann, `${WS}/calls/k1`), { twilioCallSid: 'CA123' }));
  await assertFails(updateDoc(doc(ann, `${WS}/calls/k1`), { mode: 'bridge' }));
});
await t('an agent CANNOT create anything that sends on the platform accounts', () => Promise.all(
  ['campaigns', 'sequences', 'enrollments', 'conversations', 'appointments', 'invites', 'voicemailDrops']
    .map((c) => assertFails(setDoc(doc(ann, `${WS}/${c}/new1`), { name: 'x', status: 'approved' })))));
await t('an agent CANNOT unlock their CRM, share it, or set its sending identity', () => Promise.all([
  assertFails(updateDoc(doc(ann, WS), { kind: 'team' })),
  assertFails(updateDoc(doc(ann, WS), { adminUids: ['ann', 'bob'] })),
  assertFails(updateDoc(doc(ann, WS), { email: { fromEmail: 'boss@x.com' } })),
  assertFails(updateDoc(doc(ann, WS), { seatCount: 50 })),
  assertFails(deleteDoc(doc(ann, WS)))
]));
await t('nobody can read a Gmail token, an agent campaign or the approved emails from a browser', () => Promise.all(
  [ann, bob, owner, stf, anon].flatMap((db) => [
    ...['private/gmail', 'private/gmailUsage', 'agentCampaigns/x', 'agentCampaigns/x/queue/d1', 'suppressed/x'].flatMap((p) => [
      assertFails(getDoc(doc(db, `${WS}/${p}`))), assertFails(setDoc(doc(db, `${WS}/${p}`), { status: 'waiting' }))]),
    ...['agentEmailTemplates/x', 'oauthFinish/x', 'oauthStates/x'].flatMap((p) => [
      assertFails(getDoc(doc(db, p))), assertFails(setDoc(doc(db, p), { active: true }))]),
    assertFails(setDoc(doc(db, `${WS}/integrations/gmail`), { connected: true }))
  ])));
await t('a company admin CANNOT change the address email is sent from; the owner can', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'companies/co1'), { 'email.fromEmail': 'team@x.com', 'email.fromName': 'Team' }));
  await assertFails(updateDoc(doc(adm, 'companies/co1'), { 'email.fromEmail': 'boss@x.com' }));
  await assertFails(updateDoc(doc(adm, 'companies/co1'), { email: { fromEmail: 'boss@x.com' } }));
  await assertSucceeds(updateDoc(doc(adm, 'companies/co1'), { 'email.fromEmail': 'team@x.com', 'email.signature': 'Hi' }));
});
await t('an agent gains nothing outside their own CRM', () => Promise.all([
  assertFails(getDoc(doc(ann, 'companies/co1/contacts/c1'))),
  assertFails(getDocs(collection(ann, 'users'))),
  assertFails(getDocs(collection(ann, 'coupons')))
]));
await t('a member CANNOT point themselves at a CRM', () => Promise.all([
  assertFails(updateDoc(doc(solo, 'users/solo'), { crmWorkspaceId: 'agent-ann' })),
  assertFails(updateDoc(doc(ann, 'users/ann'), { crmWorkspaceId: 'agent-bob' })),
  assertSucceeds(updateDoc(doc(ann, 'users/ann'), { displayName: 'Ann' }))
]));

await env.cleanup();

let failed = 0;
for (const r of results) {
  if (r[0] === 'FAIL') failed++;
  console.log(`${r[0] === 'PASS' ? '✅' : '❌'} ${r[1]}${r[2] ? ' — ' + r[2] : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
