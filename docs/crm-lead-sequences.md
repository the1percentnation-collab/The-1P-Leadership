# Lead and recruit sequences

Eight follow-up sequences that take a new lead or a new recruit to a booked conversation without you remembering to chase them. Four are for the client side, four for the licensed side. Each one starts on a tag the site already writes, so there is nothing to wire up.

**They are all paused.** A paused sequence enrolls nobody and sends nothing. Nothing in this change emails anyone until you switch a sequence on.

The full copy, every email and task in order, is in `docs/crm-lead-sequence-copy.md`. The same copy is in CRM > Sequences once this is merged, where you can edit it.

What happens after these (a delivered scorecard, a speaking request, an insurance inquiry, a new customer, a lead gone quiet) is in `docs/crm-followup-sequences.md`.

## The eight

| Sequence | Starts when | What it does |
|---|---|---|
| Alignment Audit: Request to Booked | Someone sends the Audit form on /corporate | Confirms the request at once with the link to pick a time. A call task for you on day 1. Emails on day 3 and day 7. |
| Alignment Audit: Booked | An Audit lead books a time | A prep email with three questions, and a task for you: choose the module, send the scorecard within 48 hours, set the next step before the call ends. |
| Priority Lead: Assessment to Audit | A leader with a team finishes an assessment | A task for you at once. Emails on day 1, day 4 and day 9 inviting them to the Audit, with one exercise to run with their team. |
| Team Focus Tax: Report to Audit | A leader runs the Focus Tax calculator for their team and asks for the report | A task for you at once. Emails on day 1, day 4 and day 7: what the number is, a one-day tally to check it with the team, and the invitation to the Audit. |
| Recruit: 1P Certified Coach | Someone asks about the coaching team on /join | Replies at once: a call if they are certified, the certification if they are not. Call task on day 1. Emails on day 3 and day 7. |
| Recruit: Financial Team | Someone asks about a financial role on /join | Replies at once with the link to an intro conversation. Call task on day 1. The licensing path on day 3. A last note on day 7. |
| Recruit: Not Sure Yet | Someone on /join did not pick a role | Lays out the two teams. Call task on day 1. One follow-up on day 4. |
| Recruit: Indeed Applicant | The Indeed watcher adds an applicant | Thanks them and asks them to book with their own email and phone. Review task on day 1. Emails on day 3 and day 7. |

## How they hand off

- **A booking ends the chase.** Every sequence except "Alignment Audit: Booked" stops when the contact books an appointment. That one is started by the booking.
- **A reply ends it too.** Nobody is followed up after they answer. The reply has to reach the CRM for this to work: check Reply-to in CRM > Settings > Email.
- **Asking for an Audit replaces the Priority Lead and Team Focus Tax emails.** A leader who has already asked for an Audit is never sent either invitation at all.
- **The Team Focus Tax emails start a day after the report.** The report itself goes out the moment they ask, as it does today. Running the calculator a second time does not restart the emails.
- **The one-time Audit note from My Plan stands down** for anyone the Priority Lead sequence has enrolled, so a leader is not invited by two systems. While that sequence is off, the note works as it does today.
- **The prep email goes to Audit leads only, once.** A recruit who books an intro call on the same calendar does not get it, and neither does an Audit client who books a second meeting later.
- **A role tag moves a recruit onto that role's track.** Add `Recruit: 1P Coach` or `Aligned Wealth: Recruit` to an Indeed applicant or a "not sure" recruit and their general notes stop and the role's sequence starts.
- **Email and tasks only.** No texts are in these sequences.

## Turn them on in this order

Read each one in your own inbox first: open the sequence and press "Send a test to me". The order across every sequence in the CRM, and what to check before any of them goes on, is in `docs/crm-go-live.md`.

1. **Recruit sequences first** (Coach, Financial Team, Not Sure Yet). They depend on nothing else. Read the copy, tick Active, save.
2. **Priority Lead and Team Focus Tax.** They also depend on nothing else.
3. **Alignment Audit: Request to Booked**, after one test booking works. Follow "What to test" in `docs/crm-bookings-purchases.md`: request an Audit with a personal address, book a time with the same address, and confirm the appointment appears on that contact. Until a booking reaches the CRM, this sequence cannot tell that a lead has booked. The two follow-up emails cover that case in their own words ("If you have already booked, you are set"), but the day 1 call task would still appear.
4. **Alignment Audit: Booked**, at the same time as step 3.
5. **Indeed Applicant last, and never before a backfill.** If you run `backfillLast60Days` in the Indeed watcher while this sequence is on, every applicant from the last 60 days gets "Thank you for applying" at once. Run the backfill first, then switch it on.

Each sequence needs the automation clock to send anything after its first step. See `docs/crm-clock.md`.

## Editing the copy

Edit in CRM > Sequences. Your edits are safe: when the seed script runs again it checks whether the copy is still its own, and leaves any sequence you changed alone. The same goes for the name, what starts it, and a saved template you picked for a step: change one and the script keeps yours. It never changes whether a sequence is on.

Three things to keep when you edit:

- `{{firstName}}` is the only merge field used. A field the contact does not have, such as `{{company}}`, prints as its own braces.
- Every email that mentions the financial team ends with the Aligned Wealth disclosure. Keep it on any email you add to those sequences, and keep pay, product and firm names out.
- The Indeed emails name no role and no company, because the sequence cannot see which posting the applicant answered. If every Indeed posting is for one role, say so in the copy.

## The booking link in the Audit emails

The Audit emails link to `/book-a-call?for=audit`. It opens the Audit's own calendar when `auditSchedulerUrl` is set on `config/booking` (see `docs/crm-bookings-purchases.md`), and the general booking page when it is not.

## Starting a sequence on a booking, for one kind of lead

In CRM > Sequences, "Books an appointment" now has an optional field: "Only contacts with this tag". Leave it empty and the sequence starts for everyone who books. Fill it in and it starts only for contacts carrying that tag.

## For developers

- Source of truth: `scripts/seed-lead-sequences.js`. The *Seed lead and recruit sequences* workflow runs it on a push to `main` that touches it.
- After changing copy: `node scripts/seed-lead-sequences.js --print > docs/crm-lead-sequence-copy.md`.
- Tests: `node tests/lead-sequences.test.cjs` and `npm run e2e:lead-sequences` in `tests/`.
- Enrollment rules these rely on live in `autoEnroll` in `functions/index.js`: `trigger.value` on a booking sequence is a tag filter, `oncePerContact` and `skipIfTagged` are per-sequence flags the seed sets.
