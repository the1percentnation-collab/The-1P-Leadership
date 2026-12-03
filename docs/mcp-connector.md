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
