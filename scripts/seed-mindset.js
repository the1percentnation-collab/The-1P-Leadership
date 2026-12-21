#!/usr/bin/env node
// Seeds Mindset Foundations (slug: mindset-foundations), the first of the
// four core self-paced courses:
//   - the course doc: title and price
//   - one module per file in ./mindset-content: Start Here (the baseline),
//     the five foundations, and the 1% Challenge with its 28-day tracker
//
// Safe to re-run, and re-running is how edited lesson copy gets picked up.
// Nothing the owner has set in /manage-courses.html is undone:
//   - status and price are only written while blank, so a live course is
//     never knocked back to coming-soon or repriced
//   - a module that already exists keeps its `published` state
//
// Every lesson is seeded as a DRAFT and the course as coming-soon. A course
// with no published lesson stays off the site, so seeding changes nothing a
// visitor or member can see. To open it: read it in preview, publish the
// lessons (Publish course modules workflow, or the Published switch in
// /manage-courses.html), then set the course live.
//
// Run with Admin credentials, from the scripts/ directory after `npm install`:
//   node seed-mindset.js
// See scripts/README.md for the two ways to authenticate.

const fs = require('fs');
const path = require('path');
const SLUG = 'mindset-foundations';
const PRICE = 197;
const CONTENT_DIR = path.join(__dirname, 'mindset-content');

// Every module-NN.js in ./mindset-content, in order.
function loadLessons() {
  return fs.readdirSync(CONTENT_DIR)
    .filter((f) => /^module-\d+\.js$/.test(f))
    .sort()
    .map((f) => require(path.join(CONTENT_DIR, f)));
}

async function main() {
  // Required here, not at the top, so the tests can load the lessons without
  // the Admin SDK installed.
  const { initAdmin, assertCredentials } = require('./lib/init');
  const { admin, db, projectId } = initAdmin();
  const lessons = loadLessons();
  console.log(`Project: ${projectId}`);
  await assertCredentials(db, projectId);

  const courseRef = db.collection('courses').doc(SLUG);
  const courseSnap = await courseRef.get();
  const live = (courseSnap.exists && courseSnap.data()) || {};
  const blank = (v) => v === undefined || v === null || v === '';

  const course = {
    title: 'Mindset Foundations',
    contentSource: 'firestore',
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };
  if (blank(live.status)) course.status = 'coming-soon';
  if (typeof live.price !== 'number') course.price = PRICE;

  const kept = ['status', 'price'].filter((k) => !(k in course));
  if (kept.length) console.log(`Course: keeping your existing ${kept.join(', ')}`);
  await courseRef.set(course, { merge: true });

  for (const l of lessons) {
    // `baseline` is the shared statement list, used to build the prompts.
    const { id, published, baseline, ...rest } = l;
    const ref = courseRef.collection('modules').doc(String(id));
    const existing = await ref.get();
    const keepPublished = existing.exists && typeof existing.data().published === 'boolean';

    await ref.set({
      id,
      ...rest,
      html: rest.html.trim(),
      tagLabel: rest.pillar,
      sortOrder: id,
      ...(keepPublished ? {} : { published: !!published }),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });

    const state = keepPublished ? existing.data().published : !!published;
    console.log(`Module ${id} seeded: ${rest.title} (${state ? 'published' : 'draft'}` +
      `${keepPublished ? ', kept' : ''})`);
  }

  console.log('\nSeeded as drafts. To open Mindset Foundations:');
  console.log('  1. Read it through: /courses.html?course=mindset-foundations&preview=1');
  console.log('  2. Publish modules 0-6: the Publish course modules workflow, or');
  console.log('     the Published switch on each lesson in /manage-courses.html.');
  console.log('  3. Set the course status to live in /manage-courses.html.');
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { SLUG, PRICE, loadLessons };
