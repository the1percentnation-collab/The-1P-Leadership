# Indeed applicants into the 1P CRM

Every new Indeed application that lands in the 1P Gmail becomes a contact in the CRM, tagged **Indeed applicant** and **Recruiting**. If the applicant later messages a phone number through Indeed, the number is added to their contact.

## How it works

1. A Google Apps Script in the 1P Gmail (`scripts/apps-script/indeed-to-crm.gs`) checks every 5 minutes for Indeed emails with the subject "New application for…" or "New Message from…".
2. It sends the applicant's name, Indeed relay email, job title and candidate link to the CRM function `indeedApplicantIntake`. For a message, it sends only a US phone number it finds in the applicant's own words, never the message text.
3. The function finds or creates the contact by the Indeed relay email (one per applicant), so the same person never becomes two contacts. It never overwrites a name or phone you already set, and logs an activity on the contact.
4. The script labels each thread **CRM/Indeed added**, or **CRM/Indeed needs a look** if the CRM couldn't read it.

Nothing is texted or emailed to applicants.

## Setup (once)

1. **GitHub secret.** In the repo, go to Settings > Secrets and variables > Actions > New repository secret. Name it `INDEED_INTAKE_SECRET` and paste a long random value (32+ characters) from your password manager. Keep a copy; you'll paste it once more in step 4.
2. **Merge the PR.** The backend deploy runs on merge and turns the endpoint on. Until the secret exists, the endpoint refuses every request.
3. **Create the script.** Signed in as anthonybrown@the1pnation.com, open script.google.com, click New project, name it "Indeed to CRM", delete the sample code and paste in all of `scripts/apps-script/indeed-to-crm.gs`. Save.
4. **Add the two settings.** Project Settings (gear icon) > Script Properties > Add script property:
   - `INTAKE_URL` = `https://us-central1-the-1p-leadership.cloudfunctions.net/indeedApplicantIntake`
   - `INTAKE_SECRET` = the same value as the GitHub secret
5. **First run.** Back in the editor, choose `processIndeedMail` in the function menu and click Run. Google asks you to approve Gmail and outside-request access; approve it. The log shows how many applicants were added.
6. **Turn it on.** Choose `installTrigger` and click Run. It now checks every 5 minutes.
7. **Optional: catch up.** Run `backfillLast60Days` once to add applicants from the last 60 days.

## What to test

- In the CRM, filter contacts by the **Indeed applicant** tag. Each applicant appears once, with the job title and an "Open in Indeed" link.
- Run `processIndeedMail` a second time. No duplicates appear.
- Rename one contact in the CRM, run it again, and check the name stays as you set it.
- In Gmail, the threads carry the **CRM/Indeed added** label.

## Notes

- Applicants go to the 1P CRM. To send them to another company, add `indeed-applicants` to `config/leadRouting`.
- If you have a CRM sequence that starts on the **Recruiting** or **Indeed applicant** tag, new applicants enroll in it automatically.
- A sequence step set to 0 hours goes out the moment the applicant is added, so check the first step's copy before you switch such a sequence on. `backfillLast60Days` adds everyone at once: the first 40 get that step straight away and the rest follow over the next few clock runs.
