# Recruiting pipeline and license renewal reminders

Two things for the licensed side of the business.

1. **A recruiting board** at `/recruiting.html` (CRM > Recruiting). Recruits get their own stages, separate from the buyer stages on a contact. Moving a recruit to a new stage can start that stage's follow-up.
2. **License renewal reminders.** A licensed coach is reminded 60, 30 and 7 days before their A.L.I.G.N. Practitioner License expires, when it expires, and when the renewal window closes.

**Both are off when this ships.** The eight stage sequences are created paused, and renewal reminders stay off until you turn them on. The board itself works from the first day: it only sorts and tracks.

The stage sequence copy is in `docs/crm-recruiting-copy.md`. The same copy is in CRM > Sequences once this is merged, where you can edit it.

## The board

Three tabs, one per team. Each tab has a column per stage and a card per recruit.

| Team | Stages |
|---|---|
| Financial Team | Applied, Interviewed, Pre-licensing, Exam scheduled, Licensed, Field training, Not moving forward |
| Coaching Team | Applied, Interviewed, In certification, Certified, Delivering, Not moving forward |
| Not sorted yet | Applied, Interviewed, Not moving forward |

**Who appears on it.** Anyone the CRM already tags as a recruit, with no work from you:

- Someone who sends the form on /join lands on the team their role points to, at Applied.
- An Indeed applicant lands on "Not sorted yet", at Applied.
- Someone who chose "not sure" on /join lands on "Not sorted yet".

**Recruits who were in the CRM before this change** are not on the board until you place them. The first time you open the board it tells you how many there are and offers one button: "Place them on the board". That files each one at Applied on the team their tags point to, dated from the day they entered the CRM, so someone who has waited a month shows as waiting a month. It sends nothing and starts no sequence. Then triage once: move the ones you have already interviewed, and mark the rest "Not moving forward".

To add anyone else, use "+ Add a contact" on the board or the "Recruiting" field on the contact's page.

**Moving a card.** Drag it by its name to another column, or use the stage list on the card. The same control is on the contact's page. A card that has sat in one stage for 14 days or more is outlined, and the count is at the top of the board.

**Sorting.** On "Not sorted yet", "Sort into a team" moves the recruit to the Financial or Coaching team. Adding a role tag to the contact (`Recruit: 1P Coach` or `Aligned Wealth: Recruit`) does the same thing.

## What a move does

Every move, by hand or automatic:

1. Writes one line on the contact's timeline: "Recruiting: moved to Financial Team: Licensed".
2. Ends the recruiting follow-up for the stage they left. Only recruiting follow-up ends. A recruit who is also a customer keeps their customer emails.
3. Starts the sequence for the new stage, if you have switched that sequence on.

Two exceptions:

- **Not moving forward** ends recruiting follow-up and starts nothing. Nobody who has been closed gets another recruiting email.
- **A bulk change with automations switched off** moves the cards and starts nothing, the same as every other bulk change in the CRM.

## Moves the CRM makes for you

Both are on the coaching team, and both follow the 1P Certified Life Coach program (`1p-clc`), the certification that carries the A.L.I.G.N. Practitioner License.

| When | The contact moves to |
|---|---|
| They buy the certification | Coaching Team: In certification |
| You issue their certification | Coaching Team: Certified |

These moves only go forward. They never move someone off the financial team, and they never reopen a recruit you marked "Not moving forward". If a closed recruit buys the certification, move the card yourself. The Leader Coach course moves nobody.

## The eight stage sequences

All paused. Each starts when a recruit reaches its stage, runs once per recruit, and ends when the recruit moves on.

| Sequence | Starts at | What it does |
|---|---|---|
| Financial Team: After the Interview | Financial Team: Interviewed | Puts the path in writing. Task for you on day 3 to decide. |
| Financial Team: Pre-licensing | Financial Team: Pre-licensing | Sets the expectation for the course. Task for you on day 7 to check on them. A check-in email on day 14. |
| Financial Team: Exam Scheduled | Financial Team: Exam scheduled | A note for exam week. Task for you to put the exam date on your calendar. |
| Financial Team: Licensed | Financial Team: Licensed | Says what comes next. Task for you to pair them with a field trainer. |
| Financial Team: Field Training | Financial Team: Field training | How to get the most from field training. Task for you on day 14 to check with the trainer. |
| Coaching Team: After the Interview | Coaching Team: Interviewed | Names the two ways forward. Task for you on day 3 to decide. |
| Coaching Team: In Certification | Coaching Team: In certification | One note on day 7 on what finishing takes. Task for you on day 30 to check progress. |
| Coaching Team: Certified | Coaching Team: Certified | Points them at what is now live. Task for you to book the delivery-team conversation. |

The exact wording of every step is in `docs/crm-recruiting-copy.md`. Read it there before switching anything on.

### Turning them on

1. Read a sequence's copy in CRM > Sequences.
2. Tick Active and save.

Order does not matter between the eight. Two things to know first:

- **Switching a sequence on does not reach back.** It starts for recruits who reach the stage after you switch it on. A recruit already sitting in that stage is not enrolled.
- **Steps after the first need the automation clock.** See `docs/crm-clock.md`.

### Editing the copy

Edit in CRM > Sequences. When the seed script runs again it checks whether the copy is still its own and leaves any sequence you changed alone. It never changes whether a sequence is on.

Keep the Aligned Wealth disclosure on every financial team email, and keep pay, product and firm names out. Have whoever reviews Aligned Wealth communications read the five financial sequences before they go on.

### Making your own

In CRM > Sequences, the trigger "Recruit reaches a recruiting stage" lets you pick any stage of any team. A sequence built this way behaves like the eight above: it ends when the recruit moves on.

## License renewal reminders

**Off until you turn them on.** The switch is on the certification admin page, in the "License renewal reminders" card. That card also lists every licensed coach, when their license expires, their standing, and who is due a reminder right now.

If anyone is already inside a reminder window when you turn it on, the page tells you how many coaches will be emailed and asks you to confirm.

### What each coach gets

| When | Email subject | Also |
|---|---|---|
| 60 days before expiry | Your A.L.I.G.N. Practitioner License is due for renewal in 60 days | In-app notice, a line on their CRM timeline |
| 30 days before | ...is due for renewal in 30 days | Same |
| 7 days before | ...is due for renewal in 7 days | Same, plus a high-priority task for you |
| The day it expires | Your A.L.I.G.N. Practitioner License has expired | Same, plus a task for you |
| When the renewal window closes | Your A.L.I.G.N. Practitioner License has lapsed | Same, plus a task for you |

Every email states the coach's own numbers: coaching hours approved this license year, continuing education credits approved, and the renewal fee. It links to their coach dashboard, where the renewal is paid.

### The rules

- **One reminder per mark, per license year.** A coach is never sent the same reminder twice. Renewing resets the reminders for the new year.
- **Only the closest mark.** Turn reminders on when a license is 20 days from expiry and that coach gets the 30-day reminder once, not the 60-day one as well.
- **Business hours only.** Reminders go out between 9am and 6pm Central, on the automation clock.
- **A revoked license gets nothing.**
- **A license that lapsed more than 30 days ago gets nothing.** The lapsed notice is for a license that has just lapsed, so turning reminders on does not email coaches who left long ago.

## Limits to know

- **A reminder is attempted once.** If the email fails to send, the coach's timeline says "The reminder email did not go out." and the reminder is not retried. From 7 days out you also have the task, so a failed email does not go unnoticed at the point where it matters.
- **Reminder times are Central.** A coach in another time zone still gets theirs in Central business hours.
- **No way off the board except "Not moving forward".** A contact placed on the board by mistake stays in that column.
- **A closed recruit stays closed.** See "Moves the CRM makes for you".
- **Email and tasks only.** No texts are in the stage sequences or the reminders.

## What to test after merging

1. Open CRM > Recruiting. If it says recruits are waiting to be placed, press "Place them on the board" and confirm they appear at Applied with no new line on their timelines.
2. Move a test contact one column to the right. Their timeline shows the move.
3. Switch on one stage sequence, move a test contact with your own address into that stage, and confirm the email arrives.
4. Open the certification admin page and read the "License renewal reminders" card before turning it on. It shows who would be emailed.

## For developers

- Tracks and stages: `functions/careers.js` (`RECRUIT_TRACKS`), mirrored for the screens in `public/js/recruiting-data.js`. `tests/recruiting.test.cjs` holds the two to the same list.
- A contact's place is three fields: `recruitTrack`, `recruitStage`, and `recruitStageSeen` (the `track:stage` the server last handled). `recruitStageAt` is stamped by the server on every move.
- `followRecruitStage` in `functions/index.js` runs from the contact trigger. It claims a move in a transaction on `recruitStageSeen`, so a trigger delivered twice acts once. It judges by the write that caused it, so clearing a bulk-change flag never starts a sequence.
- Stage sequences use the trigger `recruit_stage` with the value `track:stage`, for example `financial:licensed`.
- A move stops only sequences `isRecruitingSequence` accepts: those started by a recruiting stage or by a recruiting tag.
- "Place them on the board" is `placeExistingRecruits` in `public/js/crm.js`. It writes `recruitStageSeen` along with the stage, which is what tells the server there is nothing to do.
- `advanceRecruit` makes the automatic moves, from `recordCrmPurchase` and `issueCertification`, by the rule in `recruitAdvance`.
- Reminder rule and wording: `functions/cert-core.js` (`licenseReminderDue`, `licenseReminderMessage`). Sender: `sendLicenseReminders` in `functions/index.js`, run as the `licenseReminders` step of the automation clock. The switch is `config/certification.licenseReminders`. What has been sent is kept on the certification as `licenseReminders`, keyed to the expiry date.
- Seed: `node scripts/seed-recruit-stage-sequences.js --dry-run` reports what would change. `--print` writes the copy page. The workflow `seed-recruit-stage-sequences.yml` runs it on merge.
- Tests: `node tests/recruiting.test.cjs`, and `npm run e2e:recruiting` in `tests/` for the emulator run.
