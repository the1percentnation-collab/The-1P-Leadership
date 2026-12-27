# 1P Portal MCP connector

A read-only MCP server so Claude (claude.ai custom connector) can answer
questions like "How far is Carmela in the Life Coach course?" from live
Firestore data. Code: `functions/mcp/`.

## URL

`https://the1pnation.com/mcp` (Firebase Hosting rewrite to the `mcp` function).
Direct fallback: the function's `run.app` URL shown in the deploy log.

## Auth

The key lives in Secret Manager as `MCP_API_KEY` (48+ chars; shorter or unset
fails closed with 401). Two ways to present it:

1. **Header (preferred):** `Authorization: Bearer <key>`. In claude.ai this is
   the beta "Request headers" option with Authentication set to "No sign-in".
   It is not available on every account.
2. **Secret URL (fallback):** `https://the1pnation.com/mcp/<key>` with no
   header. Treat that URL like a password. The path is recorded in the
   function's Cloud Run request logs, which only project members can read.

Set or rotate the key (before the first deploy, or the deploy fails):

```bash
firebase functions:secrets:set MCP_API_KEY --project the-1p-leadership
# paste the key, then redeploy the function (merge to main, or:)
firebase deploy --only functions:mcp --project the-1p-leadership
```

Rotation: set a new value, redeploy, update the connector. The old key stops
working as soon as the new revision serves.

## Tools (all `readOnlyHint: true`, none write)

| Tool | Input | Returns |
|---|---|---|
| `find_member` | `query` | up to 10 members: uid, name, email, role, tier, created, last active |
| `get_member_progress` | `uid` or `email`, optional `courseId` | per course: modules in order with done/date, %, current module, capstone, exam score, notes (≤500 chars) |
| `list_members` | `courseId`, `activeWithinDays`, `status`, `limit` (≤200) | one row per member per course, newest activity first |
| `course_overview` | optional `courseId` | enrolled / not started / in progress / completed / capstones / inactive 14+ days |
| `list_beta_testers` | optional `status` | name, email, course requested, signup date, has account |

`courseId` accepts a slug (`1p-clc`, `1p-clc-leader`, `icant`) or part of a title ("life coach").
Dates are ISO 8601 in America/Chicago.

## How progress is read

| Course | Progress doc | Titles from |
|---|---|---|
| Firestore courses (incl. `1p-clc`) | `users/{uid}/progress/{slug}__m{id}` | `courses/{slug}/modules` (drafts excluded) |
| `1p-clc-leader` | `users/{uid}/progress/{id}` (bare) | `functions/mcp/course-meta.js` (mirrors `public/js/modules.js`) |
| `icant` | `users/{uid}/progress/icant__m{id}` | `functions/mcp/course-meta.js` (mirrors `public/js/icant-course.js`) |

`tests/mcp.test.cjs` fails if the hardcoded titles drift from the browser files.

## Owner digest

`ownerDigest` (HTTP, `X-Tick-Secret: $CRM_TICK_SECRET`) is called Mondays at
7 AM Central by `.github/workflows/owner-digest.yml`. Run it by hand from the
Actions tab; tick "dry run" to see the text without emailing it.

Instant alerts (`ownerProgressAlert`, `ownerCapstoneAlert`) are deployed but do
nothing unless the repository secret `NOTIFY_ON_PROGRESS` is `true`.

## Tests

```bash
node tests/mcp.test.cjs           # unit: auth, redaction, no writes, title drift
cd tests && npm run e2e:mcp       # emulator: every tool via the MCP client, 401/405/413, digest
```

## Edit connector (`/mcp-edit`)

A second endpoint that has every lookup above plus eight tools that change data. It is a separate
Cloud Function (`mcpEdit`) with its own key, so the read-only key can never change anything.

| Tool | What it changes |
|---|---|
| `grant_course_access` | Enrolls an existing member in a course (in-app notice, grant receipt, no email). |
| `remove_course_access` | Takes a course back. Refuses a paid course unless told to. Progress is kept. |
| `mark_module_complete` | Marks one published module done for a member, or undoes that. |
| `review_capstone` | Approves a submitted recorded session or sends it back with feedback. |
| `upsert_beta_tester` | Adds a tester or updates name, phone, note, cohort, courses, status. Never grants access. |
| `set_modules_published` | Publishes or unpublishes lessons. Refuses lessons under 5,000 characters. Has a dry run. |
| `create_promo_code` | Creates a promo code for one course or one product. `percentOff` 100 is a free (comp) code and must carry `maxUses`. Never overwrites a code. For the audiobook it returns a `/listen?book=...&promo=CODE` link. |
| `import_prospects` | Adds a list of people to the CRM as prospects. See `docs/crm-duplicates.md`. The audit row holds counts, not names. |

Rules it follows:

- **Own key.** Secret `MCP_EDIT_API_KEY` in Secret Manager, 32+ characters. The endpoint returns 401
  for the read key, and for every request if the two secrets hold the same value.
- **Audit log.** Every change (and every dry run) writes one row to the `mcpAuditLog` collection:
  tool, arguments, who it touched, the result, and the time. Refusals are not logged there; they are
  in the function log. No client rule grants access to the collection, so it is Admin SDK only.
- **No email.** None of the tools sends email to a member.
- **Refusals change nothing.** A response with `notDone` gives the reason and means no write happened.

Set-up:

1. Create the secret `MCP_EDIT_API_KEY` in Secret Manager **before** the code is deployed. A deploy
   that references a secret which does not exist fails for every function.
2. Deploy (merge to `main`).
3. In claude.ai add a custom connector: URL `https://the1pnation.com/mcp-edit`, Authentication
   "No sign-in", request header `Authorization: Bearer <edit key>`. Where request headers are not
   offered, use `https://the1pnation.com/mcp-edit/<edit key>` instead.

To switch all editing off, disable the secret's version in Secret Manager and redeploy, or remove the
connector in claude.ai. The read-only connector keeps working either way.

Test: `cd tests && npm run e2e:mcp-edit` (13 checks against the Firestore emulator).
