#!/usr/bin/env node
// Seeds The One Percent Brief (slug: one-percent-brief), the $12/month
// membership that lives in the Courses section as one course:
//   - the course doc: title, $12/month pricing with a $99/year option, and
//     the flags that keep it off the certificate and commitment flows
//   - one module per brief from ./brief-content (brief 1 published, the rest
//     drafts). The automation tick releases the next draft every week and
//     announces it (functions/brief-release-core.js); the schedule is the
//     course doc's `release` field, written here with its defaults
//
// Safe to re-run, and re-running is how edited brief copy or a new brief file
// gets picked up. Nothing the owner has set in /manage-courses.html is undone:
//   - course fields (status, price, pricing) are only written while blank, so
//     a live course is never knocked back to coming-soon or repriced
//   - a module that already exists keeps its `published` state, so a brief
//     released last week is never hidden again by a re-run
//   - `release` is only written while absent, so a schedule the owner
//     changed (or turned off) stays as they set it
//
// Run with Admin credentials, from the scripts/ directory after `npm install`:
//   node seed-brief.js
// See scripts/README.md for the two ways to authenticate.

const fs = require('fs');
const path = require('path');
const { initAdmin, assertCredentials } = require('./lib/init');
const { admin, db, projectId } = initAdmin();

const SLUG = 'one-percent-brief';
const CONTENT_DIR = path.join(__dirname, 'brief-content');

// Every brief-NN.js in ./brief-content, in order. Adding the next brief is a
// new file (published: false) and a merge: the Seed workflow writes it as a
// draft, and the weekly release picks it up in turn.
const BRIEFS = fs.readdirSync(CONTENT_DIR)
  .filter((f) => /^brief-\d+\.js$/.test(f))
  .sort()
  .map((f) => require(path.join(CONTENT_DIR, f)));

// The fields that described a monthly cadence, with the original wording
// (`from`, as first launched) and the weekly wording (`to`, the same text
// as public/js/courses-registry.js).
const CADENCE_COPY = {
  subtitle: {
    from: 'One focused read a month on one real-life challenge, with tools you can use the day you finish.',
    to: 'One focused read a week on one real-life challenge, with tools you can use the day you finish.'
  },
  eyebrow: { from: 'Membership · New Brief Monthly', to: 'Membership · New Brief Weekly' },
  requirements: {
    from: [
      'No prerequisites. Every brief stands on its own.',
      'Thirty to forty-five minutes a month to read, plus the toolkit exercises.',
      'A willingness to put one idea into practice the same week you read it.'
    ],
    to: [
      'No prerequisites. Every brief stands on its own.',
      'Thirty to forty-five minutes a week to read, plus the toolkit exercises.',
      'A willingness to put one idea into practice the same week you read it.'
    ]
  },
  description: {
    from: [
      'You show up. You deliver. You take care of everyone. And still you say yes when you mean no, carry leadership that is not yours to carry, overthink, and run on empty. It is not a motivation problem. It is an alignment problem.',
      'The One Percent Brief is one focused read each month on one everyday challenge. No 300-page books and no fluff. Each brief teaches one named framework in depth and ends with a toolkit you can put to work the day you finish.',
      'Everyone leads something: a team, a family, a household, their own life. These briefs are for anyone ready to grow with intention, one percent at a time.'
    ],
    to: [
      'You show up. You deliver. You take care of everyone. And still you say yes when you mean no, carry leadership that is not yours to carry, overthink, and run on empty. It is not a motivation problem. It is an alignment problem.',
      'The One Percent Brief is one focused read each week on one everyday challenge. No 300-page books and no fluff. Each brief teaches one named framework in depth and ends with a toolkit you can put to work the day you finish.',
      'Everyone leads something: a team, a family, a household, their own life. These briefs are for anyone ready to grow with intention, one percent at a time.'
    ]
  },
  includes: {
    from: [
      'A new in-depth brief every month',
      'A toolkit with every brief: scripts, worksheets and checklists',
      'A saved workbook and key takeaways for each brief',
      'Access to every past brief while you are a member',
      'Monthly or annual billing, and end it yourself anytime',
      'Read on desktop and mobile'
    ],
    to: [
      'A new in-depth brief every week',
      'A toolkit with every brief: scripts, worksheets and checklists',
      'A workbook and key takeaways for each brief',
      'Access to every past brief while you are a member',
      'Monthly or annual billing, and end it yourself anytime',
      'Read on desktop and mobile'
    ]
  }
};

async function main() {
  console.log(`Project: ${projectId}`);
  await assertCredentials(db, projectId);

  const courseRef = db.collection('courses').doc(SLUG);
  const courseSnap = await courseRef.get();
  const live = (courseSnap.exists && courseSnap.data()) || {};
  const blank = (v) => v === undefined || v === null || v === '';

  // Identity and behavior flags are always ours to write. Anything the owner
  // can change in the admin UI is only filled in while it is still blank.
  const course = {
    title: 'The One Percent Brief',
    contentSource: 'firestore',
    certificate: false,
    commitment: false,
    // New briefs keep coming: being caught up is not finishing the course.
    completable: false,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };
  if (blank(live.status)) course.status = 'coming-soon';
  if (typeof live.price !== 'number') course.price = 12;
  if (!live.pricing) {
    course.pricing = { mode: 'subscription', interval: 'month', annualPrice: 99 };
  } else if (live.pricing.annualPrice === undefined) {
    // Seeded before the annual plan existed. An explicit null (turned off in
    // the course builder) is left alone.
    course.pricing = { annualPrice: 99 };
  }

  // The weekly release (functions/brief-release-core.js DEFAULT_RELEASE).
  // Set release.enabled to false on the course doc to pause it.
  if (!live.release || typeof live.release.enabled !== 'boolean') {
    course.release = { enabled: true, weekday: 1, hour: 9, timeZone: 'America/New_York' };
  }

  // The Brief went from monthly to weekly. Copy the owner never touched (blank,
  // or still the original monthly wording) is brought up to date; anything
  // they rewrote in the course builder is left alone.
  for (const [field, { from, to }] of Object.entries(CADENCE_COPY)) {
    const cur = live[field];
    if (blank(cur) || JSON.stringify(cur) === JSON.stringify(from)) course[field] = to;
    else if (JSON.stringify(cur) !== JSON.stringify(to)) console.log(`Course: keeping your own ${field} (check it still says weekly)`);
  }

  const kept = ['status', 'price', 'pricing'].filter((k) => !(k in course));
  if (kept.length) console.log(`Course: keeping your existing ${kept.join(', ')}`);
  await courseRef.set(course, { merge: true });

  for (const b of BRIEFS) {
    const { id, published, ...rest } = b;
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
    console.log(`Brief ${id} seeded: ${rest.title} (${state ? 'published' : 'draft'}` +
      `${keepPublished ? ', kept' : ''})`);
  }

  console.log('\nSeeded. To open The One Percent Brief to members:');
  console.log('  1. Preview it: /courses.html?course=one-percent-brief&preview=1');
  console.log('  2. Set the course status to live in /manage-courses.html.');
  console.log('     Members choose $12/month or $99/year at checkout, and can end');
  console.log('     their membership from the course page. Access runs to the');
  console.log('     end of the period they paid for.');
  console.log('  3. Briefs release on their own every Monday at 9 AM Eastern: the next');
  console.log('     draft is published and announced in the portal and by email.');
  console.log('     Set release.enabled to false on the course doc to pause.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
