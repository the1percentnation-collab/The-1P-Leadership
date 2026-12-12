#!/usr/bin/env node
// Seeds the eight follow-up sequences that turn a new lead or a new recruit
// into a booked conversation. They are ordinary CRM sequences, visible and
// editable at /sequences.html.
//
// Client side
//   lead-audit-request   tag "Alignment Audit"                 email, task, 2 emails
//   lead-audit-booked    books an appointment, tagged
//                        "Alignment Audit"                     prep email, prep task
//   lead-priority        tag "Priority Lead"                   task, 3 emails
//   lead-team-focus-tax  tag "Focus Tax: Team"                 task, 3 emails
//
// Licensed side
//   recruit-coach        tag "Recruit: 1P Coach"               email, task, 2 emails
//   recruit-financial    tag "Aligned Wealth: Recruit"         email, task, 2 emails
//   recruit-not-sure     tag "Recruit: Not Sure"               email, task, 1 email
//   recruit-indeed       tag "Indeed applicant"                email, task, 2 emails
//
// The tags are written by the site itself (functions/index.js LEAD_FORMS,
// submitLeadForm and recordAssessment, functions/careers.js, functions/indeed-intake.js), so the
// sequences need no enrollment code of their own. tests/lead-sequences.test.cjs
// fails if a tag here stops matching the one the site writes.
//
// Every sequence is created PAUSED: it enrolls nobody and sends nothing until
// the owner has read the copy and switched it on at /sequences.html. Re-runs
// never touch that switch.
//
// Re-runs also never overwrite the owner's edits. Each sequence stores a
// fingerprint of the copy this script wrote. If the live copy no longer
// matches it, the owner changed something in the editor, and the script
// leaves that sequence's steps alone and says so.
//
// How they hand off (functions/index.js autoEnroll):
//   - Asking for an Audit supersedes the Priority Lead and Team Focus Tax
//     emails (stopOthersOnEnroll on lead-audit-request), and a leader who
//     has already asked for one is never sent them (skipIfTagged).
//   - Booking any appointment ends every sequence here except the prep
//     sequence, which a booking starts (step 2 of the CRM work).
//   - A reply ends them too, so nobody is chased after they answer.
//   - A role tag added by hand to an Indeed applicant or a "not sure" recruit
//     moves them onto that role's track.
//
// Print the copy as a readable page (docs/crm-lead-sequence-copy.md):
//   node scripts/seed-lead-sequences.js --print
//
// Run against the emulator:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-1p \
//     node scripts/seed-lead-sequences.js
//
// Run against production (deliberate, and it will say so):
//   GOOGLE_APPLICATION_CREDENTIALS=... node scripts/seed-lead-sequences.js

const crypto = require('crypto');

const SITE = 'https://the1pnation.com';
// The audit's own calendar, the same one the form's thank-you screen shows.
const AUDIT_BOOK_URL = `${SITE}/book-a-call?for=audit`;
// The request form. A Priority Lead goes through it so the session is
// prepared for and the lead lands in the audit pipeline.
const AUDIT_FORM_URL = `${SITE}/corporate#audit`;
const CALL_URL = `${SITE}/book-a-call`;
const CLC_URL = `${SITE}/clc`;
const JOIN_URL = `${SITE}/join`;

// The tags the site writes. Kept here as plain strings so the copy can be
// read without the functions code; the test compares them to the source.
const TAGS = {
  audit: 'Alignment Audit',
  priority: 'Priority Lead',
  // A leader who ran the Focus Tax calculator in team mode and asked for the
  // report (submitLeadForm, formType 'focus-tax' with mode 'team').
  teamFocusTax: 'Focus Tax: Team',
  coach: 'Recruit: 1P Coach',
  financial: 'Aligned Wealth: Recruit',
  notSure: 'Recruit: Not Sure',
  indeed: 'Indeed applicant'
};

// Goes on every email that mentions the financial team. The same disclosure
// the /join page carries, shortened for a letter.
const RECRUIT_DISCLOSURE = 'Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.';

const email = (delayHours, subject, body) => ({
  channel: 'email', delayHours, subject, body: body.trim(), templateId: null
});
// A task is one line: the CRM uses it as the task's title.
const task = (delayHours, body) => ({
  channel: 'task', delayHours, subject: null, body: body.trim(), templateId: null
});

const SEQUENCES = [
  // ── Client side ─────────────────────────────────────────────────────────
  {
    id: 'lead-audit-request',
    side: 'client',
    name: 'Alignment Audit: Request to Booked',
    purpose: 'Someone asked for an Alignment Audit on /corporate and has not picked a time. Gets them onto the calendar.',
    trigger: { type: 'tag_added', value: TAGS.audit },
    // The Audit request is the furthest step a lead can take on their own,
    // so it replaces whatever else they were receiving.
    stopOthersOnEnroll: true,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Your Alignment Audit: pick your time', `
{{firstName}},

Your Alignment Audit request is in. Thank you for sending it.

Here is what happens next. You pick a 45-minute time on Zoom, with your whole team or one-on-one. I choose one module for your field and the problem you named, and we work through it together. Within 48 hours of the session you receive a one-page Alignment Scorecard that names, in writing, where your team is misaligned.

Pick your time here:
${AUDIT_BOOK_URL}

Use the same email you sent the request from, so your request and your session stay together.

If you chose a time right after you sent the form, you are set. The Zoom link is already in your inbox and you can ignore this note.

Anthony Brown Sr.
The One Percent
`),
      task(24, 'Call {{firstName}}: asked for an Alignment Audit yesterday and has not booked a time.'),
      email(48, 'What the 45 minutes covers', `
{{firstName}},

A short note on what the Alignment Audit is, so you know what you are saying yes to.

It is structured and timed. It is not a sales call, and it is not an open-ended discovery chat.

Twenty minutes of teaching: one module, chosen for your field and the problem you named.
Fifteen minutes of live diagnostic, with the people on the call. Not a survey sent around afterward.
Ten minutes on what surfaced, presented back while everyone is still there.

Within 48 hours of the session you have the one-page Alignment Scorecard. Whether we ever work together is a separate conversation, and the scorecard is yours either way.

Times are here:
${AUDIT_BOOK_URL}

If you have already booked, you are set.

Anthony
`),
      email(96, 'Should I keep your Audit request open?', `
{{firstName}},

This is my last note about your Alignment Audit request.

If the timing has changed, no reply is needed. The request stays on file and you can pick it back up whenever it suits your team.

If you still want it, choose a time and I will prepare for your session:
${AUDIT_BOOK_URL}

If something is in the way, such as the right people, the right week, or a question about the format, reply and tell me. I will work around it.

Anthony
`)
    ]
  },
  {
    id: 'lead-audit-booked',
    side: 'client',
    name: 'Alignment Audit: Booked',
    purpose: 'An Audit lead has a time on the calendar. Prepares them for the session and puts the scorecard on your task list.',
    // "Books an appointment", limited to contacts carrying the Audit tag, so
    // a recruit's intro call never receives this.
    trigger: { type: 'appointment_booked', value: TAGS.audit },
    stopOthersOnEnroll: false,
    // A second meeting later on is not a second Audit.
    oncePerContact: true,
    // It starts on a booking and is not a chase, so nothing ends it early.
    stopOnReply: false, stopOnBooking: false, stopOnPurchase: false,
    steps: [
      email(0, 'Before your Alignment Audit', `
{{firstName}},

Your Alignment Audit is on the calendar. The Zoom link is in the confirmation you received when you booked.

Three questions to think about before we meet. There is nothing to write up.

1. If I asked five people on your team to name the top priority this quarter, how many different answers would I hear?
2. Where does the team lose the most time in a normal week?
3. What have you already tried, and what happened?

If others are joining, forward them the Zoom invitation. The live diagnostic works best with the people who do the work on the call.

Within 48 hours of the session you will have your one-page Alignment Scorecard.

Anthony Brown Sr.
The One Percent
`),
      task(0, 'Audit booked with {{firstName}}: choose the module, send the scorecard within 48 hours of the session, set the next step before the call ends.')
    ]
  },
  {
    id: 'lead-priority',
    side: 'client',
    name: 'Priority Lead: Assessment to Audit',
    purpose: 'A leader with a team finished an assessment. Invites them to the Alignment Audit and gives them something to run with their team.',
    trigger: { type: 'tag_added', value: TAGS.priority },
    stopOthersOnEnroll: false,
    oncePerContact: false,
    // Someone who has already asked for an Audit is not invited to one.
    skipIfTagged: [TAGS.audit],
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      task(0, 'Priority lead: {{firstName}} leads a team and just finished an assessment. Read the answers on the card and reach out today.'),
      // A day later, so it never lands on top of the results they just read.
      email(24, 'What your score cannot show you', `
{{firstName}},

You took one of our assessments yesterday and told us you lead a team.

Here is the limit of any self-assessment. It shows your view from the top. It cannot show how your team would answer the same questions. The distance between those two views is usually where the real work is.

That is what the Alignment Audit is for. It is a free 45-minute session on Zoom, with your whole team or with you one-on-one. Within 48 hours of the session you receive a one-page written scorecard you can act on, whether or not we ever work together.

If that would help, you can ask for one here:
${AUDIT_FORM_URL}

If not, keep working from your results. They are yours either way.

Anthony Brown Sr.
The One Percent
`),
      email(72, 'One question to ask your team this week', `
{{firstName}},

Something to run this week, with or without me.

At your next team meeting, ask everyone to write down the team's top priority for this quarter. One sentence, no talking, thirty seconds. Then read the answers out loud.

If the sentences match, you have alignment and you can build on it. If you hear four versions, you have found the reason good people are working hard in different directions. Nothing is wrong with the people. The target is not shared yet.

Either result is useful, and it costs you two minutes.

If you want a structured read on what you find, the Alignment Audit is here:
${AUDIT_FORM_URL}

Anthony
`),
      email(120, 'Last note about the Audit', `
{{firstName}},

This is my last note about the Alignment Audit.

If the timing is wrong, no reply is needed. Your assessment results are yours to keep and to work from.

If the timing is right, the session is 45 minutes, it costs nothing, and you leave with a written scorecard:
${AUDIT_FORM_URL}

And if you tried the one-sentence exercise with your team, reply and tell me what came back. I would like to hear it.

Anthony
`)
    ]
  },
  {
    id: 'lead-team-focus-tax',
    side: 'client',
    name: 'Team Focus Tax: Report to Audit',
    purpose: 'A leader priced what lost focus costs their team and asked for the report. Gives them a way to check the number with the team, and invites them to the Alignment Audit.',
    trigger: { type: 'tag_added', value: TAGS.teamFocusTax },
    stopOthersOnEnroll: false,
    // Running the calculator again does not restart the emails.
    oncePerContact: true,
    // Someone who has already asked for an Audit is not invited to one.
    skipIfTagged: [TAGS.audit],
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      task(0, 'Team Focus Tax report: {{firstName}} priced what lost focus costs their team. Read the inputs on the card and reach out today.'),
      // A day later, so it never lands on top of the report itself.
      email(24, 'The number behind your team\'s Focus Tax', `
{{firstName}},

Yesterday you ran the Focus Tax for your team and asked for the report.

One thing about that number. It is an estimate, built from your own inputs: how often you believe your people are interrupted, how many hours they sit in meetings, how they plan their week. It is the view from your seat.

Your team may answer those questions differently. The distance between your answers and theirs is usually where the real cost sits.

That is what the Alignment Audit is for. It is a free 45-minute session on Zoom, with your whole team or with you one-on-one. Within 48 hours of the session you receive a one-page written scorecard you can act on, whether or not we ever work together.

If that would help, you can ask for one here:
${AUDIT_FORM_URL}

If not, the report is yours to work from either way.

Anthony Brown Sr.
The One Percent
`),
      email(72, 'Check your number against one real day', `
{{firstName}},

Something to run this week, with or without me.

Pick one ordinary day. Ask each person on your team to keep a tally: one mark every time they are pulled off what they were doing. No names and no explanations. Only the count.

At the end of the day, compare the team's average to the number you entered in the calculator.

If the two are close, your estimate holds, and the first fix in your report is the right place to start. If the team's count is higher, the cost is larger than the report shows, and you now have their number in place of your estimate.

Either result is useful, and it costs each person a minute.

If you want a structured read on what you find, the Alignment Audit is here:
${AUDIT_FORM_URL}

Anthony
`),
      email(72, 'Last note about your team\'s number', `
{{firstName}},

This is my last note about your team's Focus Tax.

If the timing is wrong, no reply is needed. The report and the weekly plan in it are yours to keep and to run.

If the timing is right, the Alignment Audit is 45 minutes, it costs nothing, and you leave with a written scorecard:
${AUDIT_FORM_URL}

And if you ran the one-day tally with your team, reply and tell me what came back. I would like to hear it.

Anthony
`)
    ]
  },

  // ── Licensed side ───────────────────────────────────────────────────────
  {
    id: 'recruit-coach',
    side: 'licensed',
    name: 'Recruit: 1P Certified Coach',
    purpose: 'Someone asked about the coaching team on /join. Sorts certified from not yet certified and books the intro conversation.',
    trigger: { type: 'tag_added', value: TAGS.coach },
    // A role track replaces the general recruiting notes (Indeed, not sure).
    stopOthersOnEnroll: true,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Your 1P Coach inquiry', `
{{firstName}},

Thank you for asking about the coaching team.

Certified 1P coaches deliver the workshops and monthly coaching inside our corporate programs. Same frameworks, same standard, more rooms.

There are two ways in, depending on where you are today.

If you hold the 1P Certified Life Coach credential, or you are enrolled and on track to finish, the next step is a conversation with me:
${CALL_URL}

If you are not certified yet, the 16-week certification is the way in. Everything about it is here:
${CLC_URL}

Reply and tell me which one you are, and I will take it from there.

Anthony Brown Sr.
The One Percent
`),
      task(24, 'Call {{firstName}}: 1P Coach inquiry. Find out whether they are certified, enrolled, or new, then book the intro call.'),
      email(48, 'What I look for in a 1P coach', `
{{firstName}},

A little more on the role, so you can decide whether it fits.

A 1P coach leads sales teams, leadership teams, and faith-based organizations through content they are certified in. The work is facilitation and follow-through: running the session on structure and time, then reporting progress against the measures the client agreed to up front.

What I look for is simple. Someone who prepares. Someone who can hold a room without making it about themselves. Someone who does what they said they would do.

If that describes you, pick a time and we will talk:
${CALL_URL}

Anthony
`),
      email(96, 'Still interested in coaching with us?', `
{{firstName}},

This is my last note on the coaching team.

If the timing is not right, no reply is needed. You are welcome back whenever it is.

If you are still interested, there are two doors. A conversation with me:
${CALL_URL}

Or the certification, if you have not started it:
${CLC_URL}

Anthony
`)
    ]
  },
  {
    id: 'recruit-financial',
    side: 'licensed',
    name: 'Recruit: Financial Team',
    purpose: 'Someone asked about a financial role on /join (life insurance or securities). Explains the licensing path and books the intro conversation.',
    trigger: { type: 'tag_added', value: TAGS.financial },
    stopOthersOnEnroll: true,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Your inquiry about the financial team', `
{{firstName}},

Thank you for asking about the financial team at Aligned Wealth.

The next step is a conversation. I walk you through the work, the standard, and how the business runs, and you ask everything you want to ask. Nothing is decided on that call.

Pick a time here:
${CALL_URL}

You do not need a background in finance. You need to be coachable, consistent, and willing to earn the license.

Anthony Brown Sr.
Aligned Wealth

${RECRUIT_DISCLOSURE}
`),
      task(24, 'Call {{firstName}}: financial team inquiry. Walk through the licensing path and book the intro conversation.'),
      email(48, 'How the licensing path works', `
{{firstName}},

Most people who ask about this team want to know one thing first: what does getting started involve? Here it is, in order.

1. We talk. If it fits, we go through the work and how the business runs.
2. You join and clear a background check. Any onboarding fee is explained in writing before you commit.
3. You earn your life license: an online pre-licensing course, then your state's life insurance licensing exam. You study at your own pace, with the team helping you prepare.
4. You train in the field. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself.
5. Securities registrations come later, and only if you choose them.

Starting part-time around a current job is welcome.

If you want to talk it through, pick a time:
${CALL_URL}

Anthony

${RECRUIT_DISCLOSURE}
`),
      email(96, 'Still thinking it over?', `
{{firstName}},

This is my last note about the financial team.

A decision like this deserves time, and there is no deadline on it. If it is not right for you now, no reply is needed.

If you still have questions, a conversation answers them fastest:
${CALL_URL}

Or reply with the one question that is holding you back, and I will answer it directly.

Anthony

${RECRUIT_DISCLOSURE}
`)
    ]
  },
  {
    id: 'recruit-not-sure',
    side: 'licensed',
    name: 'Recruit: Not Sure Yet',
    purpose: 'Someone wants to join the team and did not pick a role. Lays out the two teams and books a conversation to find the fit.',
    trigger: { type: 'tag_added', value: TAGS.notSure },
    stopOthersOnEnroll: false,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Finding where you fit', `
{{firstName}},

Thank you for reaching out about joining the team. You told us you are not sure which role fits, and that is a fine place to start.

There are two teams.

The coaching team delivers One Percent workshops and monthly coaching inside our corporate programs. It is for certified 1P coaches and for people working toward the certification.

The financial team is part of Aligned Wealth, a separate company. It works with families on their finances, and it begins with earning a life license.

Both are described here:
${JOIN_URL}

The quickest way to sort it out is a conversation:
${CALL_URL}

Or reply and tell me a little about your background. I will point you to the right one.

Anthony Brown Sr.
The One Percent

${RECRUIT_DISCLOSURE}
`),
      task(24, 'Call {{firstName}}: wants to join the team and is not sure which role. Find the fit, then add the role tag to start that track.'),
      email(72, 'One question that settles it', `
{{firstName}},

One question usually settles which team fits.

Do you want to develop people, or do you want to work with families on their finances?

If it is the first, look at the coaching team and the certification that leads to it. If it is the second, look at the financial team. Both are here:
${JOIN_URL}

If the answer is both, or neither, that is worth a conversation:
${CALL_URL}

This is my last note unless you reply. You are welcome back any time.

Anthony

${RECRUIT_DISCLOSURE}
`)
    ]
  },
  {
    id: 'recruit-indeed',
    side: 'licensed',
    name: 'Recruit: Indeed Applicant',
    purpose: 'Someone applied through Indeed. Moves them off the Indeed relay and onto a booked conversation.',
    trigger: { type: 'tag_added', value: TAGS.indeed },
    stopOthersOnEnroll: false,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    // No role and no company is named: the script cannot see which posting
    // the applicant answered. No pay, product or licensing claims either.
    steps: [
      email(0, 'Your application: the next step', `
{{firstName}},

Thank you for applying through Indeed. I have your application.

The next step is an introductory conversation on Zoom. I walk you through the role and how we work, and you ask whatever you want to ask.

Pick a time here:
${CALL_URL}

When you book, please use your own email address and a phone number where I can reach you. Messages sent through Indeed can be slow, and I would rather not keep you waiting.

Anthony Brown Sr.
`),
      task(24, 'Review {{firstName}}\'s Indeed application (link on the card) and call if they left a number.'),
      email(48, 'A time to talk about your application', `
{{firstName}},

Following up on your application.

I talk with every applicant before anything moves forward, because a conversation tells both of us more than a resume does.

Times are here:
${CALL_URL}

If you would rather I call you, reply with a good number and a window that works.

Anthony
`),
      email(96, 'Closing the loop on your application', `
{{firstName}},

I have not heard back, so I will stop here and leave the door open.

If you are still interested, pick a time and we will talk:
${CALL_URL}

If you have taken another role, I wish you well in it. No reply is needed.

Anthony
`)
    ]
  }
];

/** What the CRM stores for a step: the fields the editor reads and writes. */
function storedSteps(steps) {
  return steps.map((step, i) => ({
    order: i,
    channel: step.channel,
    delayHours: step.delayHours,
    templateId: step.templateId || null,
    subject: step.subject || null,
    body: step.body || null
  }));
}

/**
 * A fingerprint of the copy alone: channel, timing, subject and body, in
 * order. Compared against what is live to tell "the script's own copy" from
 * "the owner edited this in the editor".
 */
function copyFingerprint(steps) {
  const plain = (Array.isArray(steps) ? steps : []).map((s) => {
    const row = [s.channel || '', Number(s.delayHours) || 0, String(s.subject || '').trim(), String(s.body || '').trim()];
    // A step pointed at a saved template sends that template, not the copy
    // above, so choosing one is an edit. Added only when set, so a sequence
    // seeded before this was counted keeps its fingerprint.
    if (s.templateId) row.push(String(s.templateId));
    return row;
  });
  return crypto.createHash('sha256').update(JSON.stringify(plain)).digest('hex').slice(0, 24);
}

/** The same trigger, whatever order its keys were saved in. */
function sameTrigger(a, b) {
  const norm = (t) => JSON.stringify([String((t && t.type) || ''), String((t && t.value) == null ? '' : t.value)]);
  return norm(a) === norm(b);
}

/**
 * true when what starts the live sequence is not what this script last
 * wrote. The owner can set a seeded sequence to start by hand only; a re-run
 * must not quietly switch its trigger back on. A sequence from before the
 * script recorded its trigger counts as changed unless it still matches.
 */
function ownerRetriggered(live, seq) {
  if (!live || !live.trigger) return false;
  return !sameTrigger(live.trigger, live.seedTrigger || seq.trigger);
}

/** true when the live sequence's name is not the one this script last wrote. */
function ownerRenamed(live, seq) {
  if (!live || typeof live.name !== 'string' || !live.name) return false;
  return live.name !== (live.seedName || seq.name);
}

/**
 * true when the live sequence's steps are not the ones this script last
 * wrote, meaning someone changed them by hand. A sequence that has never
 * been seeded, or one from before fingerprints existed, is not "edited".
 */
function ownerEdited(live) {
  if (!live || !Array.isArray(live.steps) || !live.seedFingerprint) return false;
  return copyFingerprint(live.steps) !== live.seedFingerprint;
}

/** Hours from enrollment at which each step runs. */
function schedule(steps) {
  let at = 0;
  return steps.map((s) => { at += Number(s.delayHours) || 0; return at; });
}

function whenLabel(hours) {
  if (hours === 0) return 'Right away';
  if (hours % 24 === 0) return `Day ${hours / 24}`;
  return `${hours} hours in`;
}

function triggerLabel(seq) {
  return seq.trigger.type === 'appointment_booked'
    ? `Books an appointment and carries the tag \`${seq.trigger.value}\``
    : `The tag \`${seq.trigger.value}\` is added`;
}

function endsLabel(seq) {
  const ends = [];
  if (seq.stopOnReply) ends.push('they reply');
  if (seq.stopOnBooking) ends.push('they book');
  if (seq.stopOnPurchase) ends.push('they buy');
  return ends.length ? `Ends early when ${ends.join(', ').replace(/, ([^,]*)$/, ' or $1')}.` : 'Runs to the end once it starts.';
}

/** The copy as a page a person can read and mark up. */
function renderCopy() {
  const out = [
    '# Lead and recruit sequences: the copy',
    '',
    'Generated from `scripts/seed-lead-sequences.js` by `node scripts/seed-lead-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.',
    '',
    'All eight are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How they work and the order to turn them on: `docs/crm-lead-sequences.md`.',
    '',
    '`{{firstName}}` is replaced with the contact\'s first name when a step runs.',
    ''
  ];
  const sides = [['client', 'Client side'], ['licensed', 'Licensed side']];
  sides.forEach(([key, title]) => {
    out.push(`## ${title}`, '');
    SEQUENCES.filter((s) => s.side === key).forEach((seq) => {
      const at = schedule(seq.steps);
      out.push(`### ${seq.name}`, '');
      out.push(seq.purpose, '');
      out.push(`- **Starts when:** ${triggerLabel(seq)}`);
      out.push(`- **${endsLabel(seq)}**`);
      if (seq.stopOthersOnEnroll) out.push('- Starting it ends any other sequence the contact is in.');
      if (seq.oncePerContact) out.push('- Runs once per contact, ever.');
      if (seq.skipIfTagged && seq.skipIfTagged.length) out.push(`- Skips anyone already tagged ${seq.skipIfTagged.map((t) => `\`${t}\``).join(' or ')}.`);
      out.push('');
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

async function resolveCompany(db) {
  const ownerOf = async (companyId) => {
    const co = await db.collection('companies').doc(companyId).get();
    const admins = co.exists ? (co.data().adminUids || []) : [];
    return admins[0] || null;
  };
  if (process.env.COMPANY_ID) {
    return { companyId: process.env.COMPANY_ID, ownerUid: process.env.OWNER_UID || await ownerOf(process.env.COMPANY_ID) };
  }
  // Same lookup the other sequence seeds use, so these land in the CRM the
  // leads land in.
  const owners = await db.collection('users').where('role', '==', 'owner').limit(1).get();
  if (!owners.empty) {
    const owner = owners.docs[0];
    if (owner.data().companyId) return { companyId: owner.data().companyId, ownerUid: owner.id };
    const led = await db.collection('companies').where('adminUids', 'array-contains', owner.id).limit(1).get();
    if (!led.empty) return { companyId: led.docs[0].id, ownerUid: owner.id };
  }
  const any = await db.collection('companies').limit(1).get();
  if (!any.empty) {
    console.warn(`[seed] owner has no company; using ${any.docs[0].id}`);
    return { companyId: any.docs[0].id, ownerUid: await ownerOf(any.docs[0].id) };
  }
  throw new Error('No company found. Set COMPANY_ID to the one the CRM uses.');
}

/**
 * Write the sequences into one company. Returns a line per sequence saying
 * what happened. `serverTimestamp` is passed in so the tests can call this
 * with any Firestore handle. `sequences` and `seededBy` let another seed
 * (scripts/seed-recruit-stage-sequences.js) write its own set by the same
 * rules: paused when created, the switch and the owner's edits left alone.
 */
async function seedInto(db, { companyId, ownerUid, serverTimestamp, sequences = SEQUENCES, seededBy = 'seed-lead-sequences' }) {
  const report = [];
  for (const s of sequences) {
    const ref = db.collection('companies').doc(companyId).collection('sequences').doc(s.id);
    const existing = await ref.get();
    const live = existing.exists ? existing.data() : {};
    const edited = ownerEdited(live);
    const steps = storedSteps(s.steps);
    // What starts it is the script's until the owner changes it in the
    // editor, and always the owner's where the sequence says so
    // (keepOwnerTrigger: the quiet-lead sequence's days and audience).
    const keepTrigger = existing.exists && (s.keepOwnerTrigger || ownerRetriggered(live, s));
    const keepName = existing.exists && ownerRenamed(live, s);

    await ref.set({
      // The copy: only while it is still the script's own.
      ...(edited ? {} : { steps, seedFingerprint: copyFingerprint(steps) }),
      // The name: until the owner renames it.
      ...(keepName ? {} : { name: s.name, seedName: s.name }),
      // Paused when created. After that the owner's switch is never touched.
      ...(typeof live.active === 'boolean' ? {} : { active: false }),
      ...(keepTrigger ? {} : { trigger: s.trigger, seedTrigger: s.trigger }),
      ...(s.onlyIfTagged && !keepTrigger ? { onlyIfTagged: s.onlyIfTagged } : {}),
      stopOthersOnEnroll: s.stopOthersOnEnroll,
      oncePerContact: s.oncePerContact,
      skipIfTagged: s.skipIfTagged || [],
      // The three "stop when" boxes are set once, then belong to the editor.
      ...(existing.exists ? {} : { stopOnReply: s.stopOnReply, stopOnBooking: s.stopOnBooking, stopOnPurchase: s.stopOnPurchase }),
      enrolledCount: live.enrolledCount || 0,
      // Tasks in a sequence go to whoever created it when the contact has no
      // owner, and a new lead has none. So this is the owner's account, not
      // the script's name: a task assigned to nobody is a task nobody sees.
      createdBy: live.createdBy && live.createdBy !== 'seed-lead-sequences' ? live.createdBy : (ownerUid || 'seed-lead-sequences'),
      seededBy,
      createdAt: live.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    }, { merge: true });

    report.push({
      id: s.id, name: s.name,
      action: !existing.exists ? 'created' : (edited ? 'kept your edits' : 'updated'),
      active: typeof live.active === 'boolean' ? live.active : false
    });
  }
  return report;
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
  const report = await seedInto(db, { companyId, ownerUid, serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp() });

  report.forEach((r) => {
    console.log(`  ${r.action.padEnd(16)} ${r.name} (${r.active ? 'ACTIVE' : 'paused'})`);
  });
  if (report.some((r) => !r.active)) {
    console.log('\nA paused sequence enrolls nobody and sends nothing. To turn one on:');
    console.log('  1. Read its copy at /sequences.html (or docs/crm-lead-sequence-copy.md).');
    console.log('  2. Follow the order in docs/crm-lead-sequences.md.');
    console.log('  3. Tick Active and save.');
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error('[seed] failed:', e && e.message); process.exit(1); });
}

module.exports = {
  SEQUENCES, TAGS, RECRUIT_DISCLOSURE,
  AUDIT_BOOK_URL, AUDIT_FORM_URL, CALL_URL, CLC_URL, JOIN_URL,
  storedSteps, copyFingerprint, ownerEdited, ownerRetriggered, ownerRenamed, sameTrigger, schedule, renderCopy, seedInto, resolveCompany
};
