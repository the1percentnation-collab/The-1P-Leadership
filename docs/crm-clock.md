# The CRM clock

Everything timed in the CRM waits on one call: `runAutomationTick`. It sends the sequence steps that have come due, task and appointment reminders, scheduled campaigns, course reminders and the daily digests. Whatever calls it is the clock.

## What changed

- **The clock runs every 5 minutes.** A Google Apps Script (`scripts/apps-script/crm-clock.gs`) calls the tick on a real 5-minute trigger. The GitHub workflow `crm-tick.yml` used to be the only clock. It asks for a run every 15 minutes and was getting about two a day by December, with gaps of up to a day. It stays on as the backup.
- **Two clocks cannot double up.** The function takes a lock before it runs. A second caller that arrives mid-run gets `{"ok":true,"skipped":"another tick is still running"}` and does nothing.
- **A first step no longer waits for the clock.** A sequence step set to 0 hours goes out the moment someone is enrolled (form submitted, tag added, stage changed, enrolled by hand). The clock handles every step after that.
- **Texts wait for daytime.** A sequence text that comes due inside the quiet hours in CRM > Settings > Dialer (9pm to 8am unless changed) is held and sent when they end. Times are Central. Email is not held.
- **Steps that do not send say so.** A text with no consent on record, or an email to someone who unsubscribed, used to be skipped without a trace and the sequence still finished as "completed". The contact's timeline now shows "Sequence text not sent" with the reason, and the enrollment shows how many steps were not sent.
- **Replies to sequence email follow your Reply-to.** They go to the Reply-to saved in CRM > Settings > Email, the same as an email sent from a contact card. If that is the CRM inbox (`docs/email-setup.md`), the reply lands on the contact card and stops the sequence. If no Reply-to is saved, replies keep going to the sender's own login address, as before.
- **The Go-live check on the Sequences page lists what else a sequence depends on** (email sending, where replies go, the calendar). See `docs/crm-go-live.md`.
- **The Sequences page shows the clock.** It reads "Automation clock: last ran 3 min ago", and turns red when 30 minutes pass without a run.

## Setup (once, about 5 minutes)

The script needs the tick secret. GitHub does not show a saved secret again, so unless you kept a copy, make a new one in step 1.

1. **Set the secret.** Make a long random value (32+ characters) in your password manager. In the repo: Settings > Secrets and variables > Actions > `CRM_TICK_SECRET` > Update. Paste it and keep a copy for step 4.
2. **Merge the PR**, or re-run the backend deploy if it is already merged. The deploy writes the secret into the function. Until it finishes, the old secret is the live one.
3. **Create the script.** Signed in to the 1P Google Workspace account (the same one that runs the Indeed script), open script.google.com, click New project, name it "CRM clock", delete the sample code and paste in all of `scripts/apps-script/crm-clock.gs`. Save.
4. **Add the two settings.** Project Settings (gear icon) > Script Properties > Add script property:
   - `TICK_URL` = `https://us-central1-the-1p-leadership.cloudfunctions.net/runAutomationTick`
   - `TICK_SECRET` = the same value as the GitHub secret
5. **Preview.** Choose `previewCrmClock` in the function menu and click Run. Approve the outside-request access when Google asks. The log shows `HTTP 200` and what a tick would do. Nothing is sent.
6. **Turn it on.** Choose `installCrmClock` and click Run. The clock now runs every 5 minutes.
7. **Get told when it breaks.** Open Triggers (alarm clock icon), edit the `runCrmClock` trigger, and set Failure notification settings to "Notify me immediately".

Use the Workspace account, not a personal Gmail. Google gives a personal account 90 minutes of trigger run time a day, and a clock that runs 288 times a day can use that up.

## What to test

- Open CRM > Sequences. The line under the intro reads "Automation clock: last ran N min ago" and N stays under 6.
- Enroll a test contact (your own email) in a sequence whose first step is an email at 0 hours. The email arrives within about a minute, before the next clock run.
- Enroll a contact with no text consent in a sequence that starts with a text. Their timeline shows "Sequence text not sent" with the reason, and the enrollment row shows "1 not sent".
- In script.google.com > Executions, runs appear every 5 minutes and show Completed.

## If the clock stops

The Sequences page line turns red, and Google emails the account once the script starts failing. The script's error says which of these it is:

| Message | Fix |
|---|---|
| The CRM refused the secret | `TICK_SECRET` in the script and `CRM_TICK_SECRET` in GitHub are different. Set both to the same value and re-run the backend deploy. |
| The CRM has no tick secret yet | Add the `CRM_TICK_SECRET` GitHub secret and re-run the backend deploy. |
| A tick ran and part of it failed | The message names the step. The function log for `runAutomationTick` has the detail. |

To send what is due right now without waiting, press **Run due steps now** on the Sequences page.

To switch the Apps Script clock off, run `removeCrmClock`. The GitHub backup keeps running.

## Limits worth knowing

- **Quiet hours use Central time for everyone.** Contacts have no timezone on record, so a lead on the West Coast can get a text at 8am Central, which is 6am for them. Until contacts carry a timezone, set "Until" to 10 in CRM > Settings > Dialer if you text leads outside the Central zone.
- **Immediate steps are capped at 40 per company per 10 minutes.** Importing or tagging hundreds of contacts at once sends the first 40 straight away and leaves the rest to the clock, which takes up to 200 per run.
- **A held text holds the steps behind it.** If step 1 is a text due at 11pm and step 2 is an email, both wait for the morning so they still arrive in order.
