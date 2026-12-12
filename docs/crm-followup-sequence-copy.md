# Follow-up sequences: the copy

Generated from `scripts/seed-followup-sequences.js` by `node scripts/seed-followup-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.

All five are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How they work and the order to turn them on: `docs/crm-followup-sequences.md`.

`{{firstName}}` is replaced with the contact's first name when a step runs. In the quiet-lead sequence, "Day 0" is the day the lead reaches 30 days of silence.

## Client side

### Alignment Audit: After the Scorecard

The scorecard has been sent. Keeps the recommended next step in front of the leader for two weeks and puts the walkthrough call on your list.

- **Starts when:** the tag `Scorecard Delivered` is added
- **Ends early on a reply, a booking or a purchase**
- Starting it ends any other sequence the contact is in.
- Runs once per contact, ever.

**1. Right away · Task for you**

> Scorecard sent to {{firstName}}: call within 2 days to walk through it and put the next step on a calendar.

**2. Day 2 · Email · Subject: Your scorecard: one question**

> {{firstName}},
>
> Your Alignment Scorecard has been with you for a couple of days. I would rather hear what you saw in it than assume.
>
> One question: which finding did your team recognize first?
>
> The scorecard ends with a recommended next step. It is one step, chosen for what surfaced in your session. If you want to talk it through, twenty minutes is enough:
> https://the1pnation.com/book-a-call
>
> If we have already spoken about it, you are set.
>
> Anthony Brown Sr.
> The One Percent

**3. Day 7 · Email · Subject: Keeping the scorecard in use**

> {{firstName}},
>
> A scorecard is most useful while the session is still fresh. After a few weeks it tends to become a page people remember agreeing with.
>
> Three ways to keep it in use. None of them need me.
>
> 1. Share the page with the people who were on the call and ask one question: what did this get wrong?
> 2. Take the lowest score and name one owner for it.
> 3. Put a date on the calendar, 30 days out, to score that one area again.
>
> If you want help with the step the scorecard recommends, I am glad to map it with you:
> https://the1pnation.com/book-a-call
>
> Anthony

**4. Day 14 · Email · Subject: Closing the loop on your Alignment Audit**

> {{firstName}},
>
> This is my last note about your Alignment Audit.
>
> The scorecard is yours to use, with or without me. If the recommended step is not right for this quarter, no reply is needed.
>
> If it is right and timing is the only question, reply with the month that works and I will pick it up then.
>
> If you would like to talk it through now:
> https://the1pnation.com/book-a-call
>
> Anthony

### Speaking Request: Received to Conversation

Someone asked to book you to speak. Confirms the request, puts the one-business-day reply on your list, and follows up until there is a conversation.

- **Starts when:** the tag `Speaking Request` is added
- **Ends early on a reply, a booking or a purchase**

**1. Right away · Email · Subject: Your speaking request is in**

> {{firstName}},
>
> Your speaking request is in. Thank you for thinking of me for your room.
>
> You will hear from me within one business day with availability for your date and a recommendation for the format: keynote, workshop or retreat.
>
> Two things help me recommend well, if they were not in your request:
>
> 1. Who will be in the room, and roughly how many.
> 2. The one thing you want them doing differently the week after.
>
> Reply to this note with either one. If it is easier to talk, pick a time here:
> https://the1pnation.com/book-a-call
>
> Anthony Brown Sr.
> The One Percent

**2. Right away · Task for you**

> Speaking request from {{firstName}}: reply with availability and a recommendation within one business day.

**3. Day 4 · Email · Subject: Your date and your room**

> {{firstName}},
>
> A short follow-up on your speaking request, in case my reply with availability did not reach you.
>
> A date is held once we have talked through the room and the outcome you want from it. Twenty minutes is enough:
> https://the1pnation.com/book-a-call
>
> If we have already spoken, you are set.
>
> Anthony

**4. Day 8 · Email · Subject: A way to aim the talk**

> {{firstName}},
>
> One idea, whether or not we work together.
>
> A talk lands when it is aimed at one thing the room already feels. The clearest way I know to find that one thing is the Alignment Audit: a 45-minute session on Zoom with you or your team, followed within 48 hours by a one-page Alignment Scorecard that names where the team is misaligned.
>
> It can run before the event, so the talk speaks to what surfaced, or on its own. It is not a sales call, and the scorecard is yours either way.
>
> You can ask for one here:
> https://the1pnation.com/corporate#audit
>
> Anthony

**5. Day 14 · Email · Subject: Should I keep your speaking request open?**

> {{firstName}},
>
> This is my last note about your speaking request.
>
> If the event has moved or the plan has changed, no reply is needed. Your request stays on file.
>
> If the date is still open and you want to talk it through:
> https://the1pnation.com/book-a-call
>
> If something is in the way, such as budget approval, a committee or a date that is not set yet, reply and tell me. I will work around it.
>
> Anthony

### New Customer: Welcome and Day 30

A first purchase. Helps the buyer use what they bought, then on day 30 asks what changed and who else should know about it.

- **Starts when:** the tag `Customer` is added
- **Ends early on a reply**
- Runs once per contact, ever.
- Skips anyone tagged `Recruiting`, `Recruit: 1P Coach`, `Recruit: Life Insurance`, `Recruit: Securities`, `Recruit: Not Sure`, `Aligned Wealth: Recruit`, `Indeed applicant`.

**1. Day 1 · Email · Subject: A way to use what you bought**

> {{firstName}},
>
> Thank you for your order. I want it to be useful to you, not just owned.
>
> Whatever you picked up, a book, a course or a membership, the same rule applies. Do not try to take in all of it. Find the one idea that describes where you are right now and act on it this week. One percent better, on purpose, is the whole method.
>
> Everything you have access to is in your account:
> https://the1pnation.com/dashboard
>
> If something is not working, a login, a download or an order, reply to this note and I will get it sorted.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 7 · Email · Subject: One week in**

> {{firstName}},
>
> A week in, one question: which idea have you used so far?
>
> If the answer is none yet, that is common and it is not a failure. Pick the shortest section, give it fifteen minutes today, and write down one thing you will do differently tomorrow.
>
> Your account is here:
> https://the1pnation.com/dashboard
>
> Reply and tell me what you are working on. It shows me what to build next.
>
> Anthony

**3. Day 30 · Email · Subject: Thirty days in: two requests**

> {{firstName}},
>
> It has been about a month. If what you bought has been useful, I have two requests. Both are optional.
>
> 1. Tell me what changed. Two or three sentences in a reply is enough. I will ask before sharing any of it.
>
> 2. If one person came to mind while you were working through it, forward them this note. An introduction from you carries more than anything I could say about my own work.
>
> If you lead a team, there is one more thing worth knowing about. The Alignment Audit is a 45-minute session on Zoom that ends with a one-page Alignment Scorecard naming where the team is misaligned. You can ask for one here:
> https://the1pnation.com/corporate#audit
>
> Anthony

**4. Day 30 · Task for you**

> {{firstName}} is 30 days in as a customer: check for a reply to the day 30 note and thank them yourself for any story or introduction.

### Quiet Lead: 30 and 60 Days

A lead nobody has reached, and who has not reached you, for 30 days. One honest question, a closing note 30 days later, then a decision for you.

- **Starts when:** a lead tagged `Alignment Audit`, `Priority Lead`, `Focus Tax: Team`, `Speaking Request` has had no email, text, call or meeting in either direction for 30 days
- **Ends early on a reply, a booking or a purchase**
- Runs once per contact, ever.

**1. Right away · Email · Subject: Still on your list?**

> {{firstName}},
>
> It has been about a month since we were last in touch. I have not heard back, and I read that as timing, not as a no.
>
> One question, and a one-word reply is enough: is this still on your list for this quarter?
>
> If yes, pick a time and we will take it from where we left off:
> https://the1pnation.com/book-a-call
>
> If not now, tell me the month to check back and I will wait until then.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 30 · Email · Subject: Closing the loop**

> {{firstName}},
>
> This is my last note for now.
>
> I do not want to keep writing to someone whose priorities have moved, so I am closing the loop on my side. Nothing is needed from you.
>
> If the question comes back up, the Alignment Audit is still where I would start: 45 minutes on Zoom, and a one-page Alignment Scorecard within 48 hours.
> https://the1pnation.com/corporate#audit
>
> I am glad to pick this back up whenever the time is right.
>
> Anthony

**3. Day 30 · Task for you**

> {{firstName}} has been quiet for 60 days and has the closing note. Decide: move to Lost, or keep for a later campaign.

## Aligned Wealth

### Aligned Wealth: Insurance Inquiry

Someone asked for an insurance conversation and agreed to be contacted. Confirms the request, puts two calls on your list, and helps them prepare.

- **Starts when:** the tag `Insurance` is added, and the contact carries `Opt-In: Calls/SMS/Email`
- **Ends early on a reply, a booking or a purchase**

**1. Right away · Email · Subject: Your insurance request**

> {{firstName}},
>
> Your request is in. Thank you for sending it.
>
> Here is what happens next. I will reach out to set up a conversation. It takes about thirty minutes, by phone or on Zoom. We talk about what you want to protect, what you already have in place, and what a sensible budget looks like. You will not be asked to decide anything on that call.
>
> If you would rather choose the time yourself, reply with two or three times that suit you and I will confirm one.
>
> Anthony Brown Sr.
> Licensed Financial Services Professional
> Aligned Wealth
>
> Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation. Products and availability vary by state. Asking for a conversation is not an application for coverage, and nothing in this email is tax, legal or investment advice.

**2. Right away · Task for you**

> Call {{firstName}}: asked for an insurance conversation (Aligned Wealth client). Set a time to talk.

**3. Day 2 · Email · Subject: Three questions before we talk**

> {{firstName}},
>
> A conversation about coverage goes better when you have thought about three questions first. There is nothing to write up.
>
> 1. Who relies on your income, and for how long would they need it replaced?
> 2. What would have to be paid if you were not here to pay it: a mortgage, debts, school, a business obligation?
> 3. What do you already have, through work or on your own, and when did you last look at it?
>
> Rough answers are enough. The point of the conversation is to see whether there is a gap, and how large it is, before anyone talks about a product.
>
> Reply with two or three times that suit you this week and I will confirm one.
>
> Anthony
> Aligned Wealth
>
> Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation. Products and availability vary by state. Asking for a conversation is not an application for coverage, and nothing in this email is tax, legal or investment advice.

**4. Day 5 · Task for you**

> Second call to {{firstName}} about their insurance request. No conversation is on the calendar yet.

**5. Day 7 · Email · Subject: Should I keep your request open?**

> {{firstName}},
>
> This is my last note about your insurance request.
>
> If the timing has changed, no reply is needed. Your request stays on file and you can pick it back up whenever you are ready.
>
> If you still want the conversation, reply with a time that works and I will confirm it.
>
> Anthony
> Aligned Wealth
>
> Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation. Products and availability vary by state. Asking for a conversation is not an application for coverage, and nothing in this email is tax, legal or investment advice.
