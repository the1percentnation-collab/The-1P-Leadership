# Lead and recruit sequences: the copy

Generated from `scripts/seed-lead-sequences.js` by `node scripts/seed-lead-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.

All eight are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How they work and the order to turn them on: `docs/crm-lead-sequences.md`.

`{{firstName}}` is replaced with the contact's first name when a step runs.

## Client side

### Alignment Audit: Request to Booked

Someone asked for an Alignment Audit on /corporate and has not picked a time. Gets them onto the calendar.

- **Starts when:** The tag `Alignment Audit` is added
- **Ends early when they reply, they book or they buy.**
- Starting it ends any other sequence the contact is in.

**1. Right away · Email · Subject: Your Alignment Audit: pick your time**

> {{firstName}},
>
> Your Alignment Audit request is in. Thank you for sending it.
>
> Here is what happens next. You pick a 45-minute time on Zoom, with your whole team or one-on-one. I choose one module for your field and the problem you named, and we work through it together. Within 48 hours of the session you receive a one-page Alignment Scorecard that names, in writing, where your team is misaligned.
>
> Pick your time here:
> https://the1pnation.com/book-a-call?for=audit
>
> Use the same email you sent the request from, so your request and your session stay together.
>
> If you chose a time right after you sent the form, you are set. The Zoom link is already in your inbox and you can ignore this note.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 1 · Task for you**

> Call {{firstName}}: asked for an Alignment Audit yesterday and has not booked a time.

**3. Day 3 · Email · Subject: What the 45 minutes covers**

> {{firstName}},
>
> A short note on what the Alignment Audit is, so you know what you are saying yes to.
>
> It is structured and timed. It is not a sales call, and it is not an open-ended discovery chat.
>
> Twenty minutes of teaching: one module, chosen for your field and the problem you named.
> Fifteen minutes of live diagnostic, with the people on the call. Not a survey sent around afterward.
> Ten minutes on what surfaced, presented back while everyone is still there.
>
> Within 48 hours of the session you have the one-page Alignment Scorecard. Whether we ever work together is a separate conversation, and the scorecard is yours either way.
>
> Times are here:
> https://the1pnation.com/book-a-call?for=audit
>
> If you have already booked, you are set.
>
> Anthony

**4. Day 7 · Email · Subject: Should I keep your Audit request open?**

> {{firstName}},
>
> This is my last note about your Alignment Audit request.
>
> If the timing has changed, no reply is needed. The request stays on file and you can pick it back up whenever it suits your team.
>
> If you still want it, choose a time and I will prepare for your session:
> https://the1pnation.com/book-a-call?for=audit
>
> If something is in the way, such as the right people, the right week, or a question about the format, reply and tell me. I will work around it.
>
> Anthony

### Alignment Audit: Booked

An Audit lead has a time on the calendar. Prepares them for the session and puts the scorecard on your task list.

- **Starts when:** Books an appointment and carries the tag `Alignment Audit`
- **Runs to the end once it starts.**
- Runs once per contact, ever.

**1. Right away · Email · Subject: Before your Alignment Audit**

> {{firstName}},
>
> Your Alignment Audit is on the calendar. The Zoom link is in the confirmation you received when you booked.
>
> Three questions to think about before we meet. There is nothing to write up.
>
> 1. If I asked five people on your team to name the top priority this quarter, how many different answers would I hear?
> 2. Where does the team lose the most time in a normal week?
> 3. What have you already tried, and what happened?
>
> If others are joining, forward them the Zoom invitation. The live diagnostic works best with the people who do the work on the call.
>
> Within 48 hours of the session you will have your one-page Alignment Scorecard.
>
> Anthony Brown Sr.
> The One Percent

**2. Right away · Task for you**

> Audit booked with {{firstName}}: choose the module, send the scorecard within 48 hours of the session, set the next step before the call ends.

### Priority Lead: Assessment to Audit

A leader with a team finished an assessment. Invites them to the Alignment Audit and gives them something to run with their team.

- **Starts when:** The tag `Priority Lead` is added
- **Ends early when they reply, they book or they buy.**
- Skips anyone already tagged `Alignment Audit`.

**1. Right away · Task for you**

> Priority lead: {{firstName}} leads a team and just finished an assessment. Read the answers on the card and reach out today.

**2. Day 1 · Email · Subject: What your score cannot show you**

> {{firstName}},
>
> You took one of our assessments yesterday and told us you lead a team.
>
> Here is the limit of any self-assessment. It shows your view from the top. It cannot show how your team would answer the same questions. The distance between those two views is usually where the real work is.
>
> That is what the Alignment Audit is for. It is a free 45-minute session on Zoom, with your whole team or with you one-on-one. Within 48 hours of the session you receive a one-page written scorecard you can act on, whether or not we ever work together.
>
> If that would help, you can ask for one here:
> https://the1pnation.com/corporate#audit
>
> If not, keep working from your results. They are yours either way.
>
> Anthony Brown Sr.
> The One Percent

**3. Day 4 · Email · Subject: One question to ask your team this week**

> {{firstName}},
>
> Something to run this week, with or without me.
>
> At your next team meeting, ask everyone to write down the team's top priority for this quarter. One sentence, no talking, thirty seconds. Then read the answers out loud.
>
> If the sentences match, you have alignment and you can build on it. If you hear four versions, you have found the reason good people are working hard in different directions. Nothing is wrong with the people. The target is not shared yet.
>
> Either result is useful, and it costs you two minutes.
>
> If you want a structured read on what you find, the Alignment Audit is here:
> https://the1pnation.com/corporate#audit
>
> Anthony

**4. Day 9 · Email · Subject: Last note about the Audit**

> {{firstName}},
>
> This is my last note about the Alignment Audit.
>
> If the timing is wrong, no reply is needed. Your assessment results are yours to keep and to work from.
>
> If the timing is right, the session is 45 minutes, it costs nothing, and you leave with a written scorecard:
> https://the1pnation.com/corporate#audit
>
> And if you tried the one-sentence exercise with your team, reply and tell me what came back. I would like to hear it.
>
> Anthony

### Team Focus Tax: Report to Audit

A leader priced what lost focus costs their team and asked for the report. Gives them a way to check the number with the team, and invites them to the Alignment Audit.

- **Starts when:** The tag `Focus Tax: Team` is added
- **Ends early when they reply, they book or they buy.**
- Runs once per contact, ever.
- Skips anyone already tagged `Alignment Audit`.

**1. Right away · Task for you**

> Team Focus Tax report: {{firstName}} priced what lost focus costs their team. Read the inputs on the card and reach out today.

**2. Day 1 · Email · Subject: The number behind your team's Focus Tax**

> {{firstName}},
>
> Yesterday you ran the Focus Tax for your team and asked for the report.
>
> One thing about that number. It is an estimate, built from your own inputs: how often you believe your people are interrupted, how many hours they sit in meetings, how they plan their week. It is the view from your seat.
>
> Your team may answer those questions differently. The distance between your answers and theirs is usually where the real cost sits.
>
> That is what the Alignment Audit is for. It is a free 45-minute session on Zoom, with your whole team or with you one-on-one. Within 48 hours of the session you receive a one-page written scorecard you can act on, whether or not we ever work together.
>
> If that would help, you can ask for one here:
> https://the1pnation.com/corporate#audit
>
> If not, the report is yours to work from either way.
>
> Anthony Brown Sr.
> The One Percent

**3. Day 4 · Email · Subject: Check your number against one real day**

> {{firstName}},
>
> Something to run this week, with or without me.
>
> Pick one ordinary day. Ask each person on your team to keep a tally: one mark every time they are pulled off what they were doing. No names and no explanations. Only the count.
>
> At the end of the day, compare the team's average to the number you entered in the calculator.
>
> If the two are close, your estimate holds, and the first fix in your report is the right place to start. If the team's count is higher, the cost is larger than the report shows, and you now have their number in place of your estimate.
>
> Either result is useful, and it costs each person a minute.
>
> If you want a structured read on what you find, the Alignment Audit is here:
> https://the1pnation.com/corporate#audit
>
> Anthony

**4. Day 7 · Email · Subject: Last note about your team's number**

> {{firstName}},
>
> This is my last note about your team's Focus Tax.
>
> If the timing is wrong, no reply is needed. The report and the weekly plan in it are yours to keep and to run.
>
> If the timing is right, the Alignment Audit is 45 minutes, it costs nothing, and you leave with a written scorecard:
> https://the1pnation.com/corporate#audit
>
> And if you ran the one-day tally with your team, reply and tell me what came back. I would like to hear it.
>
> Anthony

## Licensed side

### Recruit: 1P Certified Coach

Someone asked about the coaching team on /join. Sorts certified from not yet certified and books the intro conversation.

- **Starts when:** The tag `Recruit: 1P Coach` is added
- **Ends early when they reply, they book or they buy.**
- Starting it ends any other sequence the contact is in.

**1. Right away · Email · Subject: Your 1P Coach inquiry**

> {{firstName}},
>
> Thank you for asking about the coaching team.
>
> Certified 1P coaches deliver the workshops and monthly coaching inside our corporate programs. Same frameworks, same standard, more rooms.
>
> There are two ways in, depending on where you are today.
>
> If you hold the 1P Certified Life Coach credential, or you are enrolled and on track to finish, the next step is a conversation with me:
> https://the1pnation.com/book-a-call
>
> If you are not certified yet, the 16-week certification is the way in. Everything about it is here:
> https://the1pnation.com/clc
>
> Reply and tell me which one you are, and I will take it from there.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 1 · Task for you**

> Call {{firstName}}: 1P Coach inquiry. Find out whether they are certified, enrolled, or new, then book the intro call.

**3. Day 3 · Email · Subject: What I look for in a 1P coach**

> {{firstName}},
>
> A little more on the role, so you can decide whether it fits.
>
> A 1P coach leads sales teams, leadership teams, and faith-based organizations through content they are certified in. The work is facilitation and follow-through: running the session on structure and time, then reporting progress against the measures the client agreed to up front.
>
> What I look for is simple. Someone who prepares. Someone who can hold a room without making it about themselves. Someone who does what they said they would do.
>
> If that describes you, pick a time and we will talk:
> https://the1pnation.com/book-a-call
>
> Anthony

**4. Day 7 · Email · Subject: Still interested in coaching with us?**

> {{firstName}},
>
> This is my last note on the coaching team.
>
> If the timing is not right, no reply is needed. You are welcome back whenever it is.
>
> If you are still interested, there are two doors. A conversation with me:
> https://the1pnation.com/book-a-call
>
> Or the certification, if you have not started it:
> https://the1pnation.com/clc
>
> Anthony

### Recruit: Financial Team

Someone asked about a financial role on /join (life insurance or securities). Explains the licensing path and books the intro conversation.

- **Starts when:** The tag `Aligned Wealth: Recruit` is added
- **Ends early when they reply, they book or they buy.**
- Starting it ends any other sequence the contact is in.

**1. Right away · Email · Subject: Your inquiry about the financial team**

> {{firstName}},
>
> Thank you for asking about the financial team at Aligned Wealth.
>
> The next step is a conversation. I walk you through the work, the standard, and how the business runs, and you ask everything you want to ask. Nothing is decided on that call.
>
> Pick a time here:
> https://the1pnation.com/book-a-call
>
> You do not need a background in finance. You need to be coachable, consistent, and willing to earn the license.
>
> Anthony Brown Sr.
> Aligned Wealth
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Day 1 · Task for you**

> Call {{firstName}}: financial team inquiry. Walk through the licensing path and book the intro conversation.

**3. Day 3 · Email · Subject: How the licensing path works**

> {{firstName}},
>
> Most people who ask about this team want to know one thing first: what does getting started involve? Here it is, in order.
>
> 1. We talk. If it fits, we go through the work and how the business runs.
> 2. You join and clear a background check. Any onboarding fee is explained in writing before you commit.
> 3. You earn your life license: an online pre-licensing course, then your state's life insurance licensing exam. You study at your own pace, with the team helping you prepare.
> 4. You train in the field. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself.
> 5. Securities registrations come later, and only if you choose them.
>
> Starting part-time around a current job is welcome.
>
> If you want to talk it through, pick a time:
> https://the1pnation.com/book-a-call
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**4. Day 7 · Email · Subject: Still thinking it over?**

> {{firstName}},
>
> This is my last note about the financial team.
>
> A decision like this deserves time, and there is no deadline on it. If it is not right for you now, no reply is needed.
>
> If you still have questions, a conversation answers them fastest:
> https://the1pnation.com/book-a-call
>
> Or reply with the one question that is holding you back, and I will answer it directly.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

### Recruit: Not Sure Yet

Someone wants to join the team and did not pick a role. Lays out the two teams and books a conversation to find the fit.

- **Starts when:** The tag `Recruit: Not Sure` is added
- **Ends early when they reply, they book or they buy.**

**1. Right away · Email · Subject: Finding where you fit**

> {{firstName}},
>
> Thank you for reaching out about joining the team. You told us you are not sure which role fits, and that is a fine place to start.
>
> There are two teams.
>
> The coaching team delivers One Percent workshops and monthly coaching inside our corporate programs. It is for certified 1P coaches and for people working toward the certification.
>
> The financial team is part of Aligned Wealth, a separate company. It works with families on their finances, and it begins with earning a life license.
>
> Both are described here:
> https://the1pnation.com/join
>
> The quickest way to sort it out is a conversation:
> https://the1pnation.com/book-a-call
>
> Or reply and tell me a little about your background. I will point you to the right one.
>
> Anthony Brown Sr.
> The One Percent
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Day 1 · Task for you**

> Call {{firstName}}: wants to join the team and is not sure which role. Find the fit, then add the role tag to start that track.

**3. Day 4 · Email · Subject: One question that settles it**

> {{firstName}},
>
> One question usually settles which team fits.
>
> Do you want to develop people, or do you want to work with families on their finances?
>
> If it is the first, look at the coaching team and the certification that leads to it. If it is the second, look at the financial team. Both are here:
> https://the1pnation.com/join
>
> If the answer is both, or neither, that is worth a conversation:
> https://the1pnation.com/book-a-call
>
> This is my last note unless you reply. You are welcome back any time.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

### Recruit: Indeed Applicant

Someone applied through Indeed. Moves them off the Indeed relay and onto a booked conversation.

- **Starts when:** The tag `Indeed applicant` is added
- **Ends early when they reply, they book or they buy.**

**1. Right away · Email · Subject: Your application: the next step**

> {{firstName}},
>
> Thank you for applying through Indeed. I have your application.
>
> The next step is an introductory conversation on Zoom. I walk you through the role and how we work, and you ask whatever you want to ask.
>
> Pick a time here:
> https://the1pnation.com/book-a-call
>
> When you book, please use your own email address and a phone number where I can reach you. Messages sent through Indeed can be slow, and I would rather not keep you waiting.
>
> Anthony Brown Sr.

**2. Day 1 · Task for you**

> Review {{firstName}}'s Indeed application (link on the card) and call if they left a number.

**3. Day 3 · Email · Subject: A time to talk about your application**

> {{firstName}},
>
> Following up on your application.
>
> I talk with every applicant before anything moves forward, because a conversation tells both of us more than a resume does.
>
> Times are here:
> https://the1pnation.com/book-a-call
>
> If you would rather I call you, reply with a good number and a window that works.
>
> Anthony

**4. Day 7 · Email · Subject: Closing the loop on your application**

> {{firstName}},
>
> I have not heard back, so I will stop here and leave the door open.
>
> If you are still interested, pick a time and we will talk:
> https://the1pnation.com/book-a-call
>
> If you have taken another role, I wish you well in it. No reply is needed.
>
> Anthony
