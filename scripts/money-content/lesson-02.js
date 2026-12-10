// Aligned Money · Lesson 2: The Math That Runs Underneath
// Seeded to Firestore courses/aligned-money/modules/2 by scripts/seed-money.js.
// Rules for this course are in ./shared.js.

const { DISCLAIMER } = require('./shared');

module.exports = {
  "id": 2,
  "title": "The Math That Runs Underneath",
  "subtitle": "Compound growth, the Rule of 72, and why it works in both directions.",
  "pillar": "Lesson 2 · Growth",
  "duration": "6 min read",
  "published": true,
  "html": `
<p>There is one idea underneath almost everything in personal finance. It explains why starting early matters, why debt feels like running uphill, and why two people who save the same amount can end up far apart. Once you see it, you start noticing it everywhere.</p>
<p>The idea is compounding. Money earns something. Then the money and what it earned both earn something. Then all of that earns something. Growth builds on growth.</p>
<p>It sounds too simple to be the secret. It is the secret anyway.</p>

<h2>Simple growth and compound growth</h2>
<p>Suppose you set aside $1,000 and it earns 10 percent a year. Round numbers, chosen to make the math easy to follow.</p>
<p>If only the original $1,000 ever earned anything, you would gain $100 a year. After 30 years you would have $4,000.</p>
<p>With compounding, the first year looks the same: $100. But the second year you earn 10 percent on $1,100. The third year on $1,210. Each year's gain becomes part of what earns next year. After 30 years at a steady 10 percent, that $1,000 would be about $17,400.</p>
<p>Same deposit. Same rate. Same time. More than four times the result, and you did nothing extra to get it. You only left it alone.</p>

<h2>The Rule of 72</h2>
<p>You do not need a calculator to feel this. There is a shortcut.</p>
<p><strong>Divide 72 by an interest rate. The answer is roughly how many years it takes money to double at that rate.</strong></p>
<table>
<thead><tr><th>Steady rate</th><th>Years to double</th></tr></thead>
<tbody>
<tr><td>1 percent</td><td>about 72</td></tr>
<tr><td>3 percent</td><td>about 24</td></tr>
<tr><td>6 percent</td><td>about 12</td></tr>
<tr><td>9 percent</td><td>about 8</td></tr>
<tr><td>12 percent</td><td>about 6</td></tr>
</tbody>
</table>
<p>The rule is an estimate. It assumes a steady rate, which real life rarely provides, and it ignores taxes and fees, which would stretch every one of those timelines. It is a way of understanding what a rate means. It is not a forecast of what any account will do.</p>

<h2>What doubling does over a working life</h2>
<p>Take one hypothetical deposit: $10,000 set aside at age 29, with nothing added afterward.</p>
<table>
<thead><tr><th>Age</th><th>At a steady 4 percent</th><th>At a steady 8 percent</th></tr></thead>
<tbody>
<tr><td>29</td><td>$10,000</td><td>$10,000</td></tr>
<tr><td>38</td><td></td><td>$20,000</td></tr>
<tr><td>47</td><td>$20,000</td><td>$40,000</td></tr>
<tr><td>56</td><td></td><td>$80,000</td></tr>
<tr><td>65</td><td>$40,000</td><td>$160,000</td></tr>
</tbody>
</table>
<p>The rate doubled. The outcome did not double. It quadrupled, because the higher rate fit four doublings into the same 36 years where the lower rate fit two.</p>
<p>Two cautions belong right here. First, a higher rate is never free. Higher potential returns come with more risk and a rougher ride, which Lesson 3 covers. Second, nothing real grows in a straight line. Some years are up, some are down, and the order they arrive in matters.</p>

<h2>Time is the ingredient you cannot buy back</h2>
<p>Look at the right-hand column again. Half of the final amount arrived in the last nine years.</p>
<blockquote>The last doubling is worth as much as everything that came before it.</blockquote>
<p>This is why waiting is so expensive, and why the cost is so easy to miss. A person who starts at 38 instead of 29 does not lose the first nine years, when the balance was small. They lose the last doubling, when it was largest. In this example, that one delay is the difference between $160,000 and $80,000.</p>
<p>It is also why compounding rewards patience more than brilliance. The early years feel like nothing is happening. That is exactly when most people stop. The work in those years is not to do something clever. It is to keep going while the results are still too small to be exciting.</p>
<p>If this sounds familiar, it should. It is the same principle as becoming one percent better every day. Small, consistent gains look like nothing for a long time, and then they look like everything.</p>

<h2>The same math, pointed at you</h2>
<p>Compounding does not care which side of the interest you are on.</p>
<p>A credit card charging 24 percent doubles an unpaid balance in about three years. At 18 percent, about four. A person can hold savings earning 1 percent, which doubles in 72 years, while carrying a card balance that doubles in three. Both are compounding. They are compounding in opposite directions, and the fast one is winning.</p>
<p>This is why paying down high-interest debt is often the most reliable gain available. A rate you stop paying is a rate you no longer have to beat, and unlike a market return, it is certain.</p>

<h2>Your next one percent</h2>
<p>Find the rate on every account that pays you and every balance that charges you. Divide 72 by each. Write the doubling times side by side in the Workbook tab.</p>
<p>Most people have never seen their own money laid out this way. The shortest doubling time on your list, whichever direction it runs, is where your attention will do the most good.</p>
${DISCLAIMER}`,
  "workbook": {
    "reflection": "Where in your life has compounding already worked for you or against you, in money or in anything else? What did the early, unexciting stretch feel like?",
    "action": "List every account that pays you interest or returns and every balance that charges you interest. Write the rate beside each, divide 72 by it, and circle the shortest doubling time on the page.",
    "prompts": [
      "Accounts that pay me: name, rate, and doubling time (72 divided by the rate).",
      "Balances that charge me: name, rate, and doubling time.",
      "Which is compounding faster right now, what I own or what I owe?",
      "If I had started setting money aside five years ago, what would be different today? What does that tell me about the next five?",
      "What is one balance I could stop feeding or start paying down this month?",
      "What would help me keep going during the years when the results are too small to feel?"
    ]
  },
  "summary": [
    "Compounding means growth earns its own growth. It is the engine under nearly everything in personal finance.",
    "The Rule of 72: divide 72 by a rate to estimate the years it takes money to double. It is an estimate, not a forecast.",
    "Doubling the rate can quadruple the outcome over a long stretch, because it fits in more doublings.",
    "The last doubling is the largest. Waiting costs you the end of the curve, not the beginning.",
    "Higher potential returns always come with more risk, and nothing real grows in a straight line.",
    "Debt compounds too. A high-interest balance can double faster than almost any savings can grow.",
    "Paying down expensive debt is a gain you can count on."
  ]
};
