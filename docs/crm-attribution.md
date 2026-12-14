# Lead sources, hot lead alerts and the pipeline digest

Three things that tell you where leads come from and get you to the hot ones faster.

1. **Every lead records how it found you.** The campaign on the link they clicked, the site that sent them and the page they landed on are saved on the contact, once, the first time they send any form.
2. **The dashboard report follows leads through.** For each form, channel or campaign: how many leads, how many booked a call, how many became customers, and what they paid. It counts what the CRM records on its own, so nothing depends on moving a stage by hand.
3. **Hot leads reach you fast, and Monday's digest covers the pipeline.** A hot lead rings the portal bell and sends a push. A text to your phone is available and off until you switch it on.

**Nothing new is sent to a lead by any of this.** The only new message is the optional text to you.

## What is recorded

When someone arrives on the site, their browser notes four things:

| Recorded | Example |
|---|---|
| The campaign tags on the link | `utm_source=meta`, `utm_medium=paid`, `utm_campaign=spring-audit` |
| Whether the link was an ad click | Facebook or Google. The click id itself is not kept |
| The site that sent them | `linkedin.com` |
| The page they landed on | `/corporate` |

Nothing about the person is recorded until they send a form. When they do, the form sends those four things with it, the server cleans them, and the contact gets a **first touch**: a channel in plain words plus the details.

| Channel | What puts a lead there |
|---|---|
| Paid social | A link tagged `utm_medium=paid` (or `cpc`, `ads`) from Meta, Instagram, LinkedIn, TikTok or X, or any Facebook ad click |
| Paid search | A paid link or ad click from Google or Bing |
| Paid ad | Any other paid placement, such as a sponsorship |
| Organic social | An untagged or unpaid link from a social site |
| Organic search | Arrived from a search engine |
| Email | A link tagged `utm_medium=email`, such as a campaign or sequence email |
| Job board | Indeed, ZipRecruiter or Glassdoor |
| Referral | Any other site linked to you |
| Campaign link | A tagged link that fits none of the above, such as a podcast or a QR code |
| On-site prompt | The assessment prompt on your own pages. It did not bring them to the site |
| Direct | Typed the address, used a bookmark, or the source was hidden |

The first touch is written once and never replaced. If someone clicks an ad in March and sends a second form from an email in June, the ad keeps the credit. Later campaigns still add a `Campaign: name` tag to the contact, so you can see every campaign that touched them.

**Which forms record it.** Every public form and sign-up on the site. The full list, with what each one tags and what follows, is in `docs/crm-capture-map.md`.

**Where you see it:**

- On the contact's page, under Source details: "First arrived from".
- In the email you get for each new lead: a "Came from" line.
- On the dashboard report and in Monday's digest.

**Contacts from before this change** show as "Not recorded" in the channel view. The CRM never guesses. An older contact gets a first touch only if they send a form that arrived from a real source.

**How long the browser remembers.** For the visit, always. For 90 days, only if the visitor accepted cookies on the consent banner. That is what lets someone who clicked an ad on Monday and returned on Thursday still count for the ad. Someone who declines is counted by how they arrived on the visit when they sent the form.

## Tag every link you control

The report is only as good as the links. Use the same three tags on every link you post or pay for:

```
https://the1pnation.com/corporate?utm_source=meta&utm_medium=paid&utm_campaign=spring-audit
https://the1pnation.com/speaking?utm_source=linkedin&utm_medium=social&utm_campaign=keynote-post
https://the1pnation.com/corporate?utm_source=newsletter&utm_medium=email&utm_campaign=december
https://the1pnation.com/join?utm_source=indeed&utm_medium=jobboard&utm_campaign=coach-hiring
```

- `utm_source` is where the link lives: `meta`, `linkedin`, `google`, `newsletter`, `indeed`, a podcast name.
- `utm_medium` is the kind of link: `paid` for anything you pay for, `social` for a post, `email` for email.
- `utm_campaign` is your name for the push. Keep it short, lower case, with hyphens. It becomes a row in the Campaign view and a tag on the contact.

The links in `docs/campaigns/team-assessment-ads.md` already follow this.

## The dashboard report

CRM > Dashboard > "Where leads come from". Two pickers:

- **Group by:** Form or list (the form they filled in), How they found you (the channel), or Campaign.
- **Arrived:** Last 30 days, 90 days, 12 months, or all time.

| Column | What it counts |
|---|---|
| Leads | Contacts who arrived in the period |
| Booked a call | Of those, anyone with an appointment that was not cancelled |
| Customers | Of those, anyone with a recorded purchase, the Customer stage, or a deal marked won |
| Revenue | Recorded purchases or deals marked won, whichever is larger for each person, so one sale is never counted twice |

The report follows the lead. A lead who arrived in March and bought in June counts as March's revenue, because the question is which source produced the customer.

The Campaign view lists only leads whose link named a campaign.

## Hot lead alerts

A hot lead is a request for a conversation:

- an Alignment Audit request
- a speaking request
- a contact form message
- an insurance inquiry
- a Focus Tax report run for a team
- a Priority Lead from an assessment

Each one already emailed you. Now it also rings the bell in the portal and sends a push to your phone if the app is installed there. The alert links straight to the contact.

**The text is off until you turn it on.**

1. Open CRM > Settings > Hot lead alerts.
2. Enter your mobile number. A US number can be typed without the +1.
3. Press "Send a test text". It saves the number and sends one test to it.
4. When the test arrives, tick "Text me when a hot lead comes in" and press Save alerts.

Texts hold during the quiet hours set in CRM > Settings > Calling (9pm to 8am Central unless you changed them). A hot lead that arrives overnight still emails you and rings the bell; it does not text you in the morning.

One number receives the text. Downloads, webinar signups, newsletter signups and job applications never text you.

## Monday's digest

The weekly digest email now opens with a pipeline section, above the member numbers:

- New leads for the week, by form and by channel
- Hot leads by name
- Calls on the calendar for the next 7 days, and how many were booked last week
- Who bought
- Recruits in progress on each team, and anyone who has sat in one stage for 14 days or more
- Overdue tasks, with the oldest one named

The subject line carries the headline numbers, so you can read the week without opening it. If one part cannot be read, the digest says which and sends the rest.

## Turning on the Meta pixel

The pixel lets Meta see which ad clicks became leads, so your campaigns can optimize for leads and not clicks. It is still off: the Pixel ID is blank.

What is already in place:

- Every lead form reports a `Lead` event to the pixel once the lead is saved. Assessments already did.
- The consent banner now appears on every page with a lead form, so a visitor can accept on the page the ad sends them to. The pixel loads only for visitors who accept.
- Google Analytics receives `generate_lead` with the form's name for every lead.

To turn it on, paste your Pixel ID into `META_PIXEL_ID` at the top of `public/js/consent-banner.js` and deploy. Then in Meta Events Manager, confirm a `Lead` event arrives after a test form, and set your campaigns to optimize for Leads.

Turning the pixel on changes what you share with Meta. Check that the privacy page says so before you do.

## What to test after merging

1. Open `https://the1pnation.com/corporate?utm_source=test&utm_medium=paid&utm_campaign=source-test` in a private window and send the Audit form with a test email.
2. In the email you receive, look for "Came from: Paid ad · test / source-test · landed on /corporate".
3. Open the contact. "First arrived from" shows the same. The bell shows "Alignment Audit request".
4. On the dashboard report, choose Campaign. `source-test` has one lead.
5. Delete the test contact.

## Limits to know

- A visitor who blocks storage, or arrives through an app that hides the referring site, is recorded as Direct.
- The first touch belongs to the browser. Someone who clicks an ad on their phone and sends the form from a laptop is recorded by how the laptop arrived.
- Leads added by hand, by import, by Indeed, by text or by an inbound call have no first touch. Use the Source field for those, as before.
- Booked a call counts appointments in the CRM. A Zoom booking counts once it reaches the CRM calendar (see `docs/crm-bookings-purchases.md`).
- The hot lead text is sent once, when the lead arrives. If texting is down or it is quiet hours, there is no retry: the email and the bell are the record.
- One text per lead and request type in six hours, and six texts an hour in all. A lead who sends the form three times texts you once; a burst of form spam cannot fill your phone. Every one still rings the bell.
- Coming back to the site from checkout, a Google or Apple sign-in, or the Zoom scheduler is not counted as a referral from that site.
- A visitor who declined cookies is not reported to Google Analytics as a lead. The CRM still records the lead and its source.
