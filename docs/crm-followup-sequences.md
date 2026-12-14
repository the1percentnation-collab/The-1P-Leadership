# Follow-up sequences

Five sequences that pick up where the lead sequences stop. Those answer a new lead (`docs/crm-lead-sequences.md`). These cover what comes after: a delivered scorecard, a speaking request, an insurance inquiry, a new customer, and a lead that has gone quiet.

**They are all paused.** A paused sequence enrolls nobody and sends nothing. Nothing in this change emails anyone until you switch a sequence on.

The full copy, every email and task in order, is in `docs/crm-followup-sequence-copy.md`. The same copy is in CRM > Sequences once this is merged, where you can edit it.

## The five

| Sequence | Starts when | What it does |
|---|---|---|
| Alignment Audit: After the Scorecard | You press "Mark delivered" on a scorecard | A task for you at once: call within 2 days and put the next step on a calendar. Emails on day 2, day 7 and day 14 that keep the recommended step in front of the leader. |
| Speaking Request: Received to Conversation | Someone sends the form on /speaking | Confirms the request at once and repeats the one-business-day promise. A reply task for you at once. Emails on day 4, day 8 (the Alignment Audit as a way to aim the talk) and day 14. |
| New Customer: Welcome and Day 30 | A contact's first purchase | A note on day 1 about how to use what they bought. A check-in on day 7. On day 30, a request for what changed and for an introduction, plus the Alignment Audit for anyone who leads a team. A task for you the same day. |
| Quiet Lead: 30 and 60 Days | A lead has had no contact in either direction for 30 days | One honest question at 30 days. A closing note 30 days later. Then a task for you: move to Lost, or keep for a later campaign. |
| Aligned Wealth: Insurance Inquiry | Someone sends the insurance form on /financial-services and ticks "It is okay to contact me" | Confirms the request at once. Call tasks for you at once and on day 5. Three questions to think about on day 2. A last note on day 7. |

## Two things that are new in the CRM

### A delivered scorecard now marks the contact

Pressing "Mark delivered" on /scorecards adds the tag `Scorecard Delivered` to the contact and moves their "last contacted" date. Before this, delivering a scorecard changed nothing on the contact, so the follow-up lived in your memory.

The contact is found by the link the scorecard already carries when it was started from an Audit request, or by the email address on the scorecard. A scorecard with neither is delivered as before and tags nobody.

Delivering the same scorecard twice does not start the sequence twice.

### "Lead goes quiet" is a new way to start a sequence

Every other trigger is something happening. This one is nothing happening: no email, text, call or meeting in either direction for the number of days you set. It is in CRM > Sequences under "Starts when".

Because it reads a date, it has rules the other triggers do not need:

- **A window, not a cutoff.** A lead qualifies between 30 and 44 days after the last contact. Anyone quiet for longer is left alone. Switching it on never sweeps your old list.
- **An audience.** Only leads carrying one of the tags you name. The seeded sequence takes `Alignment Audit`, `Priority Lead`, `Focus Tax: Team` and `Speaking Request`.
- **Never** a customer, a lead in the Lost stage, a deal in the Negotiating stage, a recruit, an unsubscribed contact, or anyone already in a sequence. A deal you are working by hand gets your call, not an automated note.
- **Once a day**, on a weekday, between 9am and 5pm on the company's clock. Up to 20 leads a day; the rest start on the following days.
- **Once per lead, ever.**

"Last contact" means real outreach: an email or text sent or received, a connected call, a logged call or meeting, a delivered scorecard. Editing a tag or a field does not count. A lead nobody has ever written to is judged from the day they arrived.

**Count before you switch it on.** Open the sequence in CRM > Sequences and press "Count who qualifies today". It shows how many leads would be taken and the first few names. Counting enrolls nobody.

To reach leads who have been quiet for longer than the window, send a campaign. This trigger is deliberately not the tool for that.

## How they hand off

- **A reply ends every one of them.** Nobody is followed up after they answer. The reply has to reach the CRM for this to work: check Reply-to in CRM > Settings > Email.
- **A booking or a purchase ends the four that ask for a conversation.** The customer welcome keeps going through both: it is not asking for either.
- **The scorecard sequence ends whatever Audit sequence the lead was still in.** The Audit is done; nothing should still be asking them to book it.
- **A recruit who buys is not welcomed as a customer.** A coach buying the certification is followed by the recruiting sequences (`docs/crm-recruiting.md`).
- **An insurance inquiry without the consent box ticked gets no emails.** You still receive the alert and the contact, and decide yourself how to respond.
- **A quiet lead who is already in any sequence is never taken**, so the quiet note cannot land in the middle of another series.
- **A lead with a session on the calendar since your last message is not quiet.** Neither is one whose card changed in the last seven days: a note you logged, a form they sent again, a tag you added. That holds the note for a week. It does not restart the 30 days.
- **A quiet-lead sequence you create yourself is saved paused.** Count who qualifies first, then tick Active and save.
- **Email and tasks only.** No texts are in these sequences.

## Turn them on in this order

Read each one in your own inbox first with "Send a test to me". The order across every sequence in the CRM is in `docs/crm-go-live.md`.

1. **Speaking Request.** It depends on nothing else. Read the copy, tick Active, save.
2. **Alignment Audit: After the Scorecard.** Also depends on nothing else. Deliver one test scorecard for a contact with your own address first, and confirm the tag and the task appear.
3. **New Customer.** It starts for buyers from the day you switch it on. Existing customers already carry the tag and are not enrolled.
4. **Aligned Wealth: Insurance Inquiry**, after whoever reviews Aligned Wealth communications has read its three emails. See "Before the insurance sequence goes on" below.
5. **Quiet Lead last.** Press "Count who qualifies today" first. If the number surprises you, narrow the tags before switching it on.

Each sequence needs the automation clock to send anything after its first step, and the quiet-lead sequence needs it to start at all. See `docs/crm-clock.md`.

## Before the insurance sequence goes on

- **Have it reviewed.** The emails are signed "Anthony Brown Sr., Licensed Financial Services Professional, Aligned Wealth" and each ends with the same statement the insurance form carries. They name no product, no carrier and no price, and promise nothing about cost or approval.
- **They send from the 1P CRM's address.** There is no separate Aligned Wealth sending address in the CRM.
- **There is no booking link in them.** The booking page is The One Percent's. The emails ask for a reply with times instead. If Aligned Wealth has its own scheduler, add its link in the editor.
- **Where the leads land.** The sequence is created in the academy CRM. If insurance leads are routed to a different company (`config/leadRouting`, key `insurance`), it has to be created there too.

## What the customer welcome assumes

- It is one sequence for every first purchase: a book, a course, a membership or a book sold by hand. The copy names none of them.
- It starts when the `Customer` tag is added. Adding that tag by hand to a contact starts it as well.
- The day 30 note asks for a short account of what changed. It says you will ask before sharing any of it. Keep that promise: there are no case studies yet, and the first ones should be given freely.

## Editing the copy

Edit in CRM > Sequences. Your edits are safe: when the seed script runs again it checks whether the copy is still its own, and leaves any sequence you changed alone. The same goes for the name, what starts it, and a saved template you picked for a step. It never changes whether a sequence is on. For the quiet-lead sequence, the number of days and the tags are also yours once it exists.

Three things to keep when you edit:

- `{{firstName}}` is the only merge field used. A field the contact does not have prints as its own braces.
- Keep the Aligned Wealth statement at the end of every insurance email, and keep product, carrier and price out.
- The speaking emails repeat what /speaking promises: a reply within one business day. If the page changes, change the email.

## Limits to know

- The quiet-lead sequence does not notice a conversation that happened outside the CRM. If you spoke to a lead by phone and logged nothing, the CRM still reads them as quiet. Log the call, or add a note to the card, and they are left alone.
- Its closing note goes out 30 days after the first one unless the lead replied, booked or bought in between. An email you sent them yourself in that time does not cancel it.
- The speaking follow-up on day 4 says "in case my reply did not reach you". It assumes you answered within the business day the first email promised.
- A scorecard sequence email can reach someone you have already spoken to, if the call was not logged. Each one says "if we have already spoken, you are set" or asks nothing that would read badly.

## For developers

- Source of truth: `scripts/seed-followup-sequences.js`. The *Seed follow-up sequences* workflow runs it on a push to `main` that touches it.
- After changing copy: `node scripts/seed-followup-sequences.js --print > docs/crm-followup-sequence-copy.md`.
- Tests: `node tests/followup-sequences.test.cjs`, `node tests/quiet-leads.test.cjs` and `npm run e2e:followup` in `tests/`.
- The quiet-lead rules are pure and live in `functions/quiet-leads.js`. The tick step is `enrollQuietLeads` in `functions/index.js`; `previewQuietLeads` is the callable behind the count button. Each sequence claims its day on its own doc (`quietRun.day`) before enrolling anyone.
- `onlyIfTagged` is a per-sequence flag read by `autoEnroll`, the reverse of `skipIfTagged`. The editor shows it for the quiet-lead trigger only.
- The scorecard trigger is `onScorecardDelivered` in `functions/index.js`.
