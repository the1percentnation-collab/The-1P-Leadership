// Aligned Money · Lesson 3: Three Ways Money Grows
// Seeded to Firestore courses/aligned-money/modules/3 by scripts/seed-money.js.
// Rules for this course are in ./shared.js.

const { DISCLAIMER } = require('./shared');

module.exports = {
  "id": 3,
  "title": "Three Ways Money Grows",
  "subtitle": "Fixed, variable and indexed, and the trade each one asks of you.",
  "pillar": "Lesson 3 · Growth",
  "duration": "6 min read",
  "published": true,
  "html": `
<p>Lesson 2 showed what a rate does over time. The natural next question is where rates come from. Why does one account pay 1 percent while another might gain 15 percent one year and lose 20 the next?</p>
<p>The vocabulary makes this feel harder than it is. Accounts, funds, policies, plans. It sounds like a hundred different things. Underneath, there are only three ways money grows. Learn to tell them apart and most of the noise sorts itself out.</p>

<h2>1. Fixed growth</h2>
<p>Someone agrees to pay you a stated rate. Savings accounts, money market accounts, certificates of deposit and fixed annuities all work this way.</p>
<p><strong>What you get:</strong> certainty. You know the rate. Your balance does not fall because a market had a bad year. Bank deposits are also insured up to federal limits.</p>
<p><strong>What you give up:</strong> growth. Fixed rates are usually modest, and the quiet risk is inflation. If prices rise 3 percent a year and your money earns 1 percent, your balance is going up while what it can buy is going down. You are losing ground slowly, and it never shows up as a loss on a statement.</p>
<p><strong>The job it does well:</strong> holding money you will need soon and cannot afford to see shrink. Your emergency fund lives here. So does a down payment you plan to use next year.</p>

<h2>2. Variable growth</h2>
<p>Your money is invested in things whose value moves: stocks, bonds, and the mutual funds and exchange-traded funds that hold baskets of them. Most workplace retirement plans are built from these.</p>
<p><strong>What you get:</strong> the full upside. Over long periods, this is where the most growth has historically come from, and it is how most people outpace inflation.</p>
<p><strong>What you give up:</strong> certainty. You take the losses along with the gains. There is no floor. You can end a year, or several, with less than you started with, and past results do not tell you what comes next.</p>
<p>There is a second risk here that is easy to overlook, and it is about timing. A 30 percent drop when you are 35 is unpleasant, but you have decades to recover and you are buying at lower prices the whole way down. The same drop at 64, a year before you planned to start withdrawing, is a different event. You have less time, and you may be forced to sell low to pay your bills.</p>
<p><strong>The job it does well:</strong> growing money over a long horizon, held by someone who can leave it alone through the bad years.</p>

<h2>3. Indexed growth</h2>
<p>This is the least understood of the three, so it gets the most careful explanation.</p>
<p>Indexed products are issued by insurance companies. The two common forms are fixed indexed annuities and indexed universal life insurance. Your money is not invested in the market. Instead, the company credits interest to your account based on how a market index performed over a period, within limits set by the contract.</p>
<p>Those limits run in both directions:</p>
<ul>
<li><strong>A floor.</strong> Often zero. If the index falls, the interest credited for that period does not go below the floor.</li>
<li><strong>A ceiling on the upside.</strong> This can be a cap (the most that can be credited), a participation rate (the share of the index gain you receive) or a spread (an amount subtracted first). If the index rises 18 percent and the cap is 9 percent, 9 is what is credited.</li>
</ul>
<p><strong>What you get:</strong> credited interest that does not go negative when the index does, with more growth potential than a typical fixed rate.</p>
<p><strong>What you give up:</strong> part of the gain in strong years, and flexibility. These are long-term contracts. They carry costs and charges that can reduce the value even in a year when the floor applies, they often have surrender periods with penalties for leaving early, and their limits can be changed by the company over time. Every guarantee depends on the financial strength of the insurer that issues it. They are also more complicated than the other two, and the details vary a great deal from one contract to the next.</p>
<p><strong>The job it does well:</strong> for the right person, protecting money from market drops while leaving some room to grow. Whether you are that person is a question for a licensed professional who has looked at your whole picture, not something a lesson can settle.</p>

<h2>Side by side</h2>
<table>
<thead><tr><th></th><th>Fixed</th><th>Variable</th><th>Indexed</th></tr></thead>
<tbody>
<tr><td>Growth potential</td><td>Lower</td><td>Higher</td><td>In between</td></tr>
<tr><td>Can it lose value in a down market?</td><td>No</td><td>Yes</td><td>Credited interest has a floor; costs still apply</td></tr>
<tr><td>Main risk</td><td>Inflation</td><td>Market loss and timing</td><td>Limited upside, costs, complexity</td></tr>
<tr><td>Access</td><td>Usually easy</td><td>Usually easy, tax rules aside</td><td>Often restricted for years</td></tr>
</tbody>
</table>
<blockquote>No way of growing money is free. Each one charges you in a different currency.</blockquote>
<p>Fixed charges you in growth. Variable charges you in certainty. Indexed charges you in upside and flexibility. Anyone who describes one of the three as having no downside is leaving something out.</p>

<h2>Give every dollar a job</h2>
<p>Arguing about which of the three is best misses the point. The useful question is what each dollar is for.</p>
<ul>
<li>Money you will need within two or three years has one job: be there. That points toward fixed.</li>
<li>Money you will not touch for fifteen or twenty years has a different job: outgrow inflation. That is where variable growth has room to recover from bad years.</li>
<li>Money that must not go backward but still needs to grow sits between those two, and that is the space indexed products were designed for.</li>
</ul>
<p>Most sound plans use more than one method, because most people have more than one job for their money. The mistake is not choosing the wrong one. It is putting all of your money in a single method without ever having decided to.</p>

<h2>Your next one percent</h2>
<p>Go back to the accounts you listed in Lesson 2. Beside each one, write F, V or I in the Workbook tab. Then write what that money is for and roughly when you will need it.</p>
<p>You are looking for mismatches. Next year's tuition sitting in a stock fund. Twenty-year money sitting in an account that earns less than inflation. You do not need to fix them today. You need to see them.</p>
${DISCLAIMER}`,
  "workbook": {
    "reflection": "How do you honestly feel when an account balance drops? What does that reaction tell you about how much movement you can live with, as opposed to how much you think you should be able to handle?",
    "action": "Label every account you own as fixed, variable or indexed. Beside each, write the job that money has and when you expect to need it. Mark any account where the method and the job do not match.",
    "prompts": [
      "My accounts, each labeled F, V or I.",
      "For each account: what is this money for, and when will I need it?",
      "Roughly what share of my total sits in each of the three methods? Was that split a decision or a default?",
      "Where is short-term money exposed to market swings, or long-term money earning less than inflation?",
      "What did I believe about one of these three methods before this lesson that I now see differently?",
      "What questions do I want to ask a licensed professional about my own mix?"
    ]
  },
  "summary": [
    "Nearly everything you can put money into grows in one of three ways: fixed, variable or indexed.",
    "Fixed growth gives certainty and gives up growth. Its quiet risk is inflation.",
    "Variable growth gives the full upside and the full downside. Timing matters most close to when you need the money.",
    "Indexed products credit interest based on an index, with a floor and a limit on the upside. They carry costs, restrictions and complexity.",
    "No method is free. Each one charges you in growth, certainty, or upside and flexibility.",
    "Match the method to the job each dollar has and to when you will need it.",
    "The common mistake is ending up in one method by default instead of by decision."
  ]
};
