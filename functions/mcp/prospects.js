// The weekly prospect list, on the /mcp-edit endpoint. A scheduled Claude run
// has no browser and no sign-in; it does have this connector and its key, so
// this is how a list reaches the CRM each week.
//
// The rules live in functions/crm-duplicates.js: never a sequence, never a
// message, never a consent, never a change to a contact already in the CRM,
// and anything unsure goes to the Duplicates page for the owner to decide.
// There is deliberately no tool here that approves a merge.

const { z } = require('zod');
const dup = require('../crm-duplicates');
const careers = require('../careers');

const REVIEW_URL = 'https://the1pnation.com/crm-duplicates';

/** `tool` and `Refusal` come from edit.js, so changes are logged the same way. */
function registerProspectTools({ tool, Refusal, db, deps, flags }) {
  tool('import_prospects', {
    title: 'Import prospects into the CRM',
    description: 'Add a list of people to the CRM as prospects who have NOT opted in to anything. Each person is '
      + 'checked against every contact on name, email, phone and license number. Someone already there is skipped '
      + 'and their contact is not touched. Someone who might already be there is added with the tag "'
      + `${dup.REVIEW_TAG}" and waits on the CRM's Duplicates page for the owner to decide. Never starts a sequence, `
      + 'sends a text or email, or records a consent. Safe to send the same list again. Up to '
      + `${dup.PROSPECT_MAX_ROWS} people per call. Use dryRun true first to see what would happen.`,
    inputSchema: {
      people: z.array(z.object({
        name: z.string().max(200).describe('First and last name'),
        email: z.string().max(320).optional(),
        phone: z.string().max(60).optional(),
        companyName: z.string().max(200).optional().describe('Brokerage or company'),
        licenseNumber: z.string().max(60).optional().describe('License number, when the list has one'),
        note: z.string().max(200).optional()
      })).min(1).max(dup.PROSPECT_MAX_ROWS).describe('Each needs a name and at least one of email, phone, licenseNumber or companyName'),
      listTag: z.string().min(1).max(40).describe('Tag for this list, e.g. "Public agent list" or "Primerica rep"'),
      source: z.string().max(40).optional().describe('Contact source. Default "Prospect list"'),
      sourceDetail: z.string().max(200).optional().describe('Where the list came from and when'),
      dryRun: z.boolean().optional().describe('true reports what would happen and changes nothing')
    },
    annotations: flags,
    // Names, numbers and addresses stay out of the function log and the audit log.
    logArgs: (a) => ({ people: Array.isArray(a.people) ? a.people.length : 0, listTag: a.listTag, source: a.source || null, dryRun: a.dryRun === true })
  }, async ({ people, listTag, source, sourceDetail, dryRun }) => {
    const companyId = await deps.getCompanyId(db);
    if (!companyId) throw new Refusal('No CRM company was found. Nothing was added.');
    try {
      const r = await dup.importProspects(db, deps.admin.firestore.FieldValue, companyId, {
        rows: people, listTag, source, sourceDetail, dryRun: dryRun === true, reservedTags: careers.RECRUIT_SEQUENCE_TAGS
      });
      return {
        target: { companyId, listTag },
        result: { ok: true, ...r, reviewPage: REVIEW_URL },
        auditResult: { received: r.received, added: r.added, addedForReview: r.addedForReview, alreadyInCrm: r.alreadyInCrm, rejected: r.rejected, dryRun: r.dryRun }
      };
    } catch (e) {
      if (e instanceof dup.DuplicateError) throw new Refusal(e.message);
      throw e;
    }
  });
}

const PROSPECT_INSTRUCTIONS = ' import_prospects adds a list of people to the CRM who have not opted in to anything; possible '
  + 'duplicates wait on the CRM Duplicates page, where only the owner can approve or reject them.';

module.exports = { registerProspectTools, PROSPECT_INSTRUCTIONS };
