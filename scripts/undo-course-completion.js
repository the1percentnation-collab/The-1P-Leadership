#!/usr/bin/env node
// Removes a course completion that was recorded by mistake.
//
// recordCourseCompletion used to count published lessons only, so a member
// who finished the one published lesson of an eight-lesson course was stamped
// "completed". That record makes the portal treat them as finished: it opens
// the review form, queues a "you finished" nudge email, and stops the real
// completion from being recorded when they do finish. This puts them back.
//
// Run from the Actions tab: "Undo course completion".
//   node undo-course-completion.js --uid <uid> --slug 1p-clc --dry-run
//   node undo-course-completion.js --uid <uid> --slug 1p-clc
//
// What it changes, for that one member and course only:
//   - deletes users/{uid}/courseCompletions/{slug}
//   - deletes reviewRequests/{slug}__{uid} (cancels the pending nudge email)
//   - if the member is a beta tester marked `completed` and has no other
//     course completion, moves them back to `active`
// Progress, notes, exam attempts and any review they wrote are left alone.
//
// Guards:
//   - Refuses when the member really has finished every lesson (drafts
//     included), unless --force.
//   - --dry-run reports what would change and writes nothing.

const { initAdmin, assertCredentials } = require('./lib/init');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : '';
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const uid = arg('uid').trim();
  const slug = arg('slug').trim();
  const dryRun = flag('dry-run');
  const force = flag('force');
  if (!uid || !slug || uid.includes('/') || slug.includes('/')) {
    console.error('Usage: node undo-course-completion.js --uid <uid> --slug <course> [--dry-run] [--force]');
    process.exit(2);
  }

  const { admin, db, projectId } = initAdmin();
  await assertCredentials(db, projectId);
  console.log(`Project ${projectId} · member ${uid} · course ${slug}${dryRun ? ' · DRY RUN' : ''}`);

  const userRef = db.collection('users').doc(uid);
  const doneRef = userRef.collection('courseCompletions').doc(slug);
  const requestRef = db.collection('reviewRequests').doc(`${slug}__${uid}`);
  const [userSnap, doneSnap, requestSnap, modulesSnap, progressSnap, allDoneSnap] = await Promise.all([
    userRef.get(), doneRef.get(), requestRef.get(),
    db.collection('courses').doc(slug).collection('modules').get(),
    userRef.collection('progress').get(),
    userRef.collection('courseCompletions').get()
  ]);
  if (!userSnap.exists) throw new Error(`users/${uid} does not exist.`);
  if (!doneSnap.exists) { console.log('No completion record for this course. Nothing to do.'); return; }

  const total = modulesSnap.size;
  const moduleIds = new Set(modulesSnap.docs.map((d) => d.id));
  const prefix = `${slug}__m`;
  const done = progressSnap.docs
    .filter((d) => d.data().completed === true
      && d.id.startsWith(prefix) && moduleIds.has(d.id.slice(prefix.length))).length;
  console.log(`Lessons finished: ${done} of ${total} (drafts included).`);
  if (total > 0 && done >= total && !force) {
    throw new Error('This member has finished every lesson, so the completion looks real. '
      + 'Nothing was changed. Re-run with force to remove it anyway.');
  }

  const login = String(userSnap.data().email || '').trim().toLowerCase();
  const betaRef = login ? db.collection('betaTesters').doc(login) : null;
  const betaSnap = betaRef ? await betaRef.get() : null;
  const isTester = !!(betaSnap && betaSnap.exists);
  const otherCompletions = allDoneSnap.docs.filter((d) => d.id !== slug).length;
  const resetBeta = isTester && betaSnap.data().status === 'completed' && otherCompletions === 0;

  console.log('  completion record: remove');
  console.log(`  review request: ${requestSnap.exists ? 'remove (cancels the nudge email)' : 'none'}`);
  console.log(`  beta tester status: ${resetBeta ? 'completed -> active'
    : (isTester ? `unchanged (${betaSnap.data().status})` : 'not a beta tester')}`);
  if (dryRun) { console.log('Dry run: nothing was changed.'); return; }

  const FV = admin.firestore.FieldValue;
  const batch = db.batch();
  batch.delete(doneRef);
  if (requestSnap.exists) batch.delete(requestRef);
  if (resetBeta) {
    batch.set(betaRef, { status: 'active', completedAt: FV.delete(), updatedAt: FV.serverTimestamp() }, { merge: true });
  }
  await batch.commit();
  console.log('Done. The completion was removed.');
}

main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
