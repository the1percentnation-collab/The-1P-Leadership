// Business Alignment · Start Here: The Business Alignment Audit
// Seeded to Firestore courses/business-alignment/modules/0 by
// scripts/seed-business.js. Rendered by course-renderer.js: html (sanitized
// lesson body), workbook { reflection, action, prompts[] }, summary[].
//
// The twelve audit statements below are repeated word for word in module 7,
// where the member runs the audit again (tests/business-course.test.cjs
// checks). Two statements per module, in module order.
//
// Inside the course this is always "the Business Alignment Audit", so it is
// not mistaken for the free 45-minute Alignment Audit session for teams
// (/corporate#audit).
// Brand voice: grounded, clear, no hype, no em dashes.

const BASELINE = [
  'I can name the specific places where my business has drifted from what I set out to build.',
  'I know which part of my business costs me the most energy for the least return.',
  'I can state the values my business runs on, and each one has cost me something to keep.',
  'My marketing sounds like me and attracts the clients I most want to serve.',
  'I would gladly deliver every offer I currently sell.',
  'My prices let me deliver at the standard I want, without resentment.',
  'I have a defined limit on how much I work, and my business is built to fit inside it.',
  'I say no to work that does not fit, even when the money is tempting.',
  'I know what "enough" is for my business, in numbers, and whether I am on track for it.',
  'I track at least one measure of the difference my work makes, not only what it earns.',
  'I review my business on a set weekly schedule.',
  'Each quarter I step back and decide what to stop, what to start and what to keep.'
];

module.exports = {
  "id": 0,
  "title": "Start Here: The Business Alignment Audit",
  "subtitle": "How this course works, and twelve statements that show where your business and your values have come apart.",
  "pillar": "Start Here",
  "duration": "8 min read",
  "published": false,
  "baseline": BASELINE,
  "html": `
<p>Nobody starts a business in order to feel trapped by it.</p>
<p>You started yours for reasons you could have listed easily at the time. Freedom over your schedule. Work you believed in. The chance to do it properly, your way. Income that reflected what you were worth.</p>
<p>Then the business grew, or struggled, or simply went on for a few years. Now you may have clients you would not choose again. An offer you sell because it sells. A calendar that belongs to everyone but you. Revenue that is up while something else is down.</p>
<p>From the outside this looks like success. At The One Percent we have a name for what it feels like on the inside: achievement without alignment.</p>

<h2>What alignment means in a business</h2>
<p>A business is aligned when three things point the same way: what you value, what you sell and how you spend your days.</p>
<p>When they line up, the work feeds you. You can explain what you do without rehearsing. You know what to say yes to. Growth feels like more of something you want.</p>
<p>When they come apart, the business may keep earning, but it does so at your expense. You grow and feel smaller. Each new client adds weight. You begin to resent the thing you built.</p>
<p>Alignment is not a soft idea, and it is not the opposite of performance. A business that fits its owner is one the owner can sustain for decades, and businesses that last are the ones that compound.</p>
<blockquote>Plenty of businesses grow while their owners shrink. This course is for the other kind.</blockquote>

<h2>The six parts of the realignment</h2>
<ol>
<li><strong>The Audit, Debriefed.</strong> Where you drifted, how it happened and what it is costing you.</li>
<li><strong>Values Into Value.</strong> Turning what you stand for into positioning that sounds like you.</li>
<li><strong>Offers That Reflect You.</strong> Deciding what to keep, fix, reprice and retire.</li>
<li><strong>Boundaries and Capacity.</strong> Protecting the life the business is supposed to fund.</li>
<li><strong>Money, Mission and Metrics.</strong> Measuring what matters so growth does not pull you off course.</li>
<li><strong>The Aligned Operating Rhythm.</strong> The weekly and quarterly habits that keep it aligned.</li>
</ol>

<h2>How every module works: Learn, Rewire, Measure</h2>
<p><strong>Learn.</strong> One short lesson, one idea, written to be read in a sitting.</p>
<p><strong>Rewire.</strong> Each module ends with a <strong>rewirement</strong>: a small piece of work you do on your actual business the same day. Not a thought exercise. You will rewrite a real piece of messaging, score your real offers and set a real boundary. Plan on fifteen to twenty minutes a day while you are in a module.</p>
<p><strong>Measure.</strong> You will run the Business Alignment Audit today and run it again at the end, so that the realignment shows up as numbers and not only as a feeling.</p>

<h2>What you need</h2>
<p>A business, a side business or a serious plan for one. Everything here is applied, so you need something to apply it to.</p>
<p>You also need to be willing to change what the audit reveals. That may include offers you have sold for years and prices you have been afraid to touch. Nothing in this course will force a change. But a course that only confirmed what you already do would not be worth your time.</p>
<p>It helps to have a few things within reach as you go. None of them need to be tidy.</p>
<ul>
<li>A list of everything you currently sell, with prices.</li>
<li>Your income and main costs for the last three months, even as rough figures.</li>
<li>Your calendar for the last two weeks, as it actually went.</li>
<li>A notebook or document that you keep only for this course.</li>
</ul>
<p>The pace is one module a week. With the four-week 1% Challenge at the end, the whole course runs about eleven weeks.</p>

<h2>Finding your way around</h2>
<p>Every lesson has the same tabs across the top.</p>
<ul>
<li><strong>Lesson</strong> is the reading.</li>
<li><strong>Workbook</strong> is where you write. Your answers save to your account as you type, so they follow you from your phone to your laptop. Nobody else can see them.</li>
<li><strong>Summary</strong> holds the key takeaways, for the week you want the idea back without rereading the whole lesson.</li>
<li><strong>Tracker</strong> stays empty until the 1% Challenge at the end, where it becomes your daily checklist.</li>
</ul>
<p>When you have read a lesson and started its rewirement, use the button at the bottom of the page to mark it complete and move on. You can return to any lesson at any time from the module list.</p>

<h2>Your Business Alignment Audit</h2>
<p>The Workbook tab holds twelve statements, two for each module. Rate each from 1 to 5:</p>
<table>
<thead><tr><th>Score</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>1</td><td>Not true of my business</td></tr>
<tr><td>2</td><td>Rarely true</td></tr>
<tr><td>3</td><td>True about half the time</td></tr>
<tr><td>4</td><td>Mostly true</td></tr>
<tr><td>5</td><td>Consistently true</td></tr>
</tbody>
</table>
<p><strong>Answer for the business as it is today.</strong> Not the one in your plan, and not the one you describe at networking events.</p>
<p><strong>Be more honest than is comfortable.</strong> It is easy to give yourself a 4 where a 2 is closer. Nobody sees this but you, and an inflated audit will only send you to the wrong module.</p>
<p><strong>A low score is where the value is.</strong> Every 1 and 2 marks a place where realignment will pay you back.</p>
<p>Add the twelve ratings for a total out of 60. Write it down with today's date. The next lesson will show you how to read it.</p>

<h2>One note before you begin</h2>
<p>This course is business education and personal development. It is not legal, tax, accounting or financial advice. When a decision touches contracts, pricing law, taxes or how your business is set up, confirm it with a qualified professional.</p>

<h2>Your next one percent</h2>
<p>Run the audit now. It takes about fifteen minutes, and the next lesson is built on your answers.</p>`,
  "workbook": {
    "reflection": "Why did you start your business? Write the reasons as you would have given them at the time. Which of those reasons is the business delivering on today, and which has it quietly dropped?",
    "action": "Rate all twelve audit statements from 1 to 5 for your business as it is today. Add them up for a total out of 60 and write it down with today's date. Then put the next lesson on your calendar.",
    "prompts": [
      ...BASELINE.map((s, i) => `Audit ${i + 1} of 12. Rate 1 to 5: ${s}`),
      "My total out of 60, and today's date.",
      "My three lowest statements.",
      "If my business were fully aligned one year from now, what would be different about an ordinary Tuesday?"
    ]
  },
  "summary": [
    "A business is aligned when what you value, what you sell and how you spend your days point the same way.",
    "Misalignment is why a business can grow while its owner feels smaller. That is achievement without alignment.",
    "Alignment is not the opposite of performance. A business that fits its owner is one the owner can sustain.",
    "The course has six parts: the debrief, positioning, offers, boundaries, metrics and an operating rhythm.",
    "Every rewirement is done on your actual business, the same day.",
    "The Business Alignment Audit is twelve statements rated 1 to 5. Write your total out of 60 and the date, then run it again at the end."
  ]
};
