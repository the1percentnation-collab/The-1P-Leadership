// Aligned Money · Lesson 1: Draw the Map
// Seeded to Firestore courses/aligned-money/modules/1 by scripts/seed-money.js.
// Rendered by course-renderer.js: html (sanitized lesson body), workbook
// { reflection, action, prompts[] }, summary[] (key takeaways tab).
// Rules for this course are in ./shared.js.

const { DISCLAIMER } = require('./shared');

module.exports = {
  "id": 1,
  "title": "Draw the Map",
  "subtitle": "Three numbers that show where your money actually stands.",
  "pillar": "Lesson 1 · Clarity",
  "duration": "6 min read",
  "published": true,
  "html": `
<p>Nobody sat you down and taught you this. School covered algebra and the causes of wars you will never fight. It did not cover what a dollar does after it lands in your account. So most of us learned money the way we learned to swim in the deep end: by getting thrown in and not drowning.</p>
<p>If you are here, you have probably done better than not drowning. You earn. You pay your bills. From the outside it looks handled. And still there is a low hum underneath it, a sense that you could not actually say whether you are on track, or on track for what.</p>
<p>That hum is not a character flaw. It is what it feels like to have momentum without a map.</p>
<p>This course gives you the map and then teaches you to read it. Six short lessons. How to see where you stand, how money grows, how it is taxed, how it is protected, and the order to do things in. No products, no predictions and no pressure. Just the parts nobody explained.</p>

<h2>Why income is the wrong scoreboard</h2>
<p>Ask most people how they are doing financially and they will answer with what they make. It is the number we know best, and it is the least useful one for this question.</p>
<p>Income tells you how much passes through your hands. It tells you nothing about how much stays, what it does while it stays, or how long you could last without it. Two people can earn the same salary for twenty years and finish in completely different places. The difference is rarely effort. One of them could see their numbers. The other was guessing.</p>
<blockquote>Income is the speed of the car. It is not the map.</blockquote>
<p>This is the tension The One Percent speaks to everywhere: achievement without alignment. A strong income with no clear picture behind it is exactly that. Successful on paper, uncertain in practice.</p>

<h2>The three numbers</h2>
<p>You do not need software or a forty-row spreadsheet. You need three numbers, written down, with today's date beside them.</p>
<h3>1. Your gap</h3>
<p>What comes in each month, after tax, minus what goes out. That difference is the only money that can ever build anything. Saving, paying down debt and investing are all funded from the gap and from nowhere else.</p>
<p>If your gap is zero or negative, you have found the first thing to work on, and it is good news that you found it. A raise that disappears into a wider lifestyle does not change the gap. Attention does.</p>
<h3>2. Your net worth</h3>
<p>Everything you own minus everything you owe. Add up the cash, the retirement accounts, the equity in a home and anything else with real value. Subtract the mortgage, the car loan, the cards and the student loans. One line.</p>
<p>It may be negative. For many people early on, it is. The size of this number today matters far less than the direction it moves each time you check.</p>
<h3>3. Your runway</h3>
<p>How many months your essential bills could be paid if your income stopped today. Take the cash you could reach quickly and without penalty, and divide it by one month of essentials: housing, utilities, food, transportation, insurance and minimum payments.</p>
<p>Runway is the number that tells you how much pressure you are living under. A person with one month of runway makes different decisions than a person with six, even at the same income.</p>

<h2>A worked example</h2>
<p>Here is a round, made-up household to show how it comes together.</p>
<table>
<thead><tr><th>Number</th><th>How it is figured</th><th>Result</th></tr></thead>
<tbody>
<tr><td>Gap</td><td>$5,400 in, $5,100 out</td><td>$300 a month</td></tr>
<tr><td>Net worth</td><td>$212,000 owned, $186,000 owed</td><td>$26,000</td></tr>
<tr><td>Runway</td><td>$6,000 in savings, $4,000 of essentials</td><td>1.5 months</td></tr>
</tbody>
</table>
<p>Nothing here is a crisis. But in one glance you can see what this household could not see before. The gap is thin, so progress will be slow until it widens. The runway is short, so one surprise would land on a credit card. Now they know what to work on first, and they did not need anyone to tell them.</p>
<p>That is what a map does. It does not judge you. It shows you where you are standing.</p>

<h2>Why writing it down changes things</h2>
<p>A number in your head is a feeling. A number on a page is a fact. Facts are easier to act on than feelings.</p>
<p>Most people avoid this exercise because they expect it to feel bad. It usually does, for about ten minutes. Then something shifts. A vague weight turns into three specific numbers, and specific numbers can be improved.</p>
<p>The date matters as much as the numbers. In ninety days you will write them again, and the second set is where this becomes useful. You will no longer be looking at a snapshot. You will be looking at a direction.</p>

<h2>Your next one percent</h2>
<p>Before you open Lesson 2, write your three numbers in the Workbook tab. Estimates are fine. A rough map you made tonight is worth more than a perfect one you plan to make someday.</p>
<p>If you want a wider view of where you stand, take the free <a href="/assessments/financial-readiness">Financial Readiness Score</a>. It takes about six minutes and scores six areas, including the three you just measured.</p>
${DISCLAIMER}`,
  "workbook": {
    "reflection": "When someone asks how you are doing financially, what number do you reach for? What does that number leave out about where you actually stand?",
    "action": "Write down your three numbers today with the date beside them: your monthly gap, your net worth and your runway in months. Put a reminder on your calendar ninety days from now to write them again.",
    "prompts": [
      "My monthly gap: what comes in after tax, minus what goes out. Write the number, even if it is an estimate.",
      "My net worth: list what you own and what you owe, then write the difference as one line.",
      "My runway: cash I could reach quickly, divided by one month of essential expenses.",
      "Which of the three numbers surprised you most, and why?",
      "Which one number, if it improved over the next ninety days, would lower the pressure you feel the most?",
      "What has kept you from looking at these numbers before now?"
    ]
  },
  "summary": [
    "Income tells you how much money passes through your hands. It does not tell you where you stand.",
    "Your gap is what comes in minus what goes out. It is the only money that can build anything.",
    "Your net worth is what you own minus what you owe. The direction matters more than the size.",
    "Your runway is how many months of essential bills your reachable cash would cover.",
    "A number in your head is a feeling. A number on a page is a fact you can act on.",
    "Write the date beside your numbers and measure again in ninety days. The change is the point."
  ]
};
