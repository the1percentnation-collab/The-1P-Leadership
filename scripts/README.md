# Admin scripts

One-off migrations and seeds that run against Firestore with Admin
credentials, from your machine. They are not deployed and nothing calls them
automatically.

## One-time setup

```bash
cd scripts
npm install
```

Then authenticate, using **either** option.

**a) A service account key.** In the Firebase Console, go to Project settings →
Service accounts → Generate new private key. Save the JSON somewhere outside
this repo (it is a credential, do not commit it), then:

```bash
export GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/key.json
```

**b) Your own Google account,** if you have the gcloud CLI installed:

```bash
gcloud auth application-default login
```

The project (`the-1p-leadership`) is read from `.firebaserc` automatically by
`lib/init.js`. Option (b) is why that matters: an application-default
credential carries no project id, so without it a script cannot tell which
project it is pointed at.

The two scripts you actually need to run, `fix-clc-slugs.js` and
`seed-clc.js`, both print the project before doing anything and prove the
credentials work before they write. The three unrun seeds
(`seed-booking.js`, `seed-resale-products.js`, `seed-financial-partner.js`)
still call `admin.initializeApp()` bare, so they need option (a), a service
account key. Move them onto `lib/init.js` before running any of them.

## The scripts

| Script | What it does | Run it? |
|---|---|---|
| `fix-clc-slugs.js` | Moves the Leader Coach off the `1p-clc` slug onto `1p-clc-leader` with its lessons, members and purchases; resets `1p-clc` to the Life Coach identity; archives the superseded `silence-the-voice` draft. | **Yes, once.** See below. |
| `seed-clc.js` | Writes the 8 written modules, the 48-question exam bank, the FOUNDING coupon and certification config for the $3,497 Life Coach program. | **Yes, once — but only AFTER `fix-clc-slugs.js`.** It refuses to run before that and tells you so. |
| `seed-brief.js` | Writes The One Percent Brief course ($12/month subscription) and one module per file in `brief-content/`. Brief 1 is published, the rest are drafts. Re-runs never change status, price or a brief's published state. | **Automatic.** The *Seed The One Percent Brief* workflow runs it on every push to `main` that touches the briefs or the seed, and can be run by hand from the Actions tab. |
| `seed-brief-campaigns.js` | Writes three CRM campaign drafts for The One Percent Brief's free window (launch, one week left, final day). Each goes to all contacts and skips anyone already enrolled in the Brief. Never sends, and never touches a campaign that is sending or sent. | **Automatic.** The *Seed The One Percent Brief campaigns* workflow runs it on every push to `main` that touches the seed. Send each draft by hand from `/campaigns.html` on the date shown. |
| `seed-audiobook-campaign.js` | Writes the *I Can't Audiobook Launch* campaign draft in the branded layout, with the "Now in Audio" banner. It goes to all contacts and skips anyone whose library already holds the audiobook. Never sends, and never touches the campaign once it is sending or sent. | **Automatic.** The *Seed the I Can't audiobook campaign* workflow runs it on every push to `main` that touches the seed. Open it in `/campaigns.html`, press *Send test to me*, then *Send now*. |
| `approve-campaigns.js` | Approves campaign drafts by id, the same change the Approve button in `/campaigns.html` makes. Only drafts are touched, nothing is sent, and it is a dry run unless `--apply` is passed. | **Through `campaign-approvals.txt`**, when you want a draft approved away from the admin page: add its id to that file in a pull request. The *Approve campaigns* check on the pull request is a dry run that shows what would be approved; merging approves it. It can also be run by hand from the Actions tab. Undo with *Back to draft* in `/campaigns.html`. |
| `set-campaign-send-times.js` | Sets a campaign's send time by id, the same change the send time field in `/campaigns.html` makes. Only a draft or approved campaign is touched; it never approves or sends, and it is a dry run unless `--apply` is passed. | **Through `campaign-send-times.txt`**: add a line with the id and a time that carries its offset (`2026-11-11T09:00:00-05:00`) in a pull request. The *Schedule campaigns* check is a dry run showing the old and new time; merging saves it. Change or clear it afterwards in `/campaigns.html`. |
| `seed-focus-tax.js` | Writes both essay series to Firestore, The Focus Tax from `focus-tax-content/` and Money Notes from `money-notes-content/` (`reads/{series}`, public archive list; `essays/{slug}`, full text for members), removes essays no longer in the folder, and keeps the old course record retired. | **Automatic.** The *Seed The Focus Tax* workflow runs it on every push to `main` that touches the essays or the seed, and can be run by hand from the Actions tab. |
| `seed-money.js` | Writes Aligned Money, the free six-lesson financial education course, and one module per file in `money-content/`. Created as coming-soon. Re-runs never change status, price or a lesson's published state. | **Automatic.** The *Seed Aligned Money* workflow runs it on every push to `main` that touches the lessons or the seed. Read it in preview, then set it live in `/manage-courses.html`. |
| `seed-mindset.js` | Writes Mindset Foundations ($197), the first core self-paced course, and one module per file in `mindset-content/`: Start Here with the baseline, five foundations, and the 1% Challenge with a 28-day tracker. Every lesson is created as a **draft** and the course as coming-soon, so nothing shows on the site. Re-runs never change status, price or a lesson's published state. | **Automatic.** The *Seed Mindset Foundations* workflow runs it on every push to `main` that touches the lessons or the seed. Read it in preview, publish modules 0-6 with the *Publish course modules* workflow, then set it live in `/manage-courses.html`. |
| `seed-performance.js` | Writes Performance & Discipline ($247), the second core self-paced course, and one module per file in `performance-content/`: Start Here with the baseline, five systems, and the 1% Challenge with a 28-day tracker. Shares its rules with `seed-mindset.js` through `lib/seed-core-course.js`: lessons arrive as **drafts**, the course as coming-soon, and re-runs never change status, price or a lesson's published state. | **Automatic.** The *Seed Performance & Discipline* workflow runs it on every push to `main` that touches the lessons or the seed. Read it in preview, publish modules 0-6 with the *Publish course modules* workflow, then set it live in `/manage-courses.html`. |
| `seed-business.js` | Writes Business Alignment ($297), the third core self-paced course, and one module per file in `business-content/`: Start Here with the twelve-statement Business Alignment Audit, six modules, and the 1% Challenge with a 28-day tracker. Follows the same rules as the other core courses (`lib/seed-core-course.js`): lessons arrive as **drafts**, the course as coming-soon, and re-runs never change status, price or a lesson's published state. | **Automatic.** The *Seed Business Alignment* workflow runs it on every push to `main` that touches the lessons or the seed. Read it in preview, publish modules 0-7 with the *Publish course modules* workflow, then set it live in `/manage-courses.html`. |
| `seed-faith.js` | Writes Faith & Leadership ($197), the fourth core self-paced course, and one module per file in `faith-content/`: Start Here with the eight-statement baseline, four groundings, and the 1% Challenge with a 28-day tracker. Written from a Christian perspective, with Scripture paraphrased and cited by book and chapter. Follows the same rules as the other core courses (`lib/seed-core-course.js`): lessons arrive as **drafts**, the course as coming-soon, and re-runs never change status, price or a lesson's published state. | **Automatic.** The *Seed Faith & Leadership* workflow runs it on every push to `main` that touches the lessons or the seed. Read it in preview, publish modules 0-5 with the *Publish course modules* workflow, then set it live in `/manage-courses.html`. |
| `seed-money-sequence.js` | Writes the five-email follow-up sequence for Money Notes readers, triggered by the `Reads: Money Notes` tag. Created **paused**, so it enrolls nobody and sends nothing. Re-runs rewrite the copy and never change whether it is on. | **Automatic.** The *Seed Money Notes sequence* workflow runs it on every push to `main` that touches the seed. Switch it on at `/sequences.html` after the copy is reviewed and Aligned Money is live. |
| `seed-lead-sequences.js` | Writes the eight follow-up sequences for new leads and recruits: Alignment Audit requests and bookings, Priority Leads, Team Focus Tax reports, and the coach, financial, undecided and Indeed recruiting tracks. All created **paused**. Re-runs never change whether one is on and never overwrite copy edited in the CRM. `--print` writes the copy as a readable page. | **Automatic.** The *Seed lead and recruit sequences* workflow runs it on every push to `main` that touches the script. See `docs/crm-lead-sequences.md`. |
| `seed-recruit-stage-sequences.js` | Writes the eight sequences that follow a recruit through the recruiting pipeline, one per stage of the financial and coaching tracks (`docs/crm-recruiting.md`). All created **paused**. Re-runs never change whether one is on and never overwrite copy edited in the editor. | **Automatic.** The *Seed recruiting stage sequences* workflow runs it when the script changes on `main`. |
| `seed-followup-sequences.js` | Writes the five follow-up sequences: after a delivered Audit scorecard, a speaking request, an insurance inquiry, a first purchase, and a lead that has gone quiet for 30 days (`docs/crm-followup-sequences.md`). All created **paused**; a re-run never flips a switch or overwrites copy edited in the CRM. `--print` writes `docs/crm-followup-sequence-copy.md`. |
| `build-reads.js` | Generates the public `/reads` pages from the same markdown: the archive and one page per essay with its opening. `--check` reports stale pages. | **Yes**, after editing an essay. Commit the output. |
| `upload-book.js` | Uploads an EPUB (and cover) to the digital library and writes `books/{id}`. See `docs/digital-library.md`. | **Yes**, once the final EPUB is ready, and again for each new edition. |
| `setup-digital-library.js` | Makes the I Can't bundle digital, creates the paperback option, and adds the book to everyone already enrolled. | **Yes, once** after the first upload. Dry run by default; `--apply` writes. |
| `seed-booking.js` | Writes `config/booking` with the Zoom scheduler URL. | Optional. `/book-a-call.html` already works from a hardcoded fallback. |
| `seed-resale-products.js` | Creates the A.L.I.G.N. client workbook, assessment and six-week program as draft products. | Not yet. They have no content or final pricing. |
| `seed-financial-partner.js` | Creates the financial services partner company and its waitlist products. | Not yet. The partner name is still a placeholder. |

## Running the CLC slug fix

This is the one to run now. It is destructive, so it defaults to a dry run.

```bash
cd scripts
node fix-clc-slugs.js            # prints the plan, writes nothing
node fix-clc-slugs.js --apply    # commits it
```

Read the dry-run output first and confirm the project name at the top is
`the-1p-leadership`. The apply pass copies the Leader Coach lessons and
verifies they landed before deleting the originals, so a failure partway
through leaves the old data intact. Running it a second time aborts on an
identity check rather than doing anything twice.

Back up first if you want belt and braces:

```bash
gcloud firestore export gs://the-1p-leadership.appspot.com/backups/$(date +%F)
```

## After it runs

`courses/1p-clc-leader` holds the finished 7-module Leader Coach at $497, and
`courses/1p-clc` becomes the Life Coach at $3,497 with no lessons yet. Neither
can be bought until Stripe is connected. See `docs/launch-runbook.md` for the
rest of the sequence.

## The Focus Tax and The One Percent Brief

These two are one funnel. The Focus Tax is a members-only essay series at
`/reads`: deep, single-idea reads of roughly 2,000 words, free with a portal
account. `one-percent-brief` is the paid side, $12 a month or $99 a year.

Four essays and not more for now, by design. The briefs already cover ADHD
focus, overthinking and burnout at length, so essays on those subjects would
compete with the thing they are supposed to sell. These four are the subjects
no brief covers: open loops, the list versus the calendar, meetings and
working memory, and decision load.

### How a reader gets in

- `/reads` (the archive) and the opening of every essay are public, so a
  shared link shows a real preview and the opening is indexable.
- The rest of the essay is behind a free portal account. A signed-in member
  reads it straight away. A signed-out reader gives a first name and email in
  the card under the preview; the `claimRead` function creates their portal
  account, tags them in the CRM (`Reader`, `Reads: The Focus Tax`), emails a
  set-password link, and returns the essay in the same moment, so they never
  leave the page. The device remembers them for the next essay.

### Writing or editing an essay

An essay is a markdown file in `focus-tax-content/` with frontmatter
(`title`, `slug`, `issue`, `pillar`, `read_time`, `hook`). The converter
(`lib/markdown.js`) handles `##` and `###` headings, paragraphs, ordered and
unordered lists, `> ` pull quotes, `**bold**` and `*italic*`, and a closing
`---` rule before the `**Source note:**`. No em dashes (the test checks).

1. Edit or add the markdown file. To point an essay at a brief, give it a
   `brief` number in `focus-tax-content/meta.js`. Essays 1 and 3 point at
   brief 3; 2 and 4 carry none until the Brief covers the calendar or
   decision load.
2. `cd scripts && node build-reads.js` to regenerate the public pages in
   `public/reads/`, and commit them. `tests/reads.test.cjs` fails if they are
   out of date.
3. Merge. Hosting publishes the pages, and the *Seed The Focus Tax* workflow
   writes the full text to Firestore (`reads/the-focus-tax/essays/{slug}`).

The essays used to be a course (`courses/the-focus-tax`). The seed keeps that
record retired (status inactive), so it no longer appears in Courses.

The essays only work as acquisition if the thing they point at can be
bought. Set `one-percent-brief` to live in `/manage-courses.html` when it is
ready; until then the pointers in essays 1 and 3 land on a Notify me button,
which still captures interest.

## Keynote closing slide (no credentials needed)

A 1920x1080 slide with a QR code to the Team Alignment Assessment, tagged with
the host organization. Every result from that room reaches the CRM tagged
`Campaign: keynote-<org>`, so you can walk into the follow-up meeting with
how many of their people took it.

```bash
cd scripts && npm install
node keynote-slide.mjs --org "Acme Corp" --out ./slides
```

It writes `keynote-slide-acme-corp.html` and, when Playwright is installed, a
PNG for Keynote, PowerPoint, Google Slides or Canva. Without `--org` it makes
the generic slide, also kept at `docs/keynote/keynote-slide.png`. The spoken
link on the slide, the1pnation.com/myteam, is a redirect in `firebase.json`.
