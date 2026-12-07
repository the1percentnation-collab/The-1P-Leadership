// releaseDueBrief: The One Percent Brief's weekly release, against the
// Firestore emulator, with email going to a local capture server that stands
// in for Telnyx.
//
//   - Monday after 9 AM Eastern: brief 2 (the first draft) is published and
//     announced four ways, and members and non-members get different emails.
//   - Opt-outs are honored; a member never gets the "join" email.
//   - A second tick that week does nothing; a dry run writes nothing.
//   - The last draft triggers the owner's heads-up; an empty queue stops.
//   - A step that failed is retried by the next tick.
//   - A brief published by hand that week is announced, not doubled.
//
// From tests/: npm run e2e:brief-release
import http from 'node:http';
import { createRequire } from 'node:module';

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-1p';
process.env.GOOGLE_CLOUD_PROJECT = process.env.GCLOUD_PROJECT;
process.env.EMAIL_PROVIDER = 'telnyx';
process.env.TELNYX_API_KEY = 'KEYe2efake';
process.env.TELNYX_API_BASE = 'http://127.0.0.1:8767/v2';

// ── What the functions think is Telnyx ──────────────────────────────────
const sent = []; // { to, subject, html }
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const json = body ? JSON.parse(body) : {};
    const msgs = Array.isArray(json.messages) ? json.messages : [json];
    for (const m of msgs) {
      const first = Array.isArray(m.to) ? m.to[0] : m.to;
      const to = typeof first === 'string' ? first : (first && first.email) || '';
      sent.push({ to: String(to).replace(/^.*<|>$/g, ''), subject: m.subject, html: m.html_body || m.html || '' });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(json.messages)
      ? { data: [], errors: [], meta: { succeeded: msgs.length, failed: 0 } }
      : { data: { id: 'e2e' } }));
  });
});
await new Promise((r) => server.listen(8767, '127.0.0.1', r));

const require = createRequire(import.meta.url);
const admin = require('../functions/node_modules/firebase-admin');
const { releaseDueBrief } = require('../functions/index.js');
const db = admin.firestore();

let passed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { console.error('  ✗ ' + name + (detail ? '\n    ' + detail : '')); process.exitCode = 1; }
}

const CO = 'brief-co';
const course = db.collection('courses').doc('one-percent-brief');
const mod = (id) => course.collection('modules').doc(String(id));
const MON = new Date('2026-12-07T15:00:00Z');            // Mon 10 AM ET
const WEEK = 7 * 24 * 3600 * 1000;
const at = (base, weeks) => new Date(base.getTime() + weeks * WEEK);
const html = (n) => `<p>Opening of brief ${n}.</p><p>Second paragraph ${n}.</p><p>Rest.</p>`;

async function seed() {
  await course.set({ title: 'The One Percent Brief', status: 'live', price: 12 });
  await mod(1).set({ id: 1, sortOrder: 1, title: 'One', subtitle: 'S1', html: html(1), published: true });
  await mod(2).set({ id: 2, sortOrder: 2, title: 'Two', subtitle: 'S2', html: html(2), published: false });
  await mod(3).set({ id: 3, sortOrder: 3, title: 'Three', subtitle: 'S3', html: html(3), published: false });
  await db.collection('companies').doc(CO).set({ name: 'Brief Co' });
  const users = {
    owner:   { email: 'owner@e2e.test',   displayName: 'Owner Person', role: 'owner', companyId: CO, enrolledCourseSlugs: [] },
    member:  { email: 'member@e2e.test',  displayName: 'Mia Member', enrolledCourseSlugs: ['one-percent-brief'] },
    optout:  { email: 'optout@e2e.test',  displayName: 'Otto Optout', enrolledCourseSlugs: ['one-percent-brief'] },
    reader:  { email: 'Reader@E2E.test',  displayName: 'Rae Reader', enrolledCourseSlugs: ['the-focus-tax'] },
    gone:    { email: 'gone@e2e.test',    displayName: 'Gone', disabled: true }
  };
  for (const [uid, u] of Object.entries(users)) await db.collection('users').doc(uid).set(u);
  const contacts = db.collection('companies').doc(CO).collection('contacts');
  await contacts.doc('c-optout').set({ email: 'optout@e2e.test', name: 'Otto', emailOptOut: true });
  await contacts.doc('c-reader').set({ email: 'reader@e2e.test', name: 'Rae' });
  await contacts.doc('c-lead').set({ email: 'lead@e2e.test', name: 'Lead Only' }); // no account: not community
}
await seed();
const campaign = async (id) => (await db.collection('companies').doc(CO).collection('campaigns').doc(id).get()).data();
// Only this suite's accounts (@e2e.test): the community email goes to every
// account, and suites that ran earlier in the same emulator leave their own.
const to = (subjectPart) => sent.filter((m) => String(m.subject).includes(subjectPart))
  .map((m) => m.to).filter((e) => e.endsWith('@e2e.test')).sort();

console.log('before the release time');
await course.update({ 'release.lastSlot': '2026-11-30' }); // last week went out
let r = await releaseDueBrief(db, { now: new Date('2026-12-07T13:00:00Z') }); // Mon 8 AM ET
ok('nothing goes out before Monday 9 AM', r.skipped === 'already released this week' && !sent.length, JSON.stringify(r));

console.log('dry run');
r = await releaseDueBrief(db, { now: MON, dryRun: true });
ok('reports brief 2 as next', r.wouldRelease === 2, JSON.stringify(r));
ok('and writes nothing', (await mod(2).get()).data().published === false);

console.log('Monday release');
r = await releaseDueBrief(db, { now: MON });
ok('releases brief 2 with no failed step', r.released === 2 && !r.error && r.pending.length === 0, JSON.stringify(r));
const m2 = (await mod(2).get()).data();
ok('brief 2 is published, dated and marked announced', m2.published === true && !!m2.publishedAt && !!m2.announcedAt);
ok('brief 3 is still a draft', (await mod(3).get()).data().published === false);
const ann = (await db.collection('announcements').doc('brief-2').get()).data();
ok('a live dashboard announcement for everyone, linking to the brief',
  ann && ann.active && ann.audience === 'all' && ann.ctaHref === '/courses.html?course=one-percent-brief&module=2', JSON.stringify(ann));
const post = (await db.collection('posts').doc('brief-2').get()).data();
ok('a post in #announcements by the owner, counters at zero',
  post && post.category === 'announcements' && post.authorUid === 'owner' && post.authorRole === 'owner'
  && post.likeCount === 0 && post.commentCount === 0 && post.companyId === null, JSON.stringify(post));
ok('members email: only the member who has not opted out',
  JSON.stringify(to('Your new brief is open')) === '["member@e2e.test"]', JSON.stringify(sent.map((m) => [m.to, m.subject])));
ok('community email: every other account, lowercased, minus disabled ones, never a CRM-only lead',
  JSON.stringify(to("This week's One Percent Brief")) === '["owner@e2e.test","reader@e2e.test"]', JSON.stringify(to("This week's")));
const cm = await campaign('brief-2-members');
const cc = await campaign('brief-2-community');
ok('both campaigns are recorded as sent, in the branded layout',
  cm.status === 'sent' && cc.status === 'sent' && cm.layout === 'branded' && cm.recipientCount === 1 && cc.recipientCount >= 2,
  JSON.stringify([cm.status, cc.status, cm.recipientCount, cc.recipientCount]));
const readerMail = sent.find((m) => m.to === 'reader@e2e.test');
ok('the reader has a working unsubscribe link from their CRM contact',
  readerMail && /unsubscribe\.html\?c=brief-co&(amp;)?id=c-reader&(amp;)?t=[0-9a-f]+/.test(readerMail.html), readerMail && (readerMail.html.match(/href="[^"]*unsub[^"]*"/i) || [''])[0]);
ok('the community email carries the opening and the join link',
  readerMail && readerMail.html.includes('Opening of brief 2.') && readerMail.html.includes('course.html?course=one-percent-brief'));
const ownerBell = await db.collection('users').doc('owner').collection('notifications').get();
ok('owner is warned that one brief is left', ownerBell.docs.some((d) => /One brief left/.test(d.data().title || '')));

console.log('the rest of the week');
const before = sent.length;
r = await releaseDueBrief(db, { now: at(MON, 0.5) });
ok('a later tick the same week does nothing', r.skipped === 'already released this week' && sent.length === before, JSON.stringify(r));

console.log('a failed step is retried');
await course.update({ 'release.pending': ['post'] });
await db.collection('posts').doc('brief-2').delete();
r = await releaseDueBrief(db, { now: at(MON, 0.1) });
ok('the next tick finishes it', r.retried === 2 && r.pending.length === 0 && (await db.collection('posts').doc('brief-2').get()).exists, JSON.stringify(r));
ok('without re-sending the emails', sent.length === before);

console.log('the last draft, then an empty queue');
r = await releaseDueBrief(db, { now: at(MON, 1) });
ok('next Monday releases brief 3', r.released === 3 && r.remaining === 0, JSON.stringify(r));
r = await releaseDueBrief(db, { now: at(MON, 2) });
ok('the Monday after has nothing to release', r.skipped === 'no draft briefs left', JSON.stringify(r));
ok('and the owner was told once', !!(await course.get()).data().release.emptyNotifiedAt);

console.log('a brief published by hand');
await mod(4).set({ id: 4, sortOrder: 4, title: 'Four', subtitle: 'S4', html: html(4), published: true,
  publishedAt: admin.firestore.Timestamp.fromDate(at(MON, 2.8)) });
await mod(5).set({ id: 5, sortOrder: 5, title: 'Five', subtitle: 'S5', html: html(5), published: false });
r = await releaseDueBrief(db, { now: at(MON, 3) });
ok('is announced as that week\'s release', r.released === 4 && !r.error, JSON.stringify(r));
ok('and no second brief is published on top of it', (await mod(5).get()).data().published === false);
ok('the empty-queue flag is cleared for next time', !(await course.get()).data().release.emptyNotifiedAt);

console.log('turned off');
await course.update({ 'release.enabled': false });
r = await releaseDueBrief(db, { now: at(MON, 4) });
ok('nothing goes out', r.skipped === 'releases turned off' && (await mod(5).get()).data().published === false, JSON.stringify(r));

server.close();
console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
process.exit(process.exitCode || 0);
