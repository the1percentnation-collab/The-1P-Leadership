# Search: how the public pages are set up to be found

What a search engine needs from this site, and where each piece lives.

## Each assessment is its own page

`/assessments/<slug>` used to be one file for all of them. Now
`scripts/build-assessment-pages.mjs` writes `public/assessments/<slug>.html`
for every assessment in `public/js/assessments-data.js`, each with its own
title, description, canonical, share preview and structured data, the intro in
the HTML, and a "what this measures" section under the intro.

After adding or editing an assessment:

    node scripts/build-assessment-pages.mjs

Commit the output, and add the new URL to `public/sitemap.xml`.
`tests/assessment-pages.test.mjs` fails if either is missed. The words that
lead each browser title are in `SEARCH_LABELS` in the build script.

Hosting serves a real file before a rewrite, so the built page wins. The
`/assessments/**` rewrite to `assessment.html` stays as the fallback for an
unknown slug. That shell is marked noindex.

## Service pages by search phrase

| Page | The search it answers | Lead step |
| --- | --- | --- |
| `/life-coach-oklahoma-city` | life coach Oklahoma City, life coach Edmond | Book a call, Alignment Scorecard |
| `/executive-coaching-oklahoma-city` | executive, leadership or business coach OKC | Alignment Audit request |
| `/speaking` | keynote speaker Oklahoma City | Speaking inquiry form |
| `/how-to-become-a-life-coach-in-oklahoma` | become a life coach Oklahoma, life coach certification Oklahoma | `/clc` |
| `/clc` | life coach certification online | Enroll or inquire |
| `/corporate` | leadership training, corporate programs | Alignment Audit request |
| `/financial-services` | life insurance (Aligned Wealth) | Request a conversation |
| `/life-insurance-agents` | join a life insurance team, life insurance agent opportunity | Book a 30-minute call |

These are plain HTML files like the rest of the site. Keep prices, packages
and any claim about results to what the main pages already say.

## What stays out of search

Staff and member pages carry `<meta name="robots" content="noindex">`, and so
do sign-in, the course player and the reader. `robots.txt` leaves them
crawlable on purpose: a crawler has to fetch a page to see the tag.
`tests/seo.test.cjs` pins this.

## Outside the repo

Google Search Console and a Google Business Profile are account steps for the
owner. Neither existed on Jan 1, 2027. Search Console is where to submit
`https://the1pnation.com/sitemap.xml` and to see which pages Google has
indexed.
