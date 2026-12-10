#!/usr/bin/env node
// Publishes course lessons: flips courses/{slug}/modules/{id}.published to
// true. The same switch as "Draft → Published" + "Save lesson" in
// /manage-courses.html, for when releasing from the browser is not practical.
//
// Run from the Actions tab: "Publish course modules" (publish-modules.yml).
// Locally, with Admin credentials (see seed-clc.js for the two ways):
//   node publish-modules.js --slug 1p-clc --modules 2-8 --dry-run
//   node publish-modules.js --slug 1p-clc --modules 2-8
//
// Guards:
//   - Only `published` and `updatedAt`/`updatedBy` are written. Lesson
//     content, order, price and course status are never touched.
//   - A lesson whose body is under MIN_HTML characters looks like an early
//     sketch, not a finished lesson, and is refused unless --force is given.
//   - A module id that does not exist is an error, not a silent skip.
//   - --dry-run reports what would change and writes nothing.

const { initAdmin, assertCredentials } = require('./lib/init');

const MIN_HTML = 5000;

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

/** "2-8" or "2,3,5" or "2-4,7" → [2,3,4,7] */
function parseIds(spec) {
  const out = new Set();
  String(spec || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((part) => {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      for (let n = Number(m[1]); n <= Number(m[2]); n += 1) out.add(String(n));
    } else if (/^\d+$/.test(part)) {
      out.add(part);
    } else {
      throw new Error(`Bad module id "${part}". Use numbers like 2-8 or 2,3,5.`);
    }
  });
  return [...out];
}

function textLength(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
}

async function main() {
  const slug = String(arg('slug', '') || '').trim();
  const ids = parseIds(arg('modules', ''));
  const dryRun = flag('dry-run');
  const force = flag('force');
  if (!slug || !ids.length) {
    console.error('Usage: node publish-modules.js --slug <course> --modules <2-8> [--dry-run] [--force]');
    process.exit(2);
  }

  const { admin, db, projectId } = initAdmin();
  await assertCredentials(db, projectId);
  console.log(`Project ${projectId} · course ${slug} · modules ${ids.join(', ')}${dryRun ? ' · DRY RUN' : ''}`);

  const course = await db.collection('courses').doc(slug).get();
  if (!course.exists) throw new Error(`courses/${slug} does not exist.`);
  console.log(`Course: ${course.data().title || slug} (status ${course.data().status || 'live'})`);

  const refs = ids.map((id) => db.collection('courses').doc(slug).collection('modules').doc(id));
  const snaps = await db.getAll(...refs);

  const missing = [];
  const thin = [];
  const toPublish = [];
  snaps.forEach((s, i) => {
    if (!s.exists) { missing.push(ids[i]); return; }
    const d = s.data() || {};
    const chars = textLength(d.html);
    const state = d.published === false ? 'draft' : 'published';
    console.log(`  Module ${ids[i]} · ${d.title || '(untitled)'} · ${state} · ${chars.toLocaleString()} chars of lesson text`);
    if (chars < MIN_HTML) thin.push(`${ids[i]} (${chars} chars)`);
    if (d.published === false) toPublish.push(refs[i]);
  });

  if (missing.length) throw new Error(`These modules do not exist in courses/${slug}/modules: ${missing.join(', ')}. Nothing was changed.`);
  if (thin.length && !force) {
    throw new Error(`These lessons look like early sketches (under ${MIN_HTML} characters): ${thin.join(', ')}. `
      + 'Nothing was changed. Re-run with force if you really want them live.');
  }
  if (!toPublish.length) { console.log('Every listed module is already published. Nothing to do.'); return; }
  if (dryRun) { console.log(`Dry run: would publish ${toPublish.length} module(s). Nothing was changed.`); return; }

  const batch = db.batch();
  toPublish.forEach((ref) => batch.set(ref, {
    published: true,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: 'publish-modules workflow'
  }, { merge: true }));
  await batch.commit();
  console.log(`Published ${toPublish.length} module(s): ${toPublish.map((r) => r.id).join(', ')}.`);
}

main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
