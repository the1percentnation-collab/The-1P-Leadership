// Made-up pairs for looking at the Duplicates page on a preview, where the
// server half is not running. Loaded only on a preview address with ?sample,
// and it talks to nothing: decisions last until the page is reloaded.

const DAY = 86400000;
const card = (id, name, extra) => ({
  id, name, email: null, phone: null, companyName: null, licenseNumber: null, source: 'Prospect list', sourceDetail: null,
  stage: 'new', tags: ['Agent prospect', 'Public agent list'], addedMs: Date.now() - DAY, lastContactedMs: null,
  optedIn: false, optedOut: false, inUse: [], ...extra
});

export function sampleBackend() {
  let pairs = [
    {
      id: 's1', level: 'sure', reasons: ['Same name', 'Same phone number'], suggested: 'a1', mustKeep: null, blocked: null,
      a: card('a1', 'Robert Sample', { email: 'robert@example.com', phone: '(405) 555-0101', companyName: 'Sample Realty', source: 'Website', stage: 'contacted', tags: ['Alignment Audit'], addedMs: Date.now() - 90 * DAY, lastContactedMs: Date.now() - 20 * DAY, optedIn: true }),
      b: card('b1', 'Bob Sample', { phone: '405-555-0101', companyName: 'Sample Realty LLC', licenseNumber: '000101' })
    },
    {
      id: 's2', level: 'maybe', reasons: ['Same name'], suggested: 'a2', mustKeep: null, blocked: null,
      a: card('a2', 'Dana Example', { email: 'dana@example.com', phone: '(405) 555-0102', companyName: 'Example Homes', addedMs: Date.now() - 12 * DAY }),
      b: card('b2', 'Dana Example', { email: 'dexample@example.org', phone: '(918) 555-0199', companyName: 'Another Brokerage' })
    },
    {
      id: 's3', level: 'maybe', reasons: ['Different names', 'Same email address'], suggested: 'a3', mustKeep: 'a3', blocked: null,
      a: card('a3', 'Lee Placeholder', { email: 'lee@example.com', source: 'Member Signup', tags: [], stage: 'customer', addedMs: Date.now() - 200 * DAY, inUse: ['has a member account'] }),
      b: card('b3', 'Morgan Placeholder', { email: 'lee@example.com', phone: '(405) 555-0103' })
    }
  ];
  let flagged = [card('f1', 'Casey Madeup', { email: 'casey@example.com', sourceDetail: 'Tagged by hand; the other card has since been deleted.' })];
  return {
    load: async () => ({ total: pairs.length + flagged.length, pairs, flagged }),
    resolve: async ({ keepId, otherId }) => {
      pairs = pairs.filter((p) => ![p.a.id, p.b.id].includes(keepId) || (otherId && ![p.a.id, p.b.id].includes(otherId)));
      flagged = flagged.filter((c) => c.id !== keepId);
    }
  };
}
