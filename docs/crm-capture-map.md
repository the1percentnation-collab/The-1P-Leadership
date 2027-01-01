# Capture map: every way a lead reaches the CRM

Every place on the site where someone hands over a name or an email, what the CRM does with it, and what follows. Use it to answer two questions: "did that person reach the CRM?" and "what happens to them next?"

**Nothing in this step sends anything to a lead.** It records where leads come from, brings class sign-ups into the CRM, and adds one alert to you (an insurance inquiry now rings the bell).

## What changed

1. **Six capture points used to drop the lead's source.** Insurance and financial services, event registrations, product interest, early access, advance reader copies and new member accounts all created a contact, but the dashboard's source report showed them as "Not recorded". They now keep the first touch the same way the main lead forms do.
2. **Class and mastermind sign-ups now reach this CRM properly.** Sign-ups on `/matrix` and `/class` were sent to GoHighLevel, the CRM this portal replaced. Here they appeared only as a plain "Member": no class, no stage, no source. Each one is now a contact tagged with the class and with Interest, Waitlist or Student.
3. **An insurance inquiry is a hot lead.** It already emailed you. It now also rings the bell, sends a push, and sends the text if you have switched that on. The email gained a "Came from" line.
4. **Two public forms could overwrite a contact.** Product interest and early access let anyone who typed a known email replace that contact's name or phone. They now only fill blanks, like every other public form.
5. **Four more public pages remember how a visitor arrived:** `/matrix`, `/class`, `/toolkit` and `/listen`. A visitor who landed there from an ad and then filled in a form elsewhere used to lose the ad's credit.

## The map

"Source kept" means the contact records the campaign, referring site and landing page. "Alert" is what reaches you. "Follow-up" is the sequence that can start, once you switch it on.

### Client side

| Where | Contact source and tags | Source kept | Alert to you | Follow-up |
|---|---|---|---|---|
| `/corporate` Alignment Audit form | Alignment Audit. Tags `Alignment Audit`, `Corporate` | Yes | Email, bell, push, text | Alignment Audit sequences (booked and not booked) |
| `/speaking` | Speaking Request. Tag `Speaking Request` | Yes | Email, bell, push, text | Speaking Request |
| `/contact-us` | Contact Form. Tag `Contact Form` | Yes | Email, bell, push, text | None. You reply in person |
| Assessments | Assessment. A team leader is tagged `Priority Lead` | Yes | Email. Priority Lead also rings the bell | Priority Lead |
| `/focus-tax-calculator` | Focus Tax Calculator. Team mode adds `Corporate`, `Focus Tax: Team` | Yes | Email. Team mode also rings the bell | Team Focus Tax: Report to Audit |
| `/book-a-call` (Zoom booking) | Booking Page. The appointment lands on the contact | No. Zoom does not pass it | The calendar invite | Stops any chase sequence |
| `/financial-services` insurance | Financial Services. Tags `Insurance`, `Aligned Wealth: Client` | **Yes, new** | Email, **now also bell, push, text** | Insurance Inquiry |
| `/financial-services` bookkeeping | Financial Services. Tag `Bookkeeping`. Goes to the partner firm's CRM when routing is set | **Yes, new** | None | None |
| `/financial-services` investments waitlist | Financial Services. Tag `Investments Waitlist` | **Yes, new** | None | None |
| `/matrix`, `/class` sign-up | **Class Signup. Tags `Class: name`, then `Class Interest`, `Class Waitlist` or `Class Student`. New** | **Yes, new** | Bell and push: on the sign-up, and again when they join the waitlist or pay | None yet. The class sends its own emails |
| `/webinar` | Webinar. Tag `Webinar Signup` | Yes | Email | None |
| `/events` registration | Event. Tag is the event's title | **Yes, new** | None | None |
| `/upcoming` product interest | Product Interest. Tag `Interest: name` | **Yes, new** | None | The launch email when the product opens |
| `/upcoming` early access | Early Access. Tag `Early Access` | **Yes, new** | None | None |
| `/arc` advance reader copy | ARC Reader. Tags `ARC Reader`, `Book Reader` | **Yes, new** | Email | None |
| `/book-bonus` | Book Bonus. Tags `Book Bonus`, `Book Reader` | Yes | Email | None |
| `/read` chapter preview | Chapter Preview. Finishing adds `Preview Finished` | Yes | Email | None |
| `/goal-planning` | Goal Planner. Tag `Goal Planner` | Yes | Email | None |
| Newsletter boxes | Newsletter. Tag `Newsletter` | Yes | Email | None |
| Beta tester form | Beta Tester. Tag `Beta Tester` | Yes | Email | None |
| New member account | Member Signup. Tag `Member` | **Yes, new**, sent with the onboarding form | Bell and push | The portal's welcome email |
| A purchase | Purchase. The buyer's contact gains `Customer` | Only if they sent a form first | Bell and push on a first purchase | New Customer |

### Licensed side

| Where | Contact source and tags | Source kept | Alert to you | Follow-up |
|---|---|---|---|---|
| `/join` coach, financial team or not sure | Join the Team. Tags `Recruiting` plus the role | Yes | Email | The three recruit tracks, then the stage sequences |
| `/be-the-one` agent training | Agent Training. Tag `Agent Training`, plus `Agent Training VIP` and `Customer` for a paid seat. Asking to talk adds `Recruiting` and `Recruit: Life Insurance`, plus `Aligned Wealth: Recruit` when they are not licensed yet | Yes | Email. A VIP purchase also rings the bell | The training's own emails (`docs/agent-training.md`). The financial team track for a recruit who is not licensed |
| Indeed applicants | Indeed. Tags `Indeed applicant`, `Recruiting` | No. The source reads Indeed | None | Indeed Applicant |
| Recruiting board stages | Set by you on the board | Not applicable | None | One sequence per stage |
| License renewal | The coach's own record | Not applicable | A task at 7 days | Renewal reminders, off until you turn them on |

## Class sign-ups in the CRM

When someone signs up on `/matrix` or `/class`:

- They become **one** contact, shared with the member account the class creates for them. The contact's source reads "Class Signup".
- Tags: `Class: The Social Media Matrix` (the class's name), plus `Class Interest` or `Class Waitlist`. When they pay, `Class Student` is added.
- The campaign on the link they clicked becomes the first touch, so class ads appear in the dashboard's source report next to everything else.
- The timeline gets one line for the sign-up and one for the enrolment. Each is written once however many times the class record changes.
- If they unsubscribe from the class emails, the CRM marks them as opted out of email too.
- A sign-up typed with an address the CRM already knows adds tags to that contact. It never replaces the name or phone you have.

The class still sends its own welcome and reminder emails. This adds no email and no text to the person.

### Bring in the sign-ups you already have

New sign-ups arrive on their own. For the ones from before this change:

1. Open **CRM > Settings** and find the **Class sign-ups** card.
2. Press **Count them**. It reports how many sign-ups exist and how many would be added or updated. Nothing changes.
3. Press **Bring them in**. It is safe to run twice: nothing is duplicated. It starts no sequence: a sequence you have running for a class tag follows new sign-ups, not the ones brought in here.

### Start follow-up from a class tag

`Class Interest`, `Class Waitlist` and `Class Student` are ordinary tags. To follow up with people who signed up and never paid, create a sequence in **CRM > Sequences** that starts when the tag `Class Interest` is added, and set it to stop on purchase. None is created for you: the class already emails these people, and a second voice should be your decision.

## Sign-up notifications

Three events ring the bell in the portal and send a push to the academy CRM's admins. Each row opens the person's contact page.

| Bell row | When |
|---|---|
| **New member: name** | A member account is created, by sign-up, Google sign-in or a company invite |
| **Class sign-up: name**, with the class underneath | A class or mastermind sign-up arrives |
| **Class waitlist** and **Class student** | The same person joins the waitlist, or pays |
| **New customer: name**, with what they bought and the amount | A first paid order |

- **Bell and push only.** No email and no text. Those stay for hot leads.
- **One row per person and event.** A trigger that fires twice rings once.
- **A class sign-up rings once, by its class.** The member account the class creates does not ring a second "New member".
- **Only a first purchase rings.** A repeat order, a free or comped order, and a book you sold by hand do not.
- **Bringing in earlier class sign-ups rings nothing.**
- **Pushes stop at 30 an hour.** The bell still records every one.
- A push arrives only on a device where you have allowed notifications from the portal.

## What to test after merging

1. Send the insurance form on `/financial-services` from a tagged link, such as `the1pnation.com/financial-services?utm_source=test&utm_medium=email&utm_campaign=capture-check`. Check three places: the email you receive has a "Came from" line, the bell shows "Insurance inquiry", and the contact's page shows "First arrived from".
2. In **CRM > Settings**, press **Count them** on the Class sign-ups card and compare the number with the Class Console's Signup Sheet.
3. Press **Bring them in**, then open one class contact and confirm the class tag and the stage tag.
4. Open the dashboard's source report. Class sign-ups with a tagged link should appear under their channel. Older ones without a tagged link stay "Not recorded" or "Direct".

## Limits to know

- **Class sign-ups also still go to GoHighLevel.** That is set in the class site's own code, which lives in a second repository. This step does not change it. If GoHighLevel is retired, that push should be switched off there.
- **A class student is not tagged `Customer` and their stage is not changed.** The class takes payment through its own checkout, which this CRM does not see as a sale. Tagging them `Customer` would start the New Customer welcome sequence once that is on, on top of the class's own emails. Say if you want that.
- **Zoom bookings carry no source.** A stranger who books on `/book-a-call` without sending a form first shows as "Not recorded".
- **A buyer who never sent a form has no first touch.** Someone who goes from an ad straight to checkout is counted as a customer with no channel.
- **A new member's source is recorded when they finish the onboarding form**, not at the moment the account is created. A member who abandons onboarding has none.
- **The first touch needs the same browser tab.** Without the cookie banner accepted, the source is remembered for the visit only.

## For developers

- `functions/capture-core.js`: the pure rules for a class sign-up (ready check, stage, tags, name, attribution shape, timeline ids).
- `functions/index.js`: `mirrorClassSignup`, the `onClassSignupWritten` trigger on `classes/{slug}/signups/{id}`, and the `syncClassSignupsToCrm` callable. The trigger acts only on the class backend's second write (the one that carries `portalCreated`), so the member contact made by `onUserCreated` and the mirror are the same contact. It reads the sign-up and never writes to it.
- The other capture points (`registerServiceInterest`, `registerForEvent`, `registerProductInterest`, `joinEarlyAccess`, `requestArcLink`, `claimArcCopy`, `submitOnboarding`) clean `data.attribution` with `cleanAttribution` and store it with `recordFirstTouch`.
- `public/js/lead-submit.js`: `withArrival(payload)` and `leadSent(kind)` for pages that call their own callable.
- Tests: `tests/capture-coverage.test.cjs` (unit, plus a guard that fails when a callable writes a contact and drops the arrival, or a public page omits the arrival script) and `tests/capture-e2e.test.mjs` (`npm run e2e:capture` in `tests/`).
- The class backend is the `classes` Cloud Functions codebase in the `the1pnation-site` repository. Its sign-up record holds `firstName`, `lastName`, `email`, `phone`, `stage`, `utm`, `referrer`, `landingPath`, `portalUid` and `unsubscribed`.
