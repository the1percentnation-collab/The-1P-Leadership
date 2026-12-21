// The owner's alert for a new recorded session or practicum, end to end on
// the real emulators. A member writes a submission through the security
// rules, the shipped ownerCapstoneAlert trigger runs in the Functions
// emulator, and the test reads the email it sent from a local stand-in for
// the mail provider.
//
// What is pinned:
//   - a Leader Coach practicum and a Life Coach session each send one alert,
//     named for the right course, addressed to the owner, with replies going
//     to the coach's sign-in address;
//   - the only link in the alert is the review queue;
//   - a recording link that is not a web address is left out;
//   - a verdict written into the collection sends nothing.
//
// From tests/: `npm run e2e:capstone-alert`.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, addDoc, doc, setDoc, serverTimestamp } from 'firebase/firestore';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'demo-1p';
const CAPTURE_PORT = 8766;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name]); console.log('❌', name, '—', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const emails = [];
const capture = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/email_messages')) {
      emails.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { id: `msg_${emails.length}` } }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
});
await new Promise((r) => capture.listen(CAPTURE_PORT, '127.0.0.1', r));

async function signUp(email, displayName) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(AUTH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'e2e-password', displayName, returnSecureToken: true })
      });
      const j = await r.json();
      if (j.localId) return j.localId;
    } catch (e) { /* the Auth emulator is not up yet */ }
    await sleep(1000);
  }
  throw new Error('could not create ' + email);
}

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const leader = await signUp('leader-coach@e2e.test', 'Lee Leader');
const life = await signUp('life-coach@e2e.test', '');
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, `users/${leader}`), { email: 'someone-else@e2e.test', name: 'Lee Leader', role: 'user' });
  await setDoc(doc(db, `users/${life}`), { email: 'life-coach@e2e.test', name: 'Kim Life', role: 'user' });
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const mailFor = (needle) => emails.filter((e) => JSON.stringify(e).includes(needle));
async function waitForMail(needle, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (mailFor(needle).length) return mailFor(needle);
    await sleep(500);
  }
  return [];
}
const flat = (m) => JSON.stringify(m);

await t('a Leader Coach practicum alerts the owner once', async () => {
  await addDoc(collection(as(leader), `users/${leader}/capstone`), {
    courseSlug: '1p-clc-leader', sessionUrl: 'https://video.example/leader-1', notes: 'a short reflection',
    clientConsent: true, status: 'submitted', submittedAt: serverTimestamp()
  });
  const got = await waitForMail('Leader Coach practicum to review');
  assert(got.length === 1, `expected one alert, got ${got.length}: ${flat(emails.map((e) => e.subject))}`);
  const m = got[0];
  assert(m.subject === 'Leader Coach practicum to review: Lee Leader', m.subject);
  assert(/anthonybrown@the1pnation\.com/.test(flat(m.to)), 'not addressed to the owner: ' + flat(m.to));
  assert(/Client consent/.test(flat(m)) && /Confirmed/.test(flat(m)), 'consent is not shown');
  assert(/3 words/.test(flat(m)), 'the notes length is not shown');
});

await t('replies go to the address the coach signs in with, not the one on their profile', async () => {
  const m = mailFor('Leader Coach practicum to review')[0];
  assert(/leader-coach@e2e\.test/.test(flat(m)), 'the sign-in address is missing');
  assert(!/someone-else@e2e\.test/.test(flat(m)), 'the profile address was used');
});

await t('the only link is the review queue', async () => {
  const m = mailFor('Leader Coach practicum to review')[0];
  const hrefs = [...String(m.html_body || '').matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
  assert(hrefs.length === 1 && hrefs[0] === 'https://the1pnation.com/certification-admin', flat(hrefs));
});

await t('a Life Coach session is named for its course, with an unusable link left out', async () => {
  await addDoc(collection(as(life), `users/${life}/capstone`), {
    courseSlug: '1p-clc', sessionUrl: 'javascript:alert(1)', notes: '',
    clientConsent: true, status: 'submitted', submittedAt: serverTimestamp()
  });
  const got = await waitForMail('Life Coach recorded session to review');
  assert(got.length === 1, `expected one alert, got ${got.length}`);
  assert(got[0].subject === 'Life Coach recorded session to review: Kim Life', got[0].subject);
  assert(!/javascript:/.test(flat(got[0])), 'the bad link reached the email');
});

await t('a verdict written into the collection sends nothing', async () => {
  const before = emails.length;
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `users/${life}/capstone/verdict-1`), { courseSlug: '1p-clc', status: 'approved' });
  });
  await sleep(8000);
  assert(emails.length === before, 'an alert was sent for a verdict: ' + flat(emails.slice(before).map((e) => e.subject)));
});

await env.cleanup();
await new Promise((r) => capture.close(r));
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
