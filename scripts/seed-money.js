#!/usr/bin/env node
// Seeds Aligned Money (slug: aligned-money), the free financial education
// course that sits beside the Money Notes essay series:
//   - the course doc: title, a price of zero, and the flags that keep it off
//     the certificate and commitment flows
//   - one module per lesson from ./money-content
//
// Safe to re-run, and re-running is how edited lesson copy gets picked up.
// Nothing the owner has set in /manage-courses.html is undone:
//   - status and price are only written while blank, so a live course is
//     never knocked back to coming-soon or repriced
//   - a module that already exists keeps its `published` state
//
// The course is created as coming-soon. It opens to members when the owner
// sets it live in /manage-courses.html, after reading it through in preview.
//
// Run with Admin credentials, from the scripts/ directory after `npm install`:
//   node seed-money.js
// See scripts/README.md for the two ways to authenticate.

const fs = require('fs');
const path = require('path');
const SLUG = 'aligned-money';
const CONTENT_DIR = path.join(__dirname, 'money-content');

// Every lesson-NN.js in ./money-content, in order.
function loadLessons() {
  return fs.readdirSync(CONTENT_DIR)
    .filter((f) => /^lesson-\d+\.js$/.test(f))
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
    title: 'Aligned Money',
    contentSource: 'firestore',
    certificate: false,
    commitment: false,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };
  if (blank(live.status)) course.status = 'coming-soon';
  if (typeof live.price !== 'number') course.price = 0;

  const kept = ['status', 'price'].filter((k) => !(k in course));
  if (kept.length) console.log(`Course: keeping your existing ${kept.join(', ')}`);
  await courseRef.set(course, { merge: true });

  for (const l of lessons) {
    const { id, published, ...rest } = l;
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
    console.log(`Lesson ${id} seeded: ${rest.title} (${state ? 'published' : 'draft'}` +
      `${keepPublished ? ', kept' : ''})`);
  }

  console.log('\nSeeded. To open Aligned Money to members:');
  console.log('  1. Read it through: /courses.html?course=aligned-money&preview=1');
  console.log('  2. Set the course status to live in /manage-courses.html.');
  console.log('     It is free, so members join with one click.');
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { SLUG, loadLessons };
