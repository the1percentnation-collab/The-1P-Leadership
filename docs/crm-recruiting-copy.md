# Recruiting stage sequences: the copy

Generated from `scripts/seed-recruit-stage-sequences.js` by `node scripts/seed-recruit-stage-sequences.js --print`. Edit the script, not this page; a test fails if the two differ.

All eight are created paused. Nothing here sends until you switch a sequence on at `/sequences.html`. How the pipeline works: `docs/crm-recruiting.md`.

Each one starts when a recruit reaches a stage on `/recruiting.html`, runs once per recruit, and ends when the recruit moves to another stage.

`{{firstName}}` is replaced with the contact's first name when a step runs.

## Financial Team

### Financial Team: After the Interview

You have talked with them. Puts the path in writing so they can decide, and reminds you to make the call on them.

- **Starts when:** a recruit reaches `Financial Team: Interviewed`

**1. Right away · Email · Subject: Thank you for the conversation**

> {{firstName}},
>
> Thank you for the time. I said I would put the path in writing, so here it is in order.
>
> 1. You join and clear a background check. Any onboarding fee is explained in writing before you commit.
> 2. You earn your life license: an online pre-licensing course, then your state's life insurance licensing exam. You study at your own pace, with the team helping you prepare.
> 3. You train in the field. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself.
> 4. Securities registrations come later, and only if you choose them.
>
> Take the time you need to decide. When you have, reply to this note either way. If it is a yes, I will send the first step.
>
> Anthony Brown Sr.
> Aligned Wealth
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Day 3 · Task for you**

> Decide on {{firstName}}: interviewed for the financial team 3 days ago. Move the card to Pre-licensing or Not moving forward.

### Financial Team: Pre-licensing

They have started the pre-licensing course. Sets the expectation, then checks in at one and two weeks so nobody stalls quietly.

- **Starts when:** a recruit reaches `Financial Team: Pre-licensing`

**1. Right away · Email · Subject: Your pre-licensing course**

> {{firstName}},
>
> You are in the pre-licensing course. This is the part you do on your own schedule, so the schedule is what decides how it goes.
>
> Two things make the difference.
>
> Put your study time on the calendar as fixed blocks, the same way you would a shift. Short and consistent works better than long and occasional.
>
> Bring your questions to the team as they come up. Nobody expects you to work it out alone, and a question asked this week saves you a chapter next week.
>
> When the course is finished, the next step is booking your state's life insurance licensing exam. Reply to this note with the date as soon as it is booked.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Day 7 · Task for you**

> Check on {{firstName}}: one week into pre-licensing. Ask where they are in the course and when they plan to sit the exam.

**3. Day 14 · Email · Subject: Where are you in the course?**

> {{firstName}},
>
> A check-in on your pre-licensing course.
>
> Reply with one line: where you are in the course, and what is slowing you down, if anything. If the answer is "nothing, I am on track," that is a fine answer.
>
> If the exam is already booked, send me the date.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

### Financial Team: Exam Scheduled

Their state exam is booked. Keeps them steady through exam week and puts the date on your calendar.

- **Starts when:** a recruit reaches `Financial Team: Exam scheduled`

**1. Right away · Email · Subject: Your exam is on the calendar**

> {{firstName}},
>
> Your licensing exam is booked. That is a real step.
>
> Between now and the day, keep the study blocks you already have. Anything you are still unsure of, bring to the team before the exam, not after. Read your state's instructions for the day itself, so what to bring and when to arrive are settled ahead of time.
>
> Reply to this note the day you sit it, whichever way it goes. If it does not go your way the first time, we plan the retake together.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Right away · Task for you**

> Put {{firstName}}'s licensing exam date on your calendar and send a short note the day before.

### Financial Team: Licensed

They hold the license. Says what comes next and tells you to pair them with a field trainer.

- **Starts when:** a recruit reaches `Financial Team: Licensed`

**1. Right away · Email · Subject: You are licensed. Here is what comes next**

> {{firstName}},
>
> You are licensed. You earned that, and it is yours.
>
> Next is field training. Your first client appointments run alongside a licensed field trainer, until you are ready to lead them yourself. I will be in touch to set up the first ones.
>
> Until then, one thing to do: write down the reason you started this. You will want it in front of you in the first month.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Right away · Task for you**

> {{firstName}} is licensed. Pair them with a field trainer and schedule their first appointments.

### Financial Team: Field Training

They are in appointments with a trainer. Tells them how to get the most from it and has you check with the trainer at two weeks.

- **Starts when:** a recruit reaches `Financial Team: Field training`

**1. Right away · Email · Subject: Getting the most from field training**

> {{firstName}},
>
> Field training has started. Your first client appointments run alongside a licensed field trainer, and the goal is simple: you lead them yourself when you are ready, not before.
>
> Use every appointment twice. During it, watch how your trainer opens, what they ask, and how they end the meeting. After it, write down one thing you would keep and one thing you would change, and bring both to your trainer.
>
> Ask for the appointment you are least comfortable with. That is the one that moves you forward.
>
> Anthony
>
> Aligned Wealth is a separate company from The One Percent Nation. Financial representatives are independent contractors, not employees. There is no salary and no guaranteed income, and results vary. This email is not an offer of employment or a contract, and nothing in it offers or recommends any insurance or securities product.

**2. Day 14 · Task for you**

> Two weeks into field training: ask {{firstName}}'s trainer how the appointments are going and whether they are ready to lead.

## Coaching Team

### Coaching Team: After the Interview

You have talked with them. Names the two ways forward and reminds you to make the call on them.

- **Starts when:** a recruit reaches `Coaching Team: Interviewed`

**1. Right away · Email · Subject: Thank you for the conversation**

> {{firstName}},
>
> Thank you for the time.
>
> Where it goes from here depends on where you are today.
>
> If you already hold the 1P Certified Life Coach credential, the next step is mine. I will come back to you about where you fit on the delivery team.
>
> If you are not certified yet, the certification is the way in. Everything about it is here:
> https://the1pnation.com/clc
>
> If anything we covered needs a second pass, reply to this note and ask.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 3 · Task for you**

> Decide on {{firstName}}: interviewed for the coaching team 3 days ago. Move the card to In certification, Certified, or Not moving forward.

### Coaching Team: In Certification

They are enrolled in the certification (buying it puts them here on its own). One note a week in on what finishing takes, and a progress check for you at 30 days.

- **Starts when:** a recruit reaches `Coaching Team: In certification`

**1. Day 7 · Email · Subject: What stands between you and the credential**

> {{firstName}},
>
> A note on finishing your certification, now that you are under way.
>
> Four things stand between enrollment and the credential:
>
> 1. All eight modules.
> 2. The written exam, passed at 80 percent.
> 3. One recorded coaching session, reviewed against the published rubric.
> 4. 25 approved practice coaching hours.
>
> The hours are the part people underestimate. They are real sessions with real people, and each one is reviewed before it counts, so start logging them now and do not leave them for the end.
>
> You log them inside the course:
> https://the1pnation.com/courses.html?course=1p-clc
>
> If you are stuck on any of the four, reply and tell me which one.
>
> Anthony Brown Sr.
> The One Percent

**2. Day 30 · Task for you**

> Check {{firstName}}'s certification progress at 30 days: hours logged, exam, recorded session.

### Coaching Team: Certified

Their certification was issued (issuing it puts them here on its own). Points them at what is now live and opens the delivery-team conversation.

- **Starts when:** a recruit reaches `Coaching Team: Certified`

**1. Right away · Email · Subject: You are certified. Here is what is live**

> {{firstName}},
>
> Your 1P Certified Life Coach certification is issued. You did the modules, the exam, the reviewed session, and the hours. That is yours.
>
> Three things are live as of now.
>
> Your A.L.I.G.N. Practitioner License. It runs for one year and is what gives you the right to deliver the framework commercially.
>
> Your listing in the public 1P coach directory, for as long as the license is current.
>
> Your dashboard, where you will find your license standing, your continuing education log, and the client products you can share:
> https://the1pnation.com/affiliate.html
>
> Keep logging your coaching hours and continuing education through the year. Both count toward renewal.
>
> One more thing. Certified coaches deliver the workshops and monthly coaching inside our corporate programs. I would like to talk about where you fit:
> https://the1pnation.com/book-a-call
>
> Anthony Brown Sr.
> The One Percent

**2. Right away · Task for you**

> {{firstName}} is certified. Book the delivery-team conversation and decide where they fit.
