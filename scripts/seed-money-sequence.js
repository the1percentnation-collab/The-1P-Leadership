#!/usr/bin/env node
// Seeds the follow-up sequence for Money Notes readers.
//
// A reader who unlocks a note at /reads/<slug> goes through the claimRead
// function, which tags their CRM contact "Reader" and "Reads: Money Notes".
// Tagging a contact fires onContactWrittenForSequences → autoEnroll with
// trigger type 'tag_added', so this sequence needs no enrollment code of its
// own. It is an ordinary Firestore sequence doc, visible and editable at
// /sequences.html.
//
//   Money Notes Welcome   tag_added "Reads: Money Notes"   5 emails, 11 days
//
// The path it walks a reader down: the notes, then the free Aligned Money
// course, then the Financial Readiness Score, then an invitation to a
// conversation about protection. Nothing else is offered, because investment
// planning is not offered yet (see public/financial-services.html).
//
// CREATED PAUSED, and it stays that way until the owner turns it on.
// autoEnroll only looks at active sequences, so a paused one enrolls nobody
// and sends nothing. Unlike the chapter preview seed, a re-run never changes
// `active`: once the owner has switched it on (or off again) at
// /sequences.html, that choice is theirs. Turn it on only after:
//   1. the copy has been through advertising review for Aligned Wealth, and
//   2. Aligned Money is set live, since emails 2 to 5 link to it.
// Readers who unlocked a note before it was turned on are not enrolled
// afterwards: the tag was already on their contact.
//
// Wording rules are the same as the course and the notes, and
// tests/money-sequence.test.cjs checks them: education only, the approved
// title only, no promised return, no other company's name.
// Brand voice: grounded, clear, no hype, no em dashes.
//
// Timing note: a first step at 0 hours goes out the moment the reader is
// enrolled (functions/index.js → onEnrollmentCreated). Every later step is
// sent by the clock, which runs every 5 minutes (docs/crm-clock.md).
//
// Safe to re-run: the doc has a fixed id, so a second run rewrites the copy
// in place. Contacts already enrolled keep their position and pick up the new
// copy at the step they are on.
//
// Run with Admin credentials, from the scripts/ directory after `npm install`:
//   node seed-money-sequence.js
// See scripts/README.md for the two ways to authenticate.

const SITE = 'https://the1pnation.com';
const NOTES_URL = `${SITE}/reads/money-notes`;
const COURSE_URL = `${SITE}/courses.html?course=aligned-money`;
const SCORE_URL = `${SITE}/assessments/financial-readiness`;
const CONVERSATION_URL = `${SITE}/financial-services#insurance`;

// The tag claimRead applies is `Reads: <series title>`. The test checks this
// against READ_SERIES in functions/index.js, because tag matching is exact
// and a renamed series would leave this sequence silently never firing.
const TRIGGER_TAG = 'Reads: Money Notes';

// Closes every email. The second line only appears where the email invites a
// conversation, which is the one place insurance is mentioned.
const EDUCATION = 'This email is general education. It is not tax, legal, investment or insurance advice, ' +
  'and the numbers in it are round, hypothetical examples.';
const DISCLOSURE = 'Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, ' +
  'a separate company from The One Percent Nation. Asking for a conversation is not an application for coverage.';

// Every step is email: the sign-up form collects a name and an email and no
// phone, so an SMS step would have nothing to send to.
const email = (delayHours, subject, body, { disclose = false } = {}) => ({
  channel: 'email',
  delayHours,
  subject,
  body: [body.trim(), '', EDUCATION, ...(disclose ? [DISCLOSURE] : [])].join('\n'),
  templateId: null
});

const SEQUENCE = {
  id: 'money-notes-welcome',
  name: 'Money Notes Welcome',
  trigger: { type: 'tag_added', value: TRIGGER_TAG },
  stopOthersOnEnroll: false,
  steps: [
    email(0, 'Start with three numbers', `
{{firstName}},

You opened a Money Note, so here is the short version of why they exist.

Most of us were taught how to earn money and almost nothing about what it does next. Money Notes fixes that three minutes at a time. One idea per note, in plain language, with nothing to buy.

All six are open to you now:
${NOTES_URL}

If you only do one thing this week, do this. Write down three numbers and put today's date next to them.

Your gap: what comes in each month minus what goes out.
Your net worth: what you own minus what you owe.
Your runway: how many months your essential bills would be covered if your income stopped.

Estimates are fine. A rough map you made tonight is worth more than a perfect one you plan to make someday.

Reply and tell me which of the three surprised you. I read every one.

Anthony
`),
    email(48, 'Ten seconds of math worth knowing', `
{{firstName}},

Here is a piece of math that changes how you see every rate you are quoted.

Divide 72 by an interest rate. The answer is roughly how many years it takes money to double.

At 4 percent, about 18 years. At 8 percent, about 9.

Now point it the other way. A credit card charging 24 percent doubles an unpaid balance in about three years. Savings earning 1 percent double in 72. Both are compounding. One is just much faster than the other.

It is an estimate, not a forecast, and nothing real grows in a straight line. But it will tell you where your attention belongs.

Try it tonight. Write down the rate on every account that pays you and every balance that charges you. Divide 72 by each. The shortest number on the page is the one to look at first.

Lesson 2 of Aligned Money walks through it with a full example. The course is free, six short lessons, and each one has a workbook that uses your own numbers:
${COURSE_URL}

Anthony
`),
    email(96, 'The number on your statement is not your number', `
{{firstName}},

Two people retire with the same balance. One has noticeably more to live on.

The difference is not what they earned or how they invested. It is which kind of account the money was in.

Almost every account you own is taxed in one of three ways.

Taxed as you go: bank and regular brokerage accounts.
Taxed later: traditional 401(k)s and IRAs. A break today, and every withdrawal taxed as income.
Taxed up front: Roth accounts. No break today, and qualified withdrawals come out tax free.

Most people have nearly everything in the middle one, because that is what a workplace plan offers by default. That is not wrong. It does mean their whole retirement income depends on tax rates nobody can predict.

Here is the exercise. List your accounts, write one of those three labels beside each, and add up each group. You are not looking for a perfect ratio. You are finding out whether your mix was a decision or an accident.

Then take what you find to a tax professional before you move anything.

Lesson 4 covers this in full:
${COURSE_URL}

Anthony
`),
    email(168, 'The part most plans skip', `
{{firstName}},

Ask someone to name their biggest asset and they will say their house.

For most people still working, it is their future income. Someone earning $70,000 a year with twenty-five working years ahead will bring in $1.75 million before a single raise. Everything else is paid for out of that.

Most of us insure the things that income bought more carefully than the income itself.

So here is a ten-minute check.

Find out what coverage you have through work, and what happens to it if you leave.
Open each account and policy and read the name on the beneficiary line.
Then answer one question honestly: if my income stopped tomorrow, how long would the people who count on me be all right?

That last answer tells you where to start.

If you want a clearer picture across the board, the Financial Readiness Score takes about six minutes and scores six areas, including this one. It is free:
${SCORE_URL}

Anthony
`),
    email(264, 'What to do next', `
{{firstName}},

Last note in this series, and it is the one that ties the rest together.

Most people do not struggle with money because they make bad decisions. They make good decisions in the wrong order. They invest while a card balance compounds against them. They pay down a low-rate loan with no cushion for a surprise.

A sensible default order looks like this.

1. See it. Know your three numbers.
2. Cover the catastrophic. Protect the income everything else depends on.
3. Build a cushion.
4. Clear expensive debt.
5. Build on purpose.
6. Keep it current.

You do not have to work on all six. Find the first one that is not solid yet and put your attention there until it is. Lesson 6 of Aligned Money turns this into a one-page plan:
${COURSE_URL}

If step two is where you are, and you would like to talk it through with a person, you can ask for a conversation here:
${CONVERSATION_URL}

It is a conversation. You decide what happens after it.

Either way, reply and tell me which step you are on. One percent better, in the right order.

Anthony
`, { disclose: true })
  ]
};

// Same order submitLeadForm and claimRead use, so the sequence lands in the
// CRM the readers land in: the owner's company, then one they administer.
async function resolveCompanyId(db) {
  if (process.env.COMPANY_ID) return process.env.COMPANY_ID;
  const owners = await db.collection('users').where('role', '==', 'owner').limit(1).get();
  if (!owners.empty) {
    const owner = owners.docs[0];
    if (owner.data().companyId) return owner.data().companyId;
    const led = await db.collection('companies').where('adminUids', 'array-contains', owner.id).limit(1).get();
    if (!led.empty) return led.docs[0].id;
  }
  const any = await db.collection('companies').limit(1).get();
  if (!any.empty) {
    console.warn(`[seed] owner has no company; using ${any.docs[0].id}`);
    return any.docs[0].id;
  }
  throw new Error('No company found. Set COMPANY_ID to the one the CRM uses.');
}

async function main() {
  // Required here, not at the top, so the tests can read the copy without
  // the Admin SDK installed.
  const { initAdmin, assertCredentials } = require('./lib/init');
  const { admin, db, projectId } = initAdmin();
  console.log(`Project: ${projectId}`);
  await assertCredentials(db, projectId);
  const FV = admin.firestore.FieldValue;

  const companyId = await resolveCompanyId(db);
  const s = SEQUENCE;
  const ref = db.collection('companies').doc(companyId).collection('sequences').doc(s.id);
  const existing = await ref.get();
  const live = existing.exists ? existing.data() : {};

  await ref.set({
    name: s.name,
    // Paused when created. After that the owner's switch is never touched.
    ...(typeof live.active === 'boolean' ? {} : { active: false }),
    trigger: s.trigger,
    stopOthersOnEnroll: s.stopOthersOnEnroll,
    steps: s.steps.map((step, i) => ({ ...step, order: i })),
    stopOnReply: true,
    enrolledCount: live.enrolledCount || 0,
    createdBy: 'seed-money-sequence',
    createdAt: live.createdAt || FV.serverTimestamp(),
    updatedAt: FV.serverTimestamp()
  }, { merge: true });

  const active = typeof live.active === 'boolean' ? live.active : false;
  const when = s.steps.map((x) => `${x.delayHours}h`).join(' → ');
  console.log(`  ${existing.exists ? 'updated' : 'created'}  ${s.name} (${active ? 'ACTIVE' : 'paused'}${existing.exists ? ', kept' : ''})`);
  console.log(`            on tag "${s.trigger.value}" · ${s.steps.length} emails · ${when}`);
  if (!active) {
    console.log('\nIt is paused, so it enrolls nobody and sends nothing. To turn it on:');
    console.log('  1. Read the copy at /sequences.html and have it reviewed.');
    console.log('  2. Set Aligned Money live in /manage-courses.html (emails 2 to 5 link to it).');
    console.log('  3. Switch the sequence on at /sequences.html.');
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error('[seed] failed:', e && e.message); process.exit(1); });
}

module.exports = { SEQUENCE, TRIGGER_TAG, EDUCATION, DISCLOSURE };
