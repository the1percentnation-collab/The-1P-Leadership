# The Today list

The CRM dashboard now opens on **Today**: the short list of who needs you, in the order to work it. The numbers and reports sit underneath.

It is ranked by how close each person is to becoming a client, so the top of the list is always the best use of the next hour.

## What is on it, in order

| Row | It appears when | It goes away when |
|---|---|---|
| **Scorecard owed** | An Alignment Audit session has happened and the scorecard is not delivered. This covers a draft you started and a session with no scorecard started at all. | You deliver the scorecard. |
| **Today** | A session is on the calendar today. | The day ends, or you mark it done or canceled. |
| **Record the outcome** | A session with a contact happened in the last 14 days and is still marked as scheduled. | You mark it done or canceled on the contact card or the calendar. |
| **Hot lead** | Someone asked for a conversation in the last 14 days and no person has reached them since. | You email, text or call them, they book, or 14 days pass. |
| **Reply waiting** | A contact emailed or texted and it is unread. | You open it. |
| **No next step** | A deal is open and its contact has no future session and no dated task. | You book the next session or add a task with a date. |
| **Task** | A task is due today or overdue. | You complete it. |

A hot lead is a contact tagged `Alignment Audit`, `Speaking Request`, `Focus Tax: Team`, `Priority Lead`, `Insurance` or `Contact Form`, in that order of priority.

## How to read a row

- Each person appears once, at their highest row. Anything else waiting on them is listed underneath as "Also".
- A red label means it is time-sensitive: a scorecard due within a day or overdue, a session within two hours, or a hot lead less than a day old.
- The button on the right opens the place where you act: the scorecard, the contact card, the inbox or the task list.
- The list shows the first eight rows. "Show more" opens the rest.

## Things to know

- **A sequence email does not clear a hot lead on its own.** When a sequence emails a new lead and leaves you a task, the lead stays on the list and names the task. It clears when the task is done or you reach them yourself.
- **The scorecard clock uses the session day.** A scorecard is due 48 hours after the end of the session day. For a session with no scorecard started, it is 48 hours after the session's start time.
- **Scorecards are visible to the owner only.** Another admin sees Today without the scorecard rows.
- **Nothing here sends anything.** Today only reads the CRM. It writes nothing and emails no one.
- **A phone call you did not log still reads as "no reply from you".** Log the call on the contact card and the row clears.

## For developers

- Rules: `public/js/today-core.js` (pure, no Firebase). Rendering: `public/js/crm-dashboard.js`. Styles: `.today-*` in `public/styles.css`.
- Tests: `node tests/today.test.mjs` (part of `npm run test:crm`).
- Today adds two reads to the dashboard: the owner-only `auditScorecards` collection and up to 200 conversations. Both fail soft.
