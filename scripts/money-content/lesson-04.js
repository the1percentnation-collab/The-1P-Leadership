// Aligned Money · Lesson 4: What You Keep
// Seeded to Firestore courses/aligned-money/modules/4 by scripts/seed-money.js.
// Rules for this course are in ./shared.js.

const { DISCLAIMER } = require('./shared');

module.exports = {
  "id": 4,
  "title": "What You Keep",
  "subtitle": "The three tax treatments, and why the mix matters more than the balance.",
  "pillar": "Lesson 4 · Taxes",
  "duration": "6 min read",
  "published": true,
  "html": `
<p>Two people retire on the same day with the same balance. One of them has noticeably more to live on.</p>
<p>It is not what they earned. It is not how well they invested. It is which kind of account the money was sitting in, because the tax rules attached to an account decide how much of that balance actually belongs to you.</p>
<p>Lessons 2 and 3 were about how money grows. This one is about what you keep. They are separate questions, and most people only ever ask the first.</p>
<p>One note before we start. This lesson describes how the broad categories work so you can understand your own accounts. Tax rules have limits, exceptions and conditions, and they change. Treat this as the overview that lets you ask a tax professional better questions.</p>

<h2>Bucket 1: taxed as you go</h2>
<p>Bank accounts and ordinary brokerage accounts.</p>
<p>You put in money you have already paid income tax on. Then you owe tax along the way on what it earns: interest in the year you receive it, dividends when they are paid, and gains when you sell something for more than you paid. Gains on investments held longer than a year are generally taxed at lower rates than ordinary income.</p>
<p><strong>The strength is access.</strong> There is no age requirement and no penalty for using it. This is the most flexible money you have.</p>
<p><strong>The cost is drag.</strong> Tax paid each year is money that never gets the chance to compound. Over a long stretch, that drag is larger than it looks.</p>

<h2>Bucket 2: taxed later</h2>
<p>Traditional 401(k)s, traditional IRAs, and similar retirement plans.</p>
<p>Contributions generally go in before income tax, which lowers your tax bill in the year you contribute. The growth is not taxed along the way. Then every dollar you take out in retirement, contributions and growth alike, is taxed as ordinary income.</p>
<p><strong>The strength is the break today,</strong> plus decades of growth with no annual tax drag. If your employer matches contributions, that match usually lands here too.</p>
<p><strong>The cost is that you have a partner in the account.</strong> Part of that balance belongs to future taxes, at whatever the rates are when you withdraw, and nobody knows what those will be. There are also rules about timing. Withdrawals before age 59 and a half generally bring a 10 percent penalty on top of the tax, with some exceptions. And under current rules, most people must begin taking required minimum distributions at age 73 whether they need the money or not.</p>

<h2>Bucket 3: taxed up front</h2>
<p>Roth IRAs and Roth 401(k)s.</p>
<p>You contribute money that has already been taxed, so there is no deduction today. It then grows untaxed, and qualified withdrawals are tax free. Qualified generally means you are at least 59 and a half and the account has been open at least five years. A Roth IRA has no required withdrawals during the original owner's lifetime.</p>
<p><strong>The strength is certainty.</strong> What you see on the statement is what you keep, no matter what tax rates do later.</p>
<p><strong>The cost is paying the tax now,</strong> and the limits. There are annual caps on contributions, and the ability to contribute directly to a Roth IRA phases out above certain incomes.</p>
<p>A few other tools can also produce tax-free money when their rules are followed. Health savings accounts, when used for qualified medical costs. Education savings plans, when used for qualified education costs. And the cash value inside certain permanent life insurance policies, which can generally be reached through policy loans without income tax as long as the policy stays in force and is structured within the tax rules. Each of these has its own conditions, costs and ways it can go wrong.</p>

<h2>The same balance, three different numbers</h2>
<p>Here is a deliberately simple illustration. Three people each have $500,000. Suppose, purely for the example, that withdrawals from a taxed-later account face a 20 percent tax.</p>
<table>
<thead><tr><th>Where the $500,000 sits</th><th>Roughly what is spendable</th></tr></thead>
<tbody>
<tr><td>Taxed later</td><td>$400,000</td></tr>
<tr><td>Taxed up front, qualified withdrawals</td><td>$500,000</td></tr>
<tr><td>Taxed as you go</td><td>Somewhere between, depending on the gains</td></tr>
</tbody>
</table>
<p>The real math is more involved, and the person in the first row received tax breaks along the way that the second person did not. This is not an argument that one bucket is better. It is a demonstration of one fact.</p>
<blockquote>The balance on your statement is not your number. Your number is what is left after the tax rules have their turn.</blockquote>

<h2>Now or later: the question underneath</h2>
<p>Choosing between taxed later and taxed up front comes down to one comparison. Is your tax rate today higher or lower than it will be when you withdraw?</p>
<ul>
<li>If you expect a lower rate in retirement, deferring the tax tends to favor you.</li>
<li>If you expect a higher rate later, paying it now tends to favor you.</li>
<li>If you honestly do not know, and almost nobody does, that uncertainty is itself an argument for not putting everything in one place.</li>
</ul>

<h2>Why the mix matters</h2>
<p>Most people build nearly all of their long-term savings in the second bucket, because that is what a workplace plan offers by default. That is not a mistake. It does mean their entire retirement income will be exposed to tax rates they cannot predict or control.</p>
<p>Holding money in more than one bucket gives you something valuable later: choice. In a year when your income is high, you can draw from the tax-free bucket. In a low year, you can draw from the taxed-later bucket at a lower rate. You get to manage your own tax bill instead of simply receiving it.</p>
<p>That is the alignment idea applied to taxes. The goal is not the biggest number. It is the most control over the number that is actually yours.</p>

<h2>Your next one percent</h2>
<p>In the Workbook tab, list your accounts and write "as you go", "later" or "up front" beside each. Add up each group.</p>
<p>You are not hunting for a perfect ratio. You are finding out whether the split you have was a decision or an accident. Take what you find to a tax professional before you move anything.</p>
${DISCLAIMER}`,
  "workbook": {
    "reflection": "Before this lesson, when you looked at a retirement balance, how much of it did you assume was yours to spend? What changes when you think of part of it as already spoken for?",
    "action": "Sort every account you have into the three buckets and total each one. Write down the one question about your own mix that you most want a tax professional to answer.",
    "prompts": [
      "Taxed as you go: my accounts and the total.",
      "Taxed later: my accounts and the total.",
      "Taxed up front: my accounts and the total.",
      "What share of my long-term savings sits in each bucket? Did I choose that, or did it happen by default?",
      "Do I expect my tax rate in retirement to be higher, lower or about the same as today? What is that guess based on?",
      "Does my employer offer a Roth option in the workplace plan? If I do not know, who can I ask this week?",
      "The question I will bring to a tax professional."
    ]
  },
  "summary": [
    "How money grows and how much of it you keep are separate questions. Most people only ask the first.",
    "Taxed as you go: bank and brokerage accounts. Flexible, with tax drag every year.",
    "Taxed later: traditional 401(k)s and IRAs. A break today, with every withdrawal taxed as income later.",
    "Taxed up front: Roth accounts. No deduction today, and qualified withdrawals are tax free.",
    "The balance on a statement is not your number. Your number is what remains after tax.",
    "Nobody knows future tax rates, which is a reason not to hold everything in one bucket.",
    "Money in more than one bucket gives you choice later over which to draw from and when."
  ]
};
