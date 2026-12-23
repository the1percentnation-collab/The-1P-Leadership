// The Financial Preparedness Audit: the review a financial professional
// would walk someone through, as yes-or-no questions about what they could
// prove today. It asks; it does not advise. The report lists every question
// the person could not confirm, which is the point of it.
export default {
  slug: 'financial-audit',
  title: 'The Financial Preparedness Audit',
  category: 'money',
  mode: 'score',
  audit: true,
  minutes: 6,
  hook: 'You think you are covered. Could you prove it?',
  short: 'The review a financial professional would walk you through: budget, reserves, income, family protection, retirement and the documents that hold it together.',
  intro: 'Answer for what you could prove today, not what you assume is handled. If a question does not apply to your life, such as having no debt or no spouse, answer Yes.',
  disclaimer: 'This audit is for educational purposes only and is not financial, legal, tax or investment advice. It asks questions and does not recommend any product or strategy. Talk with a licensed professional about your situation.',
  // Shown top to bottom. Values stay on the 1 to 5 scale every assessment
  // is scored on: proof is full marks, an assumption is half.
  scale: [
    { value: 5, label: 'Yes, and I could prove it today' },
    { value: 3, label: 'I think so' },
    { value: 2, label: 'Not sure' },
    { value: 1, label: 'No' }
  ],
  dimensions: [
    {
      key: 'cashFlow',
      label: 'Cash Flow and Budget',
      desc: 'Knowing what comes in, what goes out and what is left, in real numbers.',
      goal: 'Know my real monthly numbers, in writing',
      why: 'Every other part of a financial plan is funded by the gap between what you earn and what you spend. If you cannot name that gap, you cannot plan with it.',
      levels: {
        low: 'You are running your household on a feeling, not a number. Most people do, and most of them believe they have a rough handle on it. The questions you could not answer here are the ones every other financial decision depends on.',
        mid: 'You know the outline of your money, but not the figures. A rough idea feels like control until a decision needs an exact number. The distance between what people think they spend and what they actually spend is often the first surprise in a professional review.',
        high: 'You know your numbers and you could show them. That is the foundation everything else on this audit is built on, and fewer people have it than say they do.'
      },
      reflect: 'If someone asked me to prove what my household costs each month, what would I hand them?',
      leverage: 'You already know your real margin. Use that number to decide how much attention your weakest area can get each month.',
      actions: [
        'This weekend, pull your last three months of bank and card statements and write down the real monthly total. Compare it to the number you had in your head.',
        'Before the end of the week, write down your take-home income for the last twelve months and what you saved from it. Work out the percentage.',
        'Within the next seven days, list your fixed monthly bills in one column and everything else in another, and total each one.'
      ]
    },
    {
      key: 'reserves',
      label: 'Reserves and Debt',
      desc: 'What you could fall back on, what you owe and when you will be free of it.',
      goal: 'Know my months of reserves and my debt-free date',
      why: 'Reserves decide whether a bad month is an inconvenience or a crisis. Debt decides how much of your future income is already spoken for.',
      levels: {
        low: 'One surprise would likely land on a card or a loan, and you may not know the true cost of what you already owe. Neither is unusual. Both stay invisible until the month something goes wrong.',
        mid: 'You have some cushion and a general sense of your balances. What is missing is the exact picture: how many months you could really last, and the date the debt ends. Without those two numbers it is hard to know whether you are gaining ground.',
        high: 'You know how long you could last and exactly what you owe. That gives you room to make decisions calmly instead of under pressure.'
      },
      reflect: 'If my income stopped on the first of next month, on what date would the money run out?',
      leverage: 'Reserves buy you time to think. Use that time to get a clear answer on your weakest area before something forces the question.',
      actions: [
        'Tonight, add up the cash you could reach within a week and divide it by one month of household expenses. Write down the number of months.',
        'This weekend, list every debt on one page with its balance, interest rate and minimum payment.',
        'Within the next seven days, request your free credit report and read every line of it.'
      ]
    },
    {
      key: 'income',
      label: 'Income Protection',
      desc: 'What happens to your household if you cannot earn for a while.',
      goal: 'Know how my bills get paid if I cannot work',
      why: 'Your ability to earn is very likely the largest asset you have. Most households insure the house and the car, and leave the income that pays for both unexamined.',
      levels: {
        low: 'If you could not work, you do not currently know how the bills would be paid. Most people assume work or savings would cover it and have never checked what either would actually provide, or for how long.',
        mid: 'You have some protection and a partial picture of it. The details are where plans fail: what the coverage pays, when it starts, how long it lasts and what a major medical bill would do to your savings.',
        high: 'You know what would replace your income and what a health event could cost you. That is a question most households have never answered.'
      },
      reflect: 'If I could not work for a year starting tomorrow, what would my family have to give up, and in what order?',
      leverage: 'Knowing your income is protected lets you take a longer view. Bring that same level of proof to your weakest area.',
      actions: [
        'This week, find out whether you have disability coverage, through work or on your own, and write down what it pays, when it starts and how long it lasts.',
        'This weekend, look up the deductible and the out-of-pocket maximum on your health plan and write both numbers down.',
        'Tonight, write down how many months your household could run if your income stopped, and what you based that number on.'
      ]
    },
    {
      key: 'family',
      label: 'Family and Spouse Protection',
      desc: 'What the people who depend on you would actually have, and whether they could find it.',
      goal: 'Know exactly what my family would have without me',
      why: 'This is the one part of a plan you will never see work. The people you love find out whether it was enough on the worst day of their lives.',
      levels: {
        low: 'Right now you cannot say what your family would receive, whether it would be enough, or whether they could find it. Most people carry a number in their head that has never been checked against what their family would actually need.',
        mid: 'There is coverage in place, and you believe it is about right. Belief is the weak point. Coverage tied to a job, a number chosen years ago, or a spouse who does not know where anything is kept are the gaps that show up most often.',
        high: 'You know what your family would receive, it has been measured against what they would need, and they could find it. That is real protection, not assumed protection.'
      },
      reflect: 'If I were gone tomorrow, what would the next twelve months look like for the people I love?',
      leverage: 'You have done the hard thinking for the people you love. Let that be the reason you finish the job in your weakest area.',
      actions: [
        'This week, find every life insurance policy you have, including any through work, and write down the amount, the owner and the beneficiary on each.',
        'This weekend, add up what your family would have to cover without you: the mortgage or rent, debts, education and the years of income they would lose. Put that total next to your coverage.',
        'Within the next seven days, sit down with your spouse or the person who would step in for you and show them where every account, policy and password is kept.'
      ]
    },
    {
      key: 'retirement',
      label: 'Retirement Plan',
      desc: 'Whether you have a number, a date and proof that you are on pace to reach them.',
      goal: 'Know my retirement number and whether I am on pace',
      why: 'Retirement is the one goal you cannot borrow for and cannot redo. Whether you are on pace is a math question, and most people have never seen the math.',
      levels: {
        low: 'You are saving toward a retirement you have not defined, or you have not started. Without a number and a projection there is no way to know whether what you are doing is enough, and every year without an answer leaves less time to change it.',
        mid: 'You are contributing, and you assume it will work out. That assumption has probably never been tested against a real number, a real date and the taxes you will owe on the way out.',
        high: 'You have a number, a projection and an understanding of how the income would work. Very few people can say that. Keep testing it as your life changes.'
      },
      reflect: 'At my current pace, what does my life look like at 70, and do I know that or am I hoping?',
      leverage: 'You think in decades. Apply that patience to your weakest area, where the payoff is just as real and far less visible.',
      actions: [
        'This week, log in to every retirement account you have and write down each balance, what you contribute and what your employer adds.',
        'This weekend, write down the age you want work to become optional and the monthly income you would want at that age.',
        'Within the next 30 days, ask a licensed professional to show you a projection of whether your current pace reaches that number.'
      ]
    },
    {
      key: 'documents',
      label: 'Documents and Plan',
      desc: 'The legal documents and the written plan that make everything else hold together.',
      goal: 'Get my documents and written plan current',
      why: 'Accounts and policies are parts. A will, named decision makers, current beneficiaries and one written plan are what turn the parts into something your family can use.',
      levels: {
        low: 'The documents that carry out your wishes are missing or out of date, and nothing ties your finances into one plan. If something happened, a court and a stack of old forms could end up making decisions you meant to make yourself.',
        mid: 'Some of this is done, and some of it was done years ago for a different version of your life. An old beneficiary form can still pay whoever it names, and a will that was never finished protects no one. Without one written plan, no one has checked how the pieces fit.',
        high: 'Your documents are current, your beneficiaries are checked and your plan is in writing. Your family would not have to guess. Review it after every major life change.'
      },
      reflect: 'If I could not speak for myself next week, who would decide for me, and is that written down anywhere that counts?',
      leverage: 'You finish the uncomfortable paperwork. Bring that follow-through to your weakest area this month.',
      actions: [
        'Tonight, write down whether you have a signed will, a financial power of attorney and a healthcare directive, and the date on each.',
        'Over the next seven days, log in to every account and policy that has a beneficiary and write down who is named.',
        'Within the next 30 days, book a full review with a licensed professional and bring the list of everything you could not confirm on this audit.'
      ]
    }
  ],
  questions: [
    { dim: 'cashFlow', text: 'Do you have a written budget for this month, and are you following it?' },
    { dim: 'cashFlow', text: 'Do you know, within $100, what it costs to run your household for one month?' },
    { dim: 'cashFlow', text: 'Do you know what percentage of your income you saved over the last twelve months?' },
    { dim: 'cashFlow', text: 'If your income dropped by a quarter next month, do you already know what you would cut?' },

    { dim: 'reserves', text: 'Could you cover three months of household expenses from savings alone, without borrowing or touching retirement money?' },
    { dim: 'reserves', text: 'Do you know the date you will be completely out of debt, not counting a mortgage?' },
    { dim: 'reserves', text: 'Do you know the interest rate on every balance you carry?' },
    { dim: 'reserves', text: 'Have you read your full credit report in the last twelve months?' },

    { dim: 'income', text: 'If an illness or injury kept you from working for a year, do you know where your income would come from?' },
    { dim: 'income', text: 'Do you know what your disability coverage would pay each month, when it would start and how long it would last?' },
    { dim: 'income', text: 'If you lost your job or your biggest source of income tomorrow, do you know how many months your household could last?' },
    { dim: 'income', text: 'Do you know the most a serious medical event could cost you out of pocket this year?' },

    { dim: 'family', text: 'If you died tonight, do you know the exact amount the people who depend on you would receive?' },
    { dim: 'family', text: 'Has anyone calculated what your family would need to keep their home and their plans without your income?' },
    { dim: 'family', text: 'Would your life insurance stay in force if you left your job tomorrow?' },
    { dim: 'family', text: 'If your spouse or partner died tonight, do you know what it would cost to replace everything they do for your household?' },
    { dim: 'family', text: 'Could your spouse, or the person who would step in for you, find and open every account and policy within a day?' },

    { dim: 'retirement', text: 'Do you know the total amount you need saved to retire the way you want?' },
    { dim: 'retirement', text: 'Have you seen a projection showing whether your current savings pace will get you there?' },
    { dim: 'retirement', text: 'Do you know how much monthly income your savings would produce if you stopped working at 65?' },
    { dim: 'retirement', text: 'Do you know how each of your retirement accounts will be taxed when you take money out?' },
    { dim: 'retirement', text: 'If you died first, do you know what your spouse would have to live on in retirement?' },

    { dim: 'documents', text: 'Do you have a signed will that reflects your life as it is today?' },
    { dim: 'documents', text: 'Have you legally named who makes financial and medical decisions for you if you cannot?' },
    { dim: 'documents', text: 'Have you checked the beneficiary on every account and policy in the last two years?' },
    { dim: 'documents', text: 'Do you have one written financial plan that ties all of this together?' },
    { dim: 'documents', text: 'Has a licensed professional reviewed your whole financial picture in the last twelve months?' }
  ],
  bands: [
    {
      min: 0,
      label: 'Exposed',
      summary: 'Most of what your family is counting on is either not in place or not something you could prove today. That is the most common result on this audit, because almost no one has ever been walked through these questions. You do not have a discipline problem. You have a list of unanswered questions, and now you can see every one of them.'
    },
    {
      min: 50,
      label: 'Partly Covered',
      summary: 'You have real pieces in place, held together by a lot of "I think so." That is the dangerous middle: enough done to feel prepared, not enough confirmed to know. Every assumption on your list is a question your family would have to answer without you.'
    },
    {
      min: 75,
      label: 'Prepared',
      summary: 'You can prove most of what you are counting on, which puts you ahead of most households. The few items left on your list are the kind that stay open for years. Close them, then put a full review on the calendar once a year so this stays true.'
    }
  ],
  related: ['financial-readiness', 'legacy-protection', 'money-mindset'],
  cta: {
    label: 'Request a conversation',
    href: '/financial-services#insurance',
    heading: 'Want someone to walk this list with you?',
    text: 'Bring your list to a licensed professional you trust. If you would like to start with us, the first conversation is about your situation: about thirty minutes, by phone or on Zoom, and you will not be asked to decide anything on that call.'
  }
};
