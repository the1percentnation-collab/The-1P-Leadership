# Duplicates and the weekly prospect list

Code: `functions/crm-duplicates.js` (matching, merge, import), `functions/mcp/prospects.js` (the connector tool),
`public/js/crm-duplicates.js` (the page). Tests: `node tests/crm-duplicates.test.cjs`.

## The Duplicates page (`/crm-duplicates`)

Lists pairs of contacts that may be the same person and asks about each one.

| Label | Means |
|---|---|
| Very likely the same person | Same name, plus the same email, phone or license number |
| Possibly the same person | The same name alone, or the same email or phone under a different name |

Nicknames, middle initials, "Last, First" and credentials are allowed for. A phone or email on three or more differently
named contacts is treated as an office line and ignored.

- **Approve merge**, then **Yes, merge them**: one card stays. Its blanks are filled from the other card. Anything that
  differs is kept beside it (`altEmails`, `altPhones`, `altNames`). Notes, history, emails, texts, tasks, deals, calls and
  past appointments move over, and the other card is removed. A full copy of the removed card is kept in
  `companies/{cid}/mergedContacts`. The page has no undo.
- **Not a duplicate**: both cards stay as they are and the pair is not asked about again.

A card with a member account, a running sequence or an upcoming appointment must be the one kept. When both have one, the
merge is refused until one is finished.

Contacts tagged `Possible duplicate: review` by hand appear too: matched on their details first, then on a contact named in
Source details. One with no match is listed alone, and **Not a duplicate** takes the tag off.

An opt-out on either card survives a merge. A consent never moves from one card to another. A merge starts no sequence.

## The weekly list (`import_prospects` on `/mcp-edit`)

Uses the existing edit connector and its key. Nothing new to set up in Secret Manager.

- Up to 100 people per call. Each needs a name and an email, phone, license number or company.
- Already in the CRM: skipped, and that contact is not touched.
- Might be in the CRM: added with the review tag, and waits on the Duplicates page.
- An email already on another contact is not put on a second one. It is kept in `listedEmail` and Source details.
- Safe to send the same list again. `dryRun: true` reports and changes nothing.
- Never starts a sequence, sends anything or records a consent. A tag that any sequence uses is refused.
- People added this way carry `noOptIn: true`. They are left out of the "went quiet" sequence and of every campaign except
  one aimed at a tag, until they opt in or become a member.

The connector has no tool that approves a merge. Only an admin on the page can.
