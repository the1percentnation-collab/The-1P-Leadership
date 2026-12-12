# Texting rules

What the CRM will and will not text, and why. These rules sit in one place in
the backend, so every text follows them whichever screen or automation sends it.

Nothing here changes the opt-in pages. `/webinar`, `/privacy` and `/terms` are
the wording the carrier campaign was filed against and are not touched.

## The four rules

**1. Every text opens with the brand.**
Each outgoing text starts with `The One Percent Nation: `. It is added at the
moment of sending, so it cannot be forgotten in a template. If a text already
opens with it, nothing is added. The contact's card shows the text as it went
out, prefix included. A text can be up to 1,600 characters, brand included.

**2. A marketing text needs both consent boxes.**
The opt-in pages show two boxes. The first covers texts about the person's own
inquiry, booking or program. The second covers marketing and promotional
texts.

| What is being sent | What must be on record |
|---|---|
| A reply you type on a contact's card | The first box, or they texted you first |
| A sequence text about their inquiry, booking or program | The first box |
| A sequence text that is marketing or promotional | The first box and the second box |

A phone number alone is never consent. Neither is an email opt-in from a form
that showed no text boxes, or the single consent box on the Academy signup.

**3. HELP is answered once, by one system.**
Telnyx can answer HELP itself. If it does, leave the CRM's answer off, or the
person gets two replies. If it does not, give the CRM the HELP message exactly
as saved in the campaign and it will send that, word for word, with nothing
added. See "Setting the HELP message" below.

**4. Someone who texts first can be answered, and nothing more.**
A text from a number is permission to reply to that person. It is not a ticked
box. The contact's card says "Texted you first. You can reply; sequence and
marketing texts are not sent." Texting in never starts a sequence, including a
sequence set to start for every new lead. To send them anything automated,
they need to tick the boxes on a form.

## Sequences: say what the texts are for

Each sequence has a setting, "Texts in this sequence are", with two choices:

- **Marketing or promotional.** Sent only to contacts who ticked both boxes.
  This is the default, and what every existing sequence is treated as.
- **About their own inquiry, booking or program.** Sent to contacts who ticked
  the first box.

Choose the second only when every text in the sequence is about something the
person asked for: a booking confirmation, a reminder for a session they
registered for, an answer to their request. A sequence that mentions an offer,
a discount or a new program is marketing.

When a text is held back, the step is skipped, the reason is written on the
contact's timeline, and the rest of the sequence carries on.

## What is stored

Nothing that was stored before is renamed, removed or rewritten.

| Field on the contact | Meaning |
|---|---|
| `smsConsent`, `smsConsentAt`, `smsConsentText` | The first box: ticked, when, and the wording shown. Unchanged. |
| `marketingConsent`, `marketingConsentAt`, `marketingConsentText` | The second box on the opt-in pages. Unchanged. Other forms also use these three for email opt-in. |
| `smsMarketingConsent`, `smsMarketingConsentAt`, `smsMarketingConsentText` | New. The second box only, written the first time it is ticked on a page that shows both boxes, and never rewritten. |
| `smsConversationalAt`, `smsConversationalFirstAt`, `smsConversationalText` | New. They texted first. The last time, the first time, and the number. |
| `smsOptedOut`, `smsOptedOutAt`, `smsOptedInAt` | STOP and START. Unchanged. STOP ends every text, replies included. |

**Consent is written once.** The first time a box is ticked, the wording
shown and the time are stored. A later form never replaces them, whichever
form it is, and a form sent with a box unticked never blanks them. Every tick
after the first is still logged on the contact's timeline with the wording
shown that day. This holds for the two text boxes and for the plain opt-in
box on the insurance, waitlist, product interest, early access and member
signup forms.

A marketing text is allowed when `smsMarketingConsent` is set, or when
`marketingConsentText` holds the wording of the second box. The second way
covers everyone who registered before the new fields existed.

Contacts from before this change whose record says "Texted us first" are read
as rule 4. Their record is left exactly as it was.

Every field in that table is written by the backend only. A CRM screen, an
import or a merge cannot grant, rewrite or clear any of them, and the database
refuses a browser that tries. Consent comes from a form the person filled in,
from "Record consent" on the contact's card (which logs who recorded it and
why), or from their own STOP and START.

## Setting the HELP message

1. In the Telnyx portal, open the messaging profile and check whether Advanced
   Opt-Out is on and has a HELP reply. If it does, stop here. Telnyx answers.
2. If it does not, add a GitHub secret named `SMS_HELP_REPLY` holding the HELP
   message exactly as saved in the campaign. Keep it on one line and leave out
   the `#` character.
3. The next backend deploy picks it up.

The CRM sends that text unchanged, so it must carry the brand name itself. It
sends at most three HELP replies an hour to one number.

## Hot lead alerts

The text to your own phone about a hot lead is off, and stays off until you
switch it on in CRM > Settings. It cannot send before the campaign is approved
in any case, because no sending number is set. When it is on, it follows rule
1 like every other text.

## What to test after the campaign is approved

1. Text the number from a phone the CRM has never seen. The contact appears
   with "Texted you first" on the card and no sequence starts.
2. Reply from the card. The text arrives opening with `The One Percent Nation: `.
3. Text HELP. Exactly one reply arrives, in the campaign's wording.
4. Text STOP, then try to reply from the card. The CRM refuses.
5. Register on `/webinar` with the first box only. A marketing sequence skips
   the text and says why on the timeline.
