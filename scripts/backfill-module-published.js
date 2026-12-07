#!/usr/bin/env node
// Gives every course lesson an explicit `published` flag.
//
// firestore.rules lets members read only lessons whose `published` is true,
// and the course player asks for exactly those. A lesson with no flag at all
// was treated as published by the old code, so before the stricter rule goes
// live every such lesson is stamped `published: true`. Lessons that already
// say true or false are never touched, so a draft stays a draft.
//
// Runs in the backend deploy, before the rules are deployed
// (.github/workflows/firebase-deploy-backend.yml). Safe to re-run: after the
// first run there is nothing left to stamp. `--dry-run` only reports.
//
// By hand, from scripts/ with Admin credentials: node backfill-module-published.js

const { initAdmin, assertCredentials } = require('./lib/init');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const { db, projectId } = initAdmin();
  console.log(`Project: ${projectId}${dryRun ? ' (dry run)' : ''}`);
  await assertCredentials(db, projectId);

  const snap = await db.collectionGroup('modules').get();
  const missing = snap.docs.filter((d) => {
    // Only lessons: courses/{slug}/modules/{id}.
    const parent = d.ref.parent.parent;
    return parent && parent.parent && parent.parent.id === 'courses'
      && typeof (d.data() || {}).published !== 'boolean';
  });
  console.log(`${snap.size} lesson(s) checked, ${missing.length} without a published flag.`);
  for (const d of missing) console.log(`  ${d.ref.path}`);
  if (dryRun || !missing.length) return;

  for (let i = 0; i < missing.length; i += 400) {
    const batch = db.batch();
    missing.slice(i, i + 400).forEach((d) => batch.update(d.ref, { published: true }));
    await batch.commit();
  }
  console.log(`Stamped ${missing.length} lesson(s) published: true.`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e.message || e); process.exit(1); });
