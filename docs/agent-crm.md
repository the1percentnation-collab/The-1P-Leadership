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
outcome is logged.

Email, texting, browser calling, campaigns, sequences, calendar, recruiting and
the CRM assistant are locked, in the pages, the rules and the functions. They
run on the platform's accounts, and agents will connect and pay for their own.
Task reminder emails are not sent for the same reason.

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

## Tests

`npm run e2e:agent-crm`, `npm run e2e:agent-crm-ui` (needs `PLAYWRIGHT_PATH`)
and the agent CRM cases in `firestore-rules.test.mjs`, all in `tests/`.
