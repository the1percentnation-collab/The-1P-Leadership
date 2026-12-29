# Agent CRMs

A private CRM for an agent, on the login they already use for courses and the
community.

## Turning one on or off

Owner console → **Agent CRMs** → enter the member's email → **Turn on CRM**.
It appears in their sidebar as **My CRM** the next time they load a page.

- At most 3 can be on at once (`MAX_AGENT_WORKSPACES` in
  `functions/agent-workspaces.js`).
- The member must already have an account. The owner and anyone who is already
  an admin or on staff cannot be given one.
- **Turn off** locks the CRM and keeps the data. Turning it on again restores it.
- If a member deletes their own account, their CRM is erased with it. If an
  admin deletes the member, the CRM is only locked.

## What agents have today

Contacts, CSV import (a row needs an email or a phone number), opportunities,
tasks, notes and the dashboard. Calls open the agent's own phone, and the
outcome is logged. **Text** opens the agent's own Messages app with the contact
and message filled in, then asks whether it was sent before logging it. Replies
(and any STOP) stay on their phone, so an agent marks **Do not call** to turn
off both calling and texting for someone. Email and campaigns, through the agent's own Gmail.

Texting from a CRM number, browser calling, sequences, calendar, recruiting and the CRM assistant
are locked, in the pages, the rules and the functions. They
run on the platform's accounts, and agents will connect and pay for their own.
Task reminder emails are not sent for the same reason.

## Email and campaigns

Each agent connects their Gmail on **My CRM → Email**. Mail leaves from their
address and replies go to their Gmail inbox, not the CRM. The permission asked
for is `gmail.send`: the CRM can send as them and cannot read their mail.

- **Limits.** 400 emails a day per agent, of which campaigns may use 250. They
  reset at midnight Central. A larger campaign carries on the next day. The
  numbers are at the top of `functions/agent-email.js`.
- **Campaign wording is the owner's.** Agents can only send emails approved
  under owner console → **Approved agent emails**. Withdrawing one also stops
  any campaign still sending it. One-to-one emails are the agent's own words.
- **Every campaign email** ends with the agent's name, mailing address and an
  unsubscribe link. An unsubscribe survives deleting and re-importing the
  contact.
- **Nobody is emailed twice.** Each person is claimed before their email is
  sent. If Gmail does not confirm, they are marked "not confirmed" and left.
- **Pace.** The first emails go out at once and the CRM clock
  (`docs/crm-clock.md`) sends the rest every 5 minutes.
- Opens and clicks are not tracked.

### Setup, once, before any agent can connect

This uses the same Google OAuth client as the calendar
(`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`). In Google Cloud
console, on the project that owns that client:

1. **APIs & Services → Library**: enable the **Gmail API**.
2. **Google Auth Platform → Data access**: add the scope
   `https://www.googleapis.com/auth/gmail.send`.
3. **Google Auth Platform → Audience**: the user type must be **External** and
   the status **In production**. "Internal" blocks agents outside the Workspace
   account, and "Testing" ends each connection after 7 days.

`gmail.send` is a "sensitive" scope, so until Google verifies the app agents may
see an "unverified app" screen first, and Google caps it at 100 new users in
total. An agent who changes their Google password has to connect again.

## Who can see inside

Only the agent. The owner login is refused by the Firestore rules and by every
CRM function. The owner console lists who has a CRM and whether it is on.

Anyone with access to the Firebase project itself (console or service account)
can still read the stored data. App rules do not apply there.

## How it is stored

`companies/agent-<uid>`, with `kind: 'agent'`, `status: 'active' | 'off'`,
`agentUid` and `adminUids: [uid]` (empty while off). `users/{uid}.crmWorkspaceId`
points to it. Only the server writes these fields. The agent's role stays
`user`, so no admin tool opens up to them.

`assertCompanyAdmin` in `functions/index.js` refuses agent CRMs unless the
caller passes `{ agentOk: true }`. A new CRM function is therefore locked for
agents until someone decides otherwise.

Email adds `private/gmail` (the token, closed to every browser),
`integrations/gmail` (status and settings), `agentCampaigns/{id}/queue`,
`suppressed` and the top-level `agentEmailTemplates`.

## Tests

`npm run e2e:agent-crm`, `npm run e2e:agent-email`, `npm run e2e:agent-crm-ui` (needs `PLAYWRIGHT_PATH`)
and the agent CRM cases in `firestore-rules.test.mjs`, all in `tests/`.
