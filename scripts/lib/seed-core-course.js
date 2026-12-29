// Seeds one of the core self-paced courses (Mindset Foundations, Performance
// & Discipline, and the two still to be written) from a folder of lesson
// files. Each course's own seed script (seed-mindset.js, ...) names its slug,
// title, price and folder and calls this.
//
// Safe to re-run, and re-running is how edited lesson copy gets picked up.
// Nothing the owner has set in /manage-courses.html is undone:
//   - status and price are only written while blank, so a live course is
//     never knocked back to coming-soon or repriced
//   - a module that already exists keeps its `published` state
//
// Every lesson file sets published: false, so a new course arrives as drafts
// and coming-soon. A course with no published lesson stays off the site, so
// seeding changes nothing a visitor or member can see. To open a course: read
// it in preview, publish the lessons (Publish course modules workflow, or the
// Published switch in /manage-courses.html), then set the course live.

const fs = require('fs');
const path = require('path');

// Every module-NN.js in the folder, in order.
function loadLessons(contentDir) {
  return fs.readdirSync(contentDir)
    .filter((f) => /^module-\d+\.js$/.test(f))
    .sort()
    .map((f) => require(path.join(contentDir, f)));
}

async function seedCourse({ slug, title, price, contentDir }) {
  // Required here, not at the top, so the tests can load the lessons without
  // the Admin SDK installed.
  const { initAdmin, assertCredentials } = require('./init');
  const { admin, db, projectId } = initAdmin();
  const lessons = loadLessons(contentDir);
  console.log(`Project: ${projectId}`);
  await assertCredentials(db, projectId);

  const courseRef = db.collection('courses').doc(slug);
  const courseSnap = await courseRef.get();
  const live = (courseSnap.exists && courseSnap.data()) || {};
  const blank = (v) => v === undefined || v === null || v === '';

  const course = {
    title,
    contentSource: 'firestore',
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };
  if (blank(live.status)) course.status = 'coming-soon';
  if (typeof live.price !== 'number') course.price = price;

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

  // Every listing hides a course whose publishedModuleCount is 0 and shows one
  // that has no count yet (isEmptyCourse in public/js/catalog-core.js). The
  // automation tick keeps the count, but only when it next runs, so a course
  // seeded for the first time would sit on the site as coming soon, with
  // nothing in it, until then. Counted here from the lessons as they now
  // stand, the way the course builder does on every save.
  const mods = await courseRef.collection('modules').get();
  const publishedModuleCount = mods.docs.filter((d) => (d.data() || {}).published !== false).length;
  await courseRef.set({ publishedModuleCount }, { merge: true });
  console.log(`Published lessons: ${publishedModuleCount} of ${mods.size}`);

  const last = lessons.length - 1;
  console.log(`\nSeeded. To open ${title}:`);
  console.log(`  1. Read it through: /courses.html?course=${slug}&preview=1`);
  console.log(`  2. Publish modules 0-${last}: the Publish course modules workflow, or`);
  console.log('     the Published switch on each lesson in /manage-courses.html.');
  console.log('  3. Set the course status to live in /manage-courses.html.');
}

// Runs a seed script's main and exits with the right code.
function run(main) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { loadLessons, seedCourse, run };
