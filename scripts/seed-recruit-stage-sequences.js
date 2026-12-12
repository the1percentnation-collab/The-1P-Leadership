#!/usr/bin/env node
// Seeds the eight sequences that follow a recruit through the recruiting
// pipeline (/recruiting.html). Each one starts when a recruit reaches a
// stage, says the one thing that stage needs said, and leaves you a task.
//
// Financial Team (functions/careers.js RECRUIT_TRACKS.financial)
//   stage-financial-interviewed     email now, decision task on day 3
//   stage-financial-pre-licensing   email now, task on day 7, email on day 14
//   stage-financial-exam-scheduled  email now, calendar task now
//   stage-financial-licensed        email now, pairing task now
//   stage-financial-field-training  email now, trainer check-in task on day 14
//
// Coaching Team (RECRUIT_TRACKS.coach)
//   stage-coach-interviewed         email now, decision task on day 3
//   stage-coach-certifying          email on day 7, progress task on day 30
//   stage-coach-certified           email now, conversation task now
//
// "Applied" has no sequence here: the four recruiting sequences in
// scripts/seed-lead-sequences.js already cover a new recruit. "Not moving
// forward" has none either, because closing a recruit ends their follow-up
// and starts nothing.
//
// What starts them. A recruit reaches a stage three ways, and all three land
// on the same server step (followRecruitStage in functions/index.js):
//   - you move their card on /recruiting.html or change it on their contact
//   - they buy a certification         -> Coaching Team: In certification
//   - you issue their certification    -> Coaching Team: Certified
// That step first ends whatever recruiting follow-up the recruit was in, so
// these never overlap each other or the intake sequences.
//
// Every sequence is created PAUSED, by the same rules as the lead sequences
// (seedInto in scripts/seed-lead-sequences.js): it sends nothing until the
// owner switches it on at /sequences.html, a re-run never touches that
// switch, and it never overwrites copy the owner edited.
//
// Each runs once per recruit. A card dragged back and forward again does not
// send "You are licensed" twice.
//
// Print the copy as a readable page (docs/crm-recruiting-copy.md):
//   node scripts/seed-recruit-stage-sequences.js --print
//
// Run against the emulator:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-1p \
//     node scripts/seed-recruit-stage-sequences.js
//
// Run against production (deliberate, and it will say so):
//   GOOGLE_APPLICATION_CREDENTIALS=... node scripts/seed-recruit-stage-sequences.js

const {
  RECRUIT_DISCLOSURE, CALL_URL, CLC_URL,
  storedSteps, schedule, seedInto, resolveCompany
} = require('./seed-lead-sequences.js');

const SITE = 'https://the1pnation.com';
// Where a coach in certification logs practice hours: the certification
// console lives inside the course player (public/js/hub-nextup.js).
const CLC_COURSE_URL = `${SITE}/courses.html?course=1p-clc`;
// License standing, continuing education and the client products to share.
const COACH_DASHBOARD_URL = `${SITE}/affiliate.html`;

const email = (delayHours, subject, body) => ({
  channel: 'email', delayHours, subject, body: body.trim(), templateId: null
});
// A task is one line: the CRM uses it as the task's title.
const task = (delayHours, body) => ({
  channel: 'task', delayHours, subject: null, body: body.trim(), templateId: null
});

// Shared by all eight. They end only when the recruit moves on (the server
// step above does that), not on a reply or a booking: a recruit who answers
// the pre-licensing note still needs the check-in two weeks later.
const stage = (track, stageId) => ({
  trigger: { type: 'recruit_stage', value: `${track}:${stageId}` },
  stopOthersOnEnroll: false,
  oncePerContact: true,
  stopOnReply: false, stopOnBooking: false, stopOnPurchase: false
});

const SEQUENCES = [
  // ── Financial Team ──────────────────────────────────────────────────────
  {
    id: 'stage-financial-interviewed',
    track: 'financial',
    name: 'Financial Team: After the Interview',
    purpose: 'You have talked with them. Puts the path in writing so they can decide, and reminds you to make the call on them.',
    ...stage('financial', 'interviewed'),
    steps: [
      email(0, 'Thank you for the conversation', `
{{firstName}},

Thank you for the time. I said I would put the path in writing, so here it is in order.

1. You join and clear a background check. Any onboarding fee is explained in writing before you commit.
2. You earn your life license: an online pre-licensing course, then your state's life insurance licensing exam. You study at your own pace, with the team helping you prepare.
3. You train in the field. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself.
4. Securities registrations come later, and only if you choose them.

Take the time you need to decide. When you have, reply to this note either way. If it is a yes, I will send the first step.

Anthony Brown Sr.
Aligned Wealth

${RECRUIT_DISCLOSURE}
`),
      task(72, 'Decide on {{firstName}}: interviewed for the financial team 3 days ago. Move the card to Pre-licensing or Not moving forward.')
    ]
  },
  {
    id: 'stage-financial-pre-licensing',
    track: 'financial',
    name: 'Financial Team: Pre-licensing',
    purpose: 'They have started the pre-licensing course. Sets the expectation, then checks in at one and two weeks so nobody stalls quietly.',
    ...stage('financial', 'pre_licensing'),
    steps: [
      email(0, 'Your pre-licensing course', `
{{firstName}},

You are in the pre-licensing course. This is the part you do on your own schedule, so the schedule is what decides how it goes.

Two things make the difference.

Put your study time on the calendar as fixed blocks, the same way you would a shift. Short and consistent works better than long and occasional.

Bring your questions to the team as they come up. Nobody expects you to work it out alone, and a question asked this week saves you a chapter next week.

When the course is finished, the next step is booking your state's life insurance licensing exam. Reply to this note with the date as soon as it is booked.

Anthony

${RECRUIT_DISCLOSURE}
`),
      task(168, 'Check on {{firstName}}: one week into pre-licensing. Ask where they are in the course and when they plan to sit the exam.'),
      email(168, 'Where are you in the course?', `
{{firstName}},

A check-in on your pre-licensing course.

Reply with one line: where you are in the course, and what is slowing you down, if anything. If the answer is "nothing, I am on track," that is a fine answer.

If the exam is already booked, send me the date.

Anthony

${RECRUIT_DISCLOSURE}
`)
    ]
  },
  {
    id: 'stage-financial-exam-scheduled',
    track: 'financial',
    name: 'Financial Team: Exam Scheduled',
    purpose: 'Their state exam is booked. Keeps them steady through exam week and puts the date on your calendar.',
    ...stage('financial', 'exam_scheduled'),
    steps: [
      email(0, 'Your exam is on the calendar', `
{{firstName}},

Your licensing exam is booked. That is a real step.

Between now and the day, keep the study blocks you already have. Anything you are still unsure of, bring to the team before the exam, not after. Read your state's instructions for the day itself, so what to bring and when to arrive are settled ahead of time.

Reply to this note the day you sit it, whichever way it goes. If it does not go your way the first time, we plan the retake together.

Anthony

${RECRUIT_DISCLOSURE}
`),
      task(0, 'Put {{firstName}}\'s licensing exam date on your calendar and send a short note the day before.')
    ]
  },
  {
    id: 'stage-financial-licensed',
    track: 'financial',
    name: 'Financial Team: Licensed',
    purpose: 'They hold the license. Says what comes next and tells you to pair them with a field trainer.',
    ...stage('financial', 'licensed'),
    steps: [
      email(0, 'You are licensed. Here is what comes next', `
{{firstName}},

You are licensed. You earned that, and it is yours.

Next is field training. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself. I will be in touch to set up the first ones.

Until then, one thing to do: write down the reason you started this. You will want it in front of you in the first month.

Anthony

${RECRUIT_DISCLOSURE}
`),
      task(0, '{{firstName}} is licensed. Pair them with a field trainer and schedule their first appointments.')
    ]
  },
  {
    id: 'stage-financial-field-training',
    track: 'financial',
    name: 'Financial Team: Field Training',
    purpose: 'They are in appointments with a trainer. Tells them how to get the most from it and has you check with the trainer at two weeks.',
    ...stage('financial', 'field_training'),
    steps: [
      email(0, 'Getting the most from field training', `
{{firstName}},

Field training has started. Your first client appointments run alongside a licensed field trainer, and the goal is simple: you lead them yourself when you are ready, not before.

Use every appointment twice. During it, watch how your trainer opens, what they ask, and how they end the meeting. After it, write down one thing you would keep and one thing you would change, and bring both to your trainer.

Ask for the appointment you are least comfortable with. That is the one that moves you forward.

Anthony

${RECRUIT_DISCLOSURE}
`),
      task(336, 'Two weeks into field training: ask {{firstName}}\'s trainer how the appointments are going and whether they are ready to lead.')
    ]
  },

  // ── Coaching Team ───────────────────────────────────────────────────────
  {
    id: 'stage-coach-interviewed',
    track: 'coach',
    name: 'Coaching Team: After the Interview',
    purpose: 'You have talked with them. Names the two ways forward and reminds you to make the call on them.',
    ...stage('coach', 'interviewed'),
    steps: [
      email(0, 'Thank you for the conversation', `
{{firstName}},

Thank you for the time.

Where it goes from here depends on where you are today.

If you already hold the 1P Certified Life Coach credential, the next step is mine. I will come back to you about where you fit on the delivery team.

If you are not certified yet, the certification is the way in. Everything about it is here:
${CLC_URL}

If anything we covered needs a second pass, reply to this note and ask.

Anthony Brown Sr.
The One Percent
`),
      task(72, 'Decide on {{firstName}}: interviewed for the coaching team 3 days ago. Move the card to In certification, Certified, or Not moving forward.')
    ]
  },
  {
    id: 'stage-coach-certifying',
    track: 'coach',
    name: 'Coaching Team: In Certification',
    purpose: 'They are enrolled in the certification (buying it puts them here on its own). One note a week in on what finishing takes, and a progress check for you at 30 days.',
    ...stage('coach', 'certifying'),
    steps: [
      email(168, 'What stands between you and the credential', `
{{firstName}},

A note on finishing your certification, now that you are under way.

Four things stand between enrollment and the credential:

1. All eight modules.
2. The written exam, passed at 80 percent.
3. One recorded coaching session, reviewed against the published rubric.
4. 25 approved practice coaching hours.

The hours are the part people underestimate. They are real sessions with real people, and each one is reviewed before it counts, so start logging them now and do not leave them for the end.

You log them inside the course:
${CLC_COURSE_URL}

If you are stuck on any of the four, reply and tell me which one.

Anthony Brown Sr.
The One Percent
`),
      task(552, 'Check {{firstName}}\'s certification progress at 30 days: hours logged, exam, recorded session.')
    ]
  },
  {
    id: 'stage-coach-certified',
    track: 'coach',
    name: 'Coaching Team: Certified',
    purpose: 'Their certification was issued (issuing it puts them here on its own). Points them at what is now live and opens the delivery-team conversation.',
    ...stage('coach', 'certified'),
    steps: [
      email(0, 'You are certified. Here is what is live', `
{{firstName}},

Your 1P Certified Life Coach certification is issued. You did the modules, the exam, the reviewed session, and the hours. That is yours.

Three things are live as of now.

Your A.L.I.G.N. Practitioner License. It runs for one year and is what gives you the right to deliver the framework commercially.

Your listing in the public 1P coach directory, for as long as the license is current.

Your dashboard, where you will find your license standing, your continuing education log, and the client products you can share:
${COACH_DASHBOARD_URL}

Keep logging your coaching hours and continuing education through the year. Both count toward renewal.

One more thing. Certified coaches deliver the workshops and monthly coaching inside our corporate programs. I would like to talk about where you fit:
${CALL_URL}

Anthony Brown Sr.
The One Percent
`),
      task(0, '{{firstName}} is certified. Book the delivery-team conversation and decide where they fit.')
    ]
  }
];

function whenLabel(hours) {
  if (hours === 0) return 'Right away';
  if (hours % 24 === 0) return `Day ${hours / 24}`;
  return `${hours} hours in`;
}

const STAGE_NAMES = {
  'financial:interviewed': 'Financial Team: Interviewed',
  'financial:pre_licensing': 'Financial Team: Pre-licensing',
  'financial:exam_scheduled': 'Financial Team: Exam scheduled',
  'financial:licensed': 'Financial Team: Licensed',
  'financial:field_training': 'Financial Team: Field training',
  'coach:interviewed': 'Coaching Team: Interviewed',
  'coach:certifying': 'Coaching Team: In certification',
  'coach:certified': 'Coaching Team: Certified'
};

/** The copy as a page a person can read and mark up. */
function renderCopy() {
  const out = [
    '# Recruiting stage sequences: the copy',
    '',
    'Generated from `scripts/seed-recruit-stage-sequences.js` by `node scripts/seed-recruit-stage-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.',
    '',
    'All eight are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How the pipeline works: `docs/crm-recruiting.md`.',
    '',
    'Each one starts when a recruit reaches a stage on `/recruiting.html`, runs once per recruit, and ends when the recruit moves to another stage.',
    '',
    '`{{firstName}}` is replaced with the contact\'s first name when a step runs.',
    ''
  ];
  [['financial', 'Financial Team'], ['coach', 'Coaching Team']].forEach(([key, title]) => {
    out.push(`## ${title}`, '');
    SEQUENCES.filter((s) => s.track === key).forEach((seq) => {
      const at = schedule(seq.steps);
      out.push(`### ${seq.name}`, '');
      out.push(seq.purpose, '');
      out.push(`- **Starts when:** a recruit reaches \`${STAGE_NAMES[seq.trigger.value]}\``, '');
      seq.steps.forEach((step, i) => {
        if (step.channel === 'task') {
          out.push(`**${i + 1}. ${whenLabel(at[i])} · Task for you**`, '', `> ${step.body}`, '');
        } else {
          out.push(`**${i + 1}. ${whenLabel(at[i])} · Email · Subject: ${step.subject}**`, '');
          out.push(step.body.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'), '');
        }
      });
    });
  });
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

async function main() {
  if (process.argv.includes('--print')) {
    process.stdout.write(renderCopy());
    return;
  }
  // Required here, not at the top, so the tests can read the copy without
  // the Admin SDK installed.
  const { initAdmin, assertCredentials } = require('./lib/init');
  const { admin, db, projectId } = initAdmin();
  console.log(`Project: ${projectId}`);
  await assertCredentials(db, projectId);

  const { companyId, ownerUid } = await resolveCompany(db);
  if (!ownerUid) console.warn('[seed] no owner account found; sequence tasks will have no assignee until one is set.');
  const report = await seedInto(db, {
    companyId, ownerUid,
    serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
    sequences: SEQUENCES,
    seededBy: 'seed-recruit-stage-sequences'
  });

  report.forEach((r) => {
    console.log(`  ${r.action.padEnd(16)} ${r.name} (${r.active ? 'ACTIVE' : 'paused'})`);
  });
  if (report.some((r) => !r.active)) {
    console.log('\nA paused sequence enrolls nobody and sends nothing. To turn one on:');
    console.log('  1. Read its copy at /sequences.html (or docs/crm-recruiting-copy.md).');
    console.log('  2. Tick Active and save.');
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error('[seed] failed:', e && e.message); process.exit(1); });
}

module.exports = { SEQUENCES, STAGE_NAMES, CLC_COURSE_URL, COACH_DASHBOARD_URL, storedSteps, renderCopy };
