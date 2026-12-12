# Going live with the CRM automations

Everything built in the CRM work ships switched off: 21 sequences are paused, license reminders are off, and the hot lead text is off. This page is the one place that says what to check, how to read a sequence before it sends, and the order to switch things on. It also covers the three tools added for that job.

## Three tools on CRM > Sequences

### Go-live check

A card under the clock line. It is open when something needs fixing and closed when nothing does.

| Line | What it checks | If it says "fix first" |
|---|---|---|
| Automation clock | The clock ran in the last 30 minutes, and its last run was clean | Follow `docs/crm-clock.md`. Until it runs, only the first step of a sequence sends. |
| Email sending | The email provider is set up | No sequence email can go out. This is a deploy setting, not a CRM setting. |
| Where replies go | A Reply-to is saved in CRM > Settings > Email | Save one. Without it, a reply goes to your login address, and if the CRM cannot see that inbox the reply will not show on the contact or stop the sequence. |
| Google Calendar | The CRM is connected to your calendar | Connect it in CRM > Settings > Google Calendar. Without it, a booked call does not stop a sequence. |
| Texts | Texting is set up | Shown only when a sequence has a text step. The seeded sequences have none. |
| Sequences | How many are on | A count, never a problem. |

The check reads settings. It changes nothing, and it never shows a key or a token.

### Send a test to me

Open any sequence and press **Send a test to me**. Every email in the saved version arrives in your own inbox, in order, within a minute.

- The subject starts with `[TEST 2 of 4 · Day 3]`, so you can see where each one sits in the sequence.
- A line above the copy says what a real recipient gets and when.
- `{{firstName}}` is filled with your own first name.
- A text step arrives as an email showing the text. No text message is sent.
- Task steps are not sent. The page tells you how many there are.
- It works while the sequence is paused. Nobody is enrolled, no task is created, and nothing is added to any contact.
- It sends the saved version. Save your edits first.
- The real email carries an unsubscribe link at the bottom. The test does not, because there is no recipient to unsubscribe.

You can send 10 tests an hour.

### Results on every sequence

Each sequence in the list now reads, for example, `12 started · 4 in progress · 3 replied · 2 booked · 1 bought`. Open the sequence for the rest: how many finished every step without answering, how many stopped for another reason, and the response rate.

- **Replied** counts a reply by email or text and an inbound call.
- **Booked** and **bought** count the sequences a booking or a purchase stopped.
- **Response rate** is the share who replied, booked or bought, among people whose run is over. It appears after 5 runs are over, because a rate from two people means nothing.
- A reply only counts if it reaches the CRM. That is the "Where replies go" line above.

## One more sequence

**Team Focus Tax: Report to Audit** is the last sequence from the original review. It starts when a leader runs the Focus Tax calculator for their team and asks for the report. The report goes out at once, as it does today. The sequence adds a task for you the same moment, then emails on day 1, 4 and 7: what the number is, a one-day tally to check it with the team, and the invitation to the Alignment Audit. The copy is in `docs/crm-lead-sequence-copy.md`. It is paused like the rest.

Team Focus Tax leads are also in the audience of the quiet-lead sequence now.

## From merge to live, in order

Do these once, top to bottom. Each step names the page with the detail.

1. **Merge, then install the clock.** `docs/crm-clock.md`, about five minutes. Open CRM > Sequences and confirm the Go-live check shows the clock running.
2. **Clear the Go-live check.** Save a Reply-to and connect Google Calendar if either line says "fix first".
3. **Prove one booking reaches the CRM.** `docs/crm-bookings-purchases.md`, "What to test".
4. **Read each sequence in your inbox.** Open it, press "Send a test to me", read it on your phone. Edit in the editor, save, and test again if you change anything. Have whoever reviews Aligned Wealth communications read the financial and insurance sequences the same way: forward them the test emails.
5. **Switch sequences on in this order.** One group at a time, and watch the results line for a few days before the next.
   1. Speaking Request, Priority Lead and Team Focus Tax. They depend on nothing else.
   2. The two Alignment Audit sequences, once step 3 has passed.
   3. After the Scorecard, once you have delivered one test scorecard and seen the `Scorecard Delivered` tag.
   4. The recruit tracks, then the recruiting stage sequences (`docs/crm-recruiting.md`).
   5. New Customer.
   6. The financial and insurance sequences, after their review.
   7. Indeed Applicant, never before a backfill (`docs/crm-lead-sequences.md`).
   8. Quiet Lead last. Press "Count who qualifies today" first.
6. **Then the switches that are not sequences.** License renewal reminders (`docs/crm-recruiting.md`), the hot lead text and the Meta Pixel (`docs/crm-attribution.md`).
7. **Bring in the class sign-ups you already have.** CRM > Settings > Class sign-ups: press Count them, then Bring them in. Nobody is contacted. `docs/crm-capture-map.md` lists every way a lead reaches the CRM and what follows each one.

## What to watch once sequences are on

- **The Go-live check stays closed.** If it opens, something a running sequence depends on has stopped.
- **The results line moves.** A sequence with many started and nobody replied after two weeks needs different copy, or a different audience.
- **"Finished without answering" is your follow-up list.** Those people read several emails and did not respond. The quiet-lead sequence picks them up after 30 days of silence.

## Limits worth knowing

- Results are counted from every enrollment the CRM holds. A sequence you delete keeps no results.
- A sequence stopped by hand, by another sequence taking over, or by an opt-out counts as "stopped for another reason", not as a response.
- The test fills `{{firstName}}` from your account. Other merge fields that a real contact would have, such as a phone number, may print empty in the test.
- The Go-live check cannot tell whether the Reply-to address is one the CRM receives. It only checks that one is saved. `docs/email-setup.md` covers the inbox.

## For developers

- `functions/sequence-golive.js`: pure rules for the test send (what is sent, the subject and note on each copy) and for the readiness facts. `tests/sequence-golive.test.cjs`.
- `sendSequenceTest` and `getSequenceReadiness` in `functions/index.js`: admin-only callables. The first sends only to the caller's own address and writes nothing. The second reads only.
- `public/js/sequence-results-core.js`: pure arithmetic for results and the go-live list. `tests/sequence-results.test.mjs`.
- `tests/golive-e2e.test.mjs` runs both callables and the Team Focus Tax sequence on the emulators: `npm run e2e:golive` in `tests/`.
