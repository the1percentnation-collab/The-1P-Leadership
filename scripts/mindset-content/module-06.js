// Mindset Foundations · The 1% Challenge
// Seeded to Firestore courses/mindset-foundations/modules/6 by
// scripts/seed-mindset.js. See module-00.js for the lesson shape.
//
// This lesson carries a tracker (lesson-extras-core.js: title, intro, items,
// days) and repeats the ten baseline statements from module-00.js for the
// retake.
// Brand voice: grounded, clear, no hype, no em dashes.

const { baseline: BASELINE } = require('./module-00');

module.exports = {
  "id": 6,
  "title": "The 1% Challenge",
  "subtitle": "Four weeks of one practice, tracked daily. Then retake the baseline and see what moved.",
  "pillar": "The 1% Challenge",
  "duration": "8 min read",
  "published": false,
  "html": `
<p>You have now worked through five foundations. You caught a belief in the act. You wrote your own definition of success. You set a rule for getting back up. You started keeping evidence for who you are becoming. You built a floor you do not go below.</p>
<p>That is real work, and it is worth a moment of acknowledgment before the next step.</p>
<p>Here is the honest truth about where you are. A week of practice is an introduction. It is long enough to feel a shift and not nearly long enough to make it permanent. Most of what people learn in any course fades within a couple of months, and the reason is always the same. The practice stopped when the content did.</p>
<p>The 1% Challenge is what keeps that from happening here.</p>

<h2>Why four weeks, and why one practice</h2>
<p>In The Consistency Loop you saw that a behavior takes months to become automatic, and that the early weeks matter most because that is when it is easiest to drop. Four more weeks of daily repetition will not finish the job. It will get you past the point where most people quit, with a record that proves you can keep going.</p>
<p>And you will do it with one practice. Only one.</p>
<p>This is the hardest instruction in the course for high performers, who would prefer to keep all five going at once. Five practices at once is five decisions a day, and you already know what happens to plans that depend on that. One practice, done daily for 28 days, will change more than five practices done unevenly for ten.</p>
<blockquote>One percent a day does not feel like much. That is exactly why it works.</blockquote>

<h2>Choose your rewirement</h2>
<p>Look back over the last five weeks and pick the one practice that moved you most. Not the one you think you should choose. The one where something actually shifted.</p>
<table>
<thead><tr><th>If your biggest gap is...</th><th>Choose</th><th>The daily rep</th></tr></thead>
<tbody>
<tr><td>Acting on autopilot</td><td>The decision replay</td><td>Four lines on one decision from today</td></tr>
<tr><td>Chasing someone else's goals</td><td>Your own definition</td><td>Each evening: by my definition, was today a success? One line why.</td></tr>
<tr><td>Losing days to setbacks</td><td>The 24-hour reset rule</td><td>Each evening: name today's setback and the step you took or will take</td></tr>
<tr><td>A harsh inner voice</td><td>The evidence journal</td><td>One dated line of proof for your identity statement</td></tr>
<tr><td>Starting and stopping</td><td>Your minimum daily rep</td><td>The anchored rep, every day</td></tr>
</tbody>
</table>
<p>If you cannot decide, use your baseline. Go back to the two statements you scored lowest in the Start Here module. Statements 1 and 2 point to the decision replay, 3 and 4 to your definition, 5 and 6 to the reset rule, 7 and 8 to the evidence journal, and 9 and 10 to the minimum daily rep.</p>

<h2>How to run the 28 days</h2>
<p>Everything you need, you have already practiced.</p>
<p><strong>Anchor it.</strong> Write the sentence from The Consistency Loop: "After I ___, I will ___." Same time, same cue, every day.</p>
<p><strong>Keep it small.</strong> The daily rep should take five minutes or less. On a good day, do more. On a hard day, the minimum counts in full.</p>
<p><strong>Track it.</strong> Open the Tracker tab in this lesson. It holds 28 days and two lines: your chosen rewirement and one line of evidence. Tick each one when it is done. Your ticks are saved and follow you to any device.</p>
<p><strong>Never miss twice.</strong> If you miss a day, leave it blank and do the minimum the next day. Do not go back and fill it in. An honest tracker with gaps is more useful than a perfect one you cannot trust.</p>
<p><strong>Review weekly.</strong> At the end of each week, spend five minutes with one question: what made the practice easier this week, and what made it harder? Then adjust the cue or the size. This is your setback response applied to the habit itself.</p>

<h2>What to expect</h2>
<p>Week one usually feels good. You are fresh from the modules and the practice is familiar.</p>
<p>Week two or three is where it gets ordinary. The novelty is gone and nothing dramatic is happening. This is the stretch where people decide it is not working. It is working. Ordinary is what a habit feels like while it forms. The absence of excitement is not the absence of progress.</p>
<p>By week four, something small will have changed in how the practice feels. It will take less effort to start. You may notice you did it before you thought about it. That is the operating system updating.</p>

<h2>Retake the baseline</h2>
<p>When your 28 days are done, come back to this lesson and open the Workbook tab. The same ten statements from the first day are there. Rate each one from 1 to 5, based on the last thirty days, using the same scale:</p>
<p>1 is almost never true of me. 2 is rarely. 3 is about half the time. 4 is usually. 5 is almost always.</p>
<p>Rate them first. Only then go back and look at your original numbers.</p>
<p>Some statements will have moved. One or two may not have, and that is useful too. It tells you which practice to choose for your next 28 days. A total that rises by even a few points across ten weeks is a real shift in how you operate, and you will have the dated record to show it.</p>
<p>Notice what you are holding at that point. Not a feeling that you have grown. Two numbers, in your own handwriting, with dates beside them.</p>

<h2>After the challenge</h2>
<p>You do not graduate from this. That is good news.</p>
<p>The five practices are yours now. Keep the one you just built. When it runs without effort, add a second using the same method: one practice, a small rep, an anchor, 28 days. Retake the baseline each quarter. Over a year, that is four honest measurements and several foundations that hold without you having to think about them.</p>
<p>This is the whole philosophy of The One Percent in a single loop. Redefine what success means to you. Realign your days with it. Release what was always there once the system stops working against it. One percent at a time.</p>

<h2>Your next one percent</h2>
<p>Choose your rewirement now and write your anchor sentence in the Workbook tab. Then open the Tracker tab and tick day one today. Do not wait for Monday.</p>`,
  "tracker": {
    "title": "The 1% Challenge: 28 days",
    "intro": "One rewirement, every day for four weeks. Tick each line when it is done. If you miss a day, leave it blank and do the minimum tomorrow. Never miss twice.",
    "items": [
      "Did my chosen rewirement today",
      "Wrote one line of evidence"
    ],
    "days": 28
  },
  "workbook": {
    "reflection": "Looking back over the five modules, which single practice changed something real in how you think or act? What did you notice that told you it was working?",
    "action": "Choose one rewirement and write your anchor sentence. Do the daily rep for 28 days and tick the Tracker each day. When the 28 days are done, retake the ten baseline statements here and compare them with your first scores.",
    "prompts": [
      "The one rewirement I am choosing for the next 28 days, and why this one.",
      "My anchor sentence: After I ___, I will ___.",
      "Weekly review: what made the practice easier this week, what made it harder, and what will I adjust?",
      ...BASELINE.map((s, i) => `Retake ${i + 1} of 10, after the 28 days. Rate 1 to 5: ${s}`),
      "My new total out of 50 and today's date. My first total and its date.",
      "Which statements moved the most? What did I do that moved them?",
      "Which statement moved the least? That is my rewirement for the next 28 days."
    ]
  },
  "summary": [
    "A week of practice is an introduction. Most learning fades because the practice stops when the content does.",
    "Choose one rewirement only. One practice done daily for 28 days changes more than five done unevenly.",
    "If you cannot decide, your two lowest baseline statements point to the practice you need most.",
    "Anchor it, keep it small, track it daily, never miss twice, and review once a week.",
    "Weeks two and three feel ordinary. Ordinary is what a habit feels like while it forms.",
    "Retake the baseline after 28 days. Rate first, then compare. Two dated numbers are proof a feeling cannot give you.",
    "Keep the practice, add the next one the same way, and retake the baseline each quarter."
  ]
};
