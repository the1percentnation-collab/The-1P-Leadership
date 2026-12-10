// Money Notes · per-note settings that cannot live in the prose.
//
// Each note is a markdown file beside this one. Keyed by the `slug` in its
// frontmatter, an entry here can carry:
//
//   lesson  The Aligned Money lesson (scripts/money-content) that goes deeper
//           on the same idea. The note ends with a one-line pointer to it.
//           That pointer is the path: a note is three minutes, the free
//           course is the full picture, and the course ends with an invitation
//           to a conversation with Aligned Wealth.
//
// Adding a note is a new markdown file and an entry here, then
// `node build-reads.js` for the public pages. The Firestore copy is written
// by the Seed The Focus Tax workflow on merge (it seeds every series).
//
// Rules for this series, checked by tests/reads.test.cjs:
//   - General education only. No product is recommended, no return is
//     promised, and every number is a round hypothetical.
//   - Never the titles "financial advisor", "financial planner" or "wealth
//     manager". The approved wording is Licensed Financial Services
//     Professional.
//   - Original writing. No other company's name, slides or slogans.
// Brand voice: grounded, clear, no hype, no em dashes.

module.exports = {
  'successful-on-paper': { lesson: 1 },
  'the-rule-of-72': { lesson: 2 },
  'three-ways-money-grows': { lesson: 3 },
  'taxed-now-later-or-up-front': { lesson: 4 },
  'protect-the-engine': { lesson: 5 },
  'the-order-matters': { lesson: 6 }
};
