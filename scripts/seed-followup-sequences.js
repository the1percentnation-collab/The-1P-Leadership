#!/usr/bin/env node
// Seeds the five follow-up sequences that pick up where the lead sequences
// (scripts/seed-lead-sequences.js) stop. Those answer a new lead. These cover
// what comes after: a delivered scorecard, a speaking request, an insurance
// inquiry, a new customer, and a lead that has gone quiet.
//
// Client side
//   lead-scorecard-delivered   call task now, email on day 2, 7 and 14
//   lead-speaking-request      email now, reply task now, email on day 4, 8 and 14
//   customer-welcome           email on day 1, 7 and 30, thank-you task on day 30
//   lead-went-quiet            email at 30 days quiet, email 30 days later, decision task
//
// Aligned Wealth
//   client-insurance-inquiry   email now, call task now, email on day 2, call task on day 5, email on day 7
//
// What starts them (the test compares each to the code that writes it):
//   - "Mark delivered" on /scorecards   -> tag `Scorecard Delivered`
//       (functions/index.js onScorecardDelivered). Ends whatever Audit
//       sequence the lead was still in.
//   - the /speaking form                -> tag `Speaking Request`
//   - the insurance form on /financial-services -> tag `Insurance`, and only
//       for people who ticked "It is okay to contact me".
//   - a first purchase                  -> tag `Customer`
//       (functions/index.js purchaseContactPatch). Recruits are skipped:
//       a coach buying the certification has the recruiting sequences.
//   - 30 days with no contact in either direction -> the "Lead goes quiet"
//       trigger (functions/quiet-leads.js). Only leads tagged Alignment
//       Audit, Priority Lead, Focus Tax: Team or Speaking Request, only
//       inside a 14-day window after the mark, never customers, closed leads
//       or recruits, and at most 20 a day.
//
// Every sequence is created PAUSED, by the same rules as the lead sequences
// (seedInto in scripts/seed-lead-sequences.js): it sends nothing until the
// owner switches it on at /sequences.html, a re-run never touches that
// switch, and it never overwrites copy the owner edited. For the quiet-lead
// sequence the number of days and the audience tags also belong to the owner
// once it exists.
//
// No texts. Email and tasks only.
//
// Print the copy as a readable page (docs/crm-followup-sequence-copy.md):
//   node scripts/seed-followup-sequences.js --print
//
// Run against the emulator:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-1p \
//     node scripts/seed-followup-sequences.js
//
// Run against production (deliberate, and it will say so):
//   GOOGLE_APPLICATION_CREDENTIALS=... node scripts/seed-followup-sequences.js

const {
  AUDIT_FORM_URL, CALL_URL, TAGS: LEAD_TAGS,
  storedSteps, schedule, seedInto, resolveCompany
} = require('./seed-lead-sequences.js');

const SITE = 'https://the1pnation.com';
// Where a buyer finds what they bought.
const DASHBOARD_URL = `${SITE}/dashboard`;

// The tags that start these. Plain strings, so the copy can be read without
// the functions code; the test compares them to the source.
const TAGS = {
  scorecard: 'Scorecard Delivered',
  speaking: 'Speaking Request',
  insurance: 'Insurance',
  customer: 'Customer',
  // Added by the insurance form when the box is ticked.
  optIn: 'Opt-In: Calls/SMS/Email'
};
// Who the quiet-lead note is written for.
const QUIET_AUDIENCE = [LEAD_TAGS.audit, LEAD_TAGS.priority, LEAD_TAGS.teamFocusTax, TAGS.speaking];
const QUIET_DAYS = 30;
// A recruit who buys is not a new customer to welcome (functions/careers.js
// RECRUIT_SEQUENCE_TAGS; the test compares the two lists).
const RECRUIT_TAGS = [
  'Recruiting', 'Recruit: 1P Coach', 'Recruit: Life Insurance', 'Recruit: Securities', 'Recruit: Not Sure',
  'Aligned Wealth: Recruit', 'Indeed applicant'
];

// Closes every insurance email. The same statement the insurance form on
// /financial-services carries.
const INSURANCE_DISCLOSURE = 'Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation. Products and availability vary by state. Asking for a conversation is not an application for coverage, and nothing in this email is tax, legal or investment advice.';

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
    id: 'lead-scorecard-delivered',
    side: 'client',
    name: 'Alignment Audit: After the Scorecard',
    purpose: 'The scorecard has been sent. Keeps the recommended next step in front of the leader for two weeks and puts the walkthrough call on your list.',
    trigger: { type: 'tag_added', value: TAGS.scorecard },
    // The Audit is done: whatever was still asking them to book it ends.
    stopOthersOnEnroll: true,
    oncePerContact: true,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      task(0, 'Scorecard sent to {{firstName}}: call within 2 days to walk through it and put the next step on a calendar.'),
      email(48, 'Your scorecard: one question', `
{{firstName}},

Your Alignment Scorecard has been with you for a couple of days. I would rather hear what you saw in it than assume.

One question: which finding did your team recognize first?

The scorecard ends with a recommended next step. It is one step, chosen for what surfaced in your session. If you want to talk it through, twenty minutes is enough:
${CALL_URL}

If we have already spoken about it, you are set.

Anthony Brown Sr.
The One Percent
`),
      email(120, 'Keeping the scorecard in use', `
{{firstName}},

A scorecard is most useful while the session is still fresh. After a few weeks it tends to become a page people remember agreeing with.

Three ways to keep it in use. None of them need me.

1. Share the page with the people who were on the call and ask one question: what did this get wrong?
2. Take the lowest score and name one owner for it.
3. Put a date on the calendar, 30 days out, to score that one area again.

If you want help with the step the scorecard recommends, I am glad to map it with you:
${CALL_URL}

Anthony
`),
      email(168, 'Closing the loop on your Alignment Audit', `
{{firstName}},

This is my last note about your Alignment Audit.

The scorecard is yours to use, with or without me. If the recommended step is not right for this quarter, no reply is needed.

If it is right and timing is the only question, reply with the month that works and I will pick it up then.

If you would like to talk it through now:
${CALL_URL}

Anthony
`)
    ]
  },
  {
    id: 'lead-speaking-request',
    side: 'client',
    name: 'Speaking Request: Received to Conversation',
    purpose: 'Someone asked to book you to speak. Confirms the request, puts the one-business-day reply on your list, and follows up until there is a conversation.',
    trigger: { type: 'tag_added', value: TAGS.speaking },
    stopOthersOnEnroll: false,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Your speaking request is in', `
{{firstName}},

Your speaking request is in. Thank you for thinking of me for your room.

You will hear from me within one business day with availability for your date and a recommendation for the format: keynote, workshop or retreat.

Two things help me recommend well, if they were not in your request:

1. Who will be in the room, and roughly how many.
2. The one thing you want them doing differently the week after.

Reply to this note with either one. If it is easier to talk, pick a time here:
${CALL_URL}

Anthony Brown Sr.
The One Percent
`),
      task(0, 'Speaking request from {{firstName}}: reply with availability and a recommendation within one business day.'),
      email(96, 'Your date and your room', `
{{firstName}},

A short follow-up on your speaking request, in case my reply with availability did not reach you.

A date is held once we have talked through the room and the outcome you want from it. Twenty minutes is enough:
${CALL_URL}

If we have already spoken, you are set.

Anthony
`),
      email(96, 'A way to aim the talk', `
{{firstName}},

One idea, whether or not we work together.

A talk lands when it is aimed at one thing the room already feels. The clearest way I know to find that one thing is the Alignment Audit: a 45-minute session on Zoom with you or your team, followed within 48 hours by a one-page Alignment Scorecard that names where the team is misaligned.

It can run before the event, so the talk speaks to what surfaced, or on its own. It is not a sales call, and the scorecard is yours either way.

You can ask for one here:
${AUDIT_FORM_URL}

Anthony
`),
      email(144, 'Should I keep your speaking request open?', `
{{firstName}},

This is my last note about your speaking request.

If the event has moved or the plan has changed, no reply is needed. Your request stays on file.

If the date is still open and you want to talk it through:
${CALL_URL}

If something is in the way, such as budget approval, a committee or a date that is not set yet, reply and tell me. I will work around it.

Anthony
`)
    ]
  },
  {
    id: 'customer-welcome',
    side: 'client',
    name: 'New Customer: Welcome and Day 30',
    purpose: 'A first purchase. Helps the buyer use what they bought, then on day 30 asks what changed and who else should know about it.',
    trigger: { type: 'tag_added', value: TAGS.customer },
    stopOthersOnEnroll: false,
    oncePerContact: true,
    // A coach buying the certification is followed by the recruiting sequences.
    skipIfTagged: RECRUIT_TAGS,
    // A reply ends it: someone who wrote back gets an answer from a person,
    // not the next scheduled note. A booking or a second order does not.
    stopOnReply: true, stopOnBooking: false, stopOnPurchase: false,
    steps: [
      email(24, 'A way to use what you bought', `
{{firstName}},

Thank you for your order. I want it to be useful to you, not just owned.

Whatever you picked up, a book, a course or a membership, the same rule applies. Do not try to take in all of it. Find the one idea that describes where you are right now and act on it this week. One percent better, on purpose, is the whole method.

Everything you have access to is in your account:
${DASHBOARD_URL}

If something is not working, a login, a download or an order, reply to this note and I will get it sorted.

Anthony Brown Sr.
The One Percent
`),
      email(144, 'One week in', `
{{firstName}},

A week in, one question: which idea have you used so far?

If the answer is none yet, that is common and it is not a failure. Pick the shortest section, give it fifteen minutes today, and write down one thing you will do differently tomorrow.

Your account is here:
${DASHBOARD_URL}

Reply and tell me what you are working on. It shows me what to build next.

Anthony
`),
      email(552, 'Thirty days in: two requests', `
{{firstName}},

It has been about a month. If what you bought has been useful, I have two requests. Both are optional.

1. Tell me what changed. Two or three sentences in a reply is enough. I will ask before sharing any of it.

2. If one person came to mind while you were working through it, forward them this note. An introduction from you carries more than anything I could say about my own work.

If you lead a team, there is one more thing worth knowing about. The Alignment Audit is a 45-minute session on Zoom that ends with a one-page Alignment Scorecard naming where the team is misaligned. You can ask for one here:
${AUDIT_FORM_URL}

Anthony
`),
      task(0, '{{firstName}} is 30 days in as a customer: check for a reply to the day 30 note and thank them yourself for any story or introduction.')
    ]
  },
  {
    id: 'lead-went-quiet',
    side: 'client',
    name: 'Quiet Lead: 30 and 60 Days',
    purpose: 'A lead nobody has reached, and who has not reached you, for 30 days. One honest question, a closing note 30 days later, then a decision for you.',
    trigger: { type: 'went_quiet', value: String(QUIET_DAYS) },
    // The days and the audience are the owner's to change in the editor.
    keepOwnerTrigger: true,
    onlyIfTagged: QUIET_AUDIENCE,
    stopOthersOnEnroll: false,
    oncePerContact: true,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Still on your list?', `
{{firstName}},

It has been about a month since we were last in touch. I have not heard back, and I read that as timing, not as a no.

One question, and a one-word reply is enough: is this still on your list for this quarter?

If yes, pick a time and we will take it from where we left off:
${CALL_URL}

If not now, tell me the month to check back and I will wait until then.

Anthony Brown Sr.
The One Percent
`),
      email(720, 'Closing the loop', `
{{firstName}},

This is my last note for now.

I do not want to keep writing to someone whose priorities have moved, so I am closing the loop on my side. Nothing is needed from you.

If the question comes back up, the Alignment Audit is still where I would start: 45 minutes on Zoom, and a one-page Alignment Scorecard within 48 hours.
${AUDIT_FORM_URL}

I am glad to pick this back up whenever the time is right.

Anthony
`),
      task(0, '{{firstName}} has been quiet for 60 days and has the closing note. Decide: move to Lost, or keep for a later campaign.')
    ]
  },

  // ── Aligned Wealth ──────────────────────────────────────────────────────
  {
    id: 'client-insurance-inquiry',
    side: 'aligned',
    name: 'Aligned Wealth: Insurance Inquiry',
    purpose: 'Someone asked for an insurance conversation and agreed to be contacted. Confirms the request, puts two calls on your list, and helps them prepare.',
    trigger: { type: 'tag_added', value: TAGS.insurance },
    // Only people who ticked "It is okay to contact me by phone or email".
    onlyIfTagged: [TAGS.optIn],
    stopOthersOnEnroll: false,
    oncePerContact: false,
    stopOnReply: true, stopOnBooking: true, stopOnPurchase: true,
    steps: [
      email(0, 'Your insurance request', `
{{firstName}},

Your request is in. Thank you for sending it.

Here is what happens next. I will reach out to set up a conversation. It takes about thirty minutes, by phone or on Zoom. We talk about what you want to protect, what you already have in place, and what a sensible budget looks like. You will not be asked to decide anything on that call.

If you would rather choose the time yourself, reply with two or three times that suit you and I will confirm one.

Anthony Brown Sr.
Licensed Financial Services Professional
Aligned Wealth

${INSURANCE_DISCLOSURE}
`),
      task(0, 'Call {{firstName}}: asked for an insurance conversation (Aligned Wealth client). Set a time to talk.'),
      email(48, 'Three questions before we talk', `
{{firstName}},

A conversation about coverage goes better when you have thought about three questions first. There is nothing to write up.

1. Who relies on your income, and for how long would they need it replaced?
2. What would have to be paid if you were not here to pay it: a mortgage, debts, school, a business obligation?
3. What do you already have, through work or on your own, and when did you last look at it?

Rough answers are enough. The point of the conversation is to see whether there is a gap, and how large it is, before anyone talks about a product.

Reply with two or three times that suit you this week and I will confirm one.

Anthony
Aligned Wealth

${INSURANCE_DISCLOSURE}
`),
      task(72, 'Second call to {{firstName}} about their insurance request. No conversation is on the calendar yet.'),
      email(48, 'Should I keep your request open?', `
{{firstName}},

This is my last note about your insurance request.

If the timing has changed, no reply is needed. Your request stays on file and you can pick it back up whenever you are ready.

If you still want the conversation, reply with a time that works and I will confirm it.

Anthony
Aligned Wealth

${INSURANCE_DISCLOSURE}
`)
    ]
  }
];

function whenLabel(hours) {
  if (hours === 0) return 'Right away';
  if (hours % 24 === 0) return `Day ${hours / 24}`;
  return `${hours} hours in`;
}
const tagList = (tags) => tags.map((t) => `\`${t}\``).join(', ');
function triggerLabel(seq) {
  if (seq.trigger.type === 'went_quiet') {
    return `a lead tagged ${tagList(seq.onlyIfTagged || [])} has had no email, text, call or meeting in either direction for ${seq.trigger.value} days`;
  }
  const base = `the tag \`${seq.trigger.value}\` is added`;
  return seq.onlyIfTagged && seq.onlyIfTagged.length ? `${base}, and the contact carries ${tagList(seq.onlyIfTagged)}` : base;
}
function endsLabel(seq) {
  const on = [seq.stopOnReply && 'a reply', seq.stopOnBooking && 'a booking', seq.stopOnPurchase && 'a purchase'].filter(Boolean);
  if (!on.length) return 'Runs to the end';
  return `Ends early on ${on.length > 1 ? on.slice(0, -1).join(', ') + ' or ' + on[on.length - 1] : on[0]}`;
}

/** The copy as a page a person can read and mark up. */
function renderCopy() {
  const out = [
    '# Follow-up sequences: the copy',
    '',
    'Generated from `scripts/seed-followup-sequences.js` by `node scripts/seed-followup-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.',
    '',
    'All five are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How they work and the order to turn them on: `docs/crm-followup-sequences.md`.',
    '',
    '`{{firstName}}` is replaced with the contact\'s first name when a step runs. In the quiet-lead sequence, "Day 0" is the day the lead reaches 30 days of silence.',
    ''
  ];
  [['client', 'Client side'], ['aligned', 'Aligned Wealth']].forEach(([key, title]) => {
    out.push(`## ${title}`, '');
    SEQUENCES.filter((s) => s.side === key).forEach((seq) => {
      const at = schedule(seq.steps);
      out.push(`### ${seq.name}`, '');
      out.push(seq.purpose, '');
      out.push(`- **Starts when:** ${triggerLabel(seq)}`);
      out.push(`- **${endsLabel(seq)}**`);
      if (seq.stopOthersOnEnroll) out.push('- Starting it ends any other sequence the contact is in.');
      if (seq.oncePerContact) out.push('- Runs once per contact, ever.');
      if (seq.skipIfTagged && seq.skipIfTagged.length) out.push(`- Skips anyone tagged ${tagList(seq.skipIfTagged)}.`);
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
    seededBy: 'seed-followup-sequences'
  });

  report.forEach((r) => {
    console.log(`  ${r.action.padEnd(16)} ${r.name} (${r.active ? 'ACTIVE' : 'paused'})`);
  });
  if (report.some((r) => !r.active)) {
    console.log('\nA paused sequence enrolls nobody and sends nothing. To turn one on:');
    console.log('  1. Read its copy at /sequences.html (or docs/crm-followup-sequence-copy.md).');
    console.log('  2. Tick Active and save.');
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error('[seed] failed:', e && e.message); process.exit(1); });
}

module.exports = {
  SEQUENCES, TAGS, QUIET_AUDIENCE, QUIET_DAYS, RECRUIT_TAGS, INSURANCE_DISCLOSURE, DASHBOARD_URL,
  storedSteps, renderCopy
};
