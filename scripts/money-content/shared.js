// Aligned Money · the lines every lesson carries.
//
// Aligned Money is general financial education offered free in the Courses
// section. It supports Aligned Wealth, the financial services company, so the
// wording is held to the same rules as /financial-services.html
// (tests/money-course.test.cjs checks every lesson):
//   - Education only. No product is recommended and no return is promised.
//     Every number is a round hypothetical and says so.
//   - Investment planning is not offered yet, so no lesson invites anyone to
//     invest with us. The only invitation is a conversation about protection,
//     and the Financial Readiness Score.
//   - Never "financial advisor", "financial planner" or "wealth manager". The
//     approved wording is Licensed Financial Services Professional.
//   - Original writing. No other company's name, slides or slogans.
// Brand voice: grounded, clear, no hype, no em dashes.

const DISCLAIMER = `
<hr>
<p><small><strong>For education only.</strong> Aligned Money is general financial education. It is not tax, legal, investment or insurance advice, and it does not recommend any product or strategy for you. Examples use round, hypothetical numbers that are not a prediction or a guarantee, and they leave out taxes, fees and the ups and downs of real markets. Rules and limits change, so confirm the details with a licensed professional before you act. Insurance is offered by a Licensed Financial Services Professional through Aligned Wealth, a separate company from The One Percent Nation. No investment products or services are offered through this course.</small></p>`;

module.exports = { DISCLAIMER };
