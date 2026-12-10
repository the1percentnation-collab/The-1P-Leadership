// The free assessments, end to end, on the real emulators: every one of the
// library's results saves to the right member's profile with the result the
// report showed, lands on that member's one CRM contact with the right tags,
// is never recorded twice for one sitting, keeps what a real retake replaced,
// and is never overwritten by a stranger typing a member's email.
//
// Run: `npm run e2e:assessments` in tests/ (writes fake secrets and removes them).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';
import { loadPure } from './_load-pure.mjs';

const { scoreAssessment, buildReport, resultLabel, resultFromSaved } = await loadPure('assessment-core.js');
const { ASSESSMENTS, getAssessment } = await loadPure('assessments-data.js');

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')]); console.log('❌', name, ':', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Email capture: what the functions think is Telnyx ─────────────────────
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
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => capture.listen(8766, '127.0.0.1', r));

async function call(name, data, token) {
  const r = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data })
  });
  return r.json();
}

for (let i = 0; i < 60; i++) {
  try {
    const r = await call('submitAssessment', {});
    if (r && r.error) break;
  } catch (e) { /* not yet */ }
  await sleep(1000);
}

async function account(email) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'e2e-pass-123', returnSecureToken: true })
  });
  const j = await r.json();
  return { uid: j.localId, token: j.idToken };
}

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const admin = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
const read = (p) => admin(async (db) => { const s = await getDoc(doc(db, p)); return s.exists() ? s.data() : null; });
const list = (p) => admin(async (db) => (await getDocs(collection(db, p))).docs.map((d) => Object.assign({ id: d.id }, d.data())));

// The CRM every member lands in.
await admin(async (db) => { await setDoc(doc(db, 'companies/academy'), { name: 'The One Percent', adminUids: [] }); });

// What the runner page sends for a set of answers (payloadFor in
// assessment-page.js), built with the same engine.
let x = 17;
const next = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
function sitting(def, pick) {
  const answers = Object.fromEntries(def.questions.map((q, i) => [i, pick ? pick(q, i) : 1 + Math.floor(next() * 5)]));
  const r = scoreAssessment(def, answers);
  const dims = Object.fromEntries(r.dims.map((d) => [d.key, d.score]));
  return {
    r, answers,
    payload: {
      slug: def.slug, mode: def.mode, score: r.overall, label: resultLabel(def, r), oneLine: buildReport(def, r).oneLine,
      dims, highest: r.highest, lowest: r.lowest, profile: { role: 'manager', teamSize: '1-10' },
      answers: def.questions.map((_, i) => answers[i]), utm: { source: 'e2e', medium: 'test', campaign: 'audit' }
    }
  };
}

const morgan = await account('morgan@e2e.test');
const riley = await account('riley@e2e.test');
await admin(async (db) => {
  await setDoc(doc(db, `users/${morgan.uid}`), { email: 'morgan@e2e.test', displayName: 'Morgan Member', role: 'user', companyId: null });
  await setDoc(doc(db, `users/${riley.uid}`), { email: 'riley@e2e.test', displayName: 'Riley Other', role: 'user', companyId: null });
});

const sent = {};
await t(`all ${ASSESSMENTS.length} assessments save to the member who took them, as the report showed`, async () => {
  for (const def of ASSESSMENTS) {
    const s = sitting(def);
    sent[def.slug] = s;
    const res = await call('submitAssessment', s.payload, morgan.token);
    assert(res.result && res.result.ok, `${def.slug}: ${JSON.stringify(res)}`);
  }
  const saved = await list(`users/${morgan.uid}/assessments`);
  assert(saved.length === ASSESSMENTS.length, `saved ${saved.length}`);
  for (const def of ASSESSMENTS) {
    const s = sent[def.slug];
    const d = saved.find((y) => y.id === def.slug);
    assert(d, `${def.slug} missing from the profile`);
    assert(d.slug === def.slug && d.title === def.title && d.category === def.category && d.mode === def.mode, `${def.slug} meta ${JSON.stringify([d.title, d.category, d.mode])}`);
    assert(d.score === s.r.overall && d.label === s.payload.label && d.highest === s.r.highest, `${def.slug} result ${JSON.stringify([d.score, d.label, d.highest])}`);
    assert(Object.keys(d.dims).length === def.dimensions.length && def.dimensions.every((m) => d.dims[m.key] === s.payload.dims[m.key]), `${def.slug} areas`);
    assert(d.answers.length === def.questions.length && d.takenCount === 1 && !d.previous && d.completedAt, `${def.slug} bookkeeping`);
    // Reopened from the profile, it is the same report.
    const back = resultFromSaved(def, d);
    assert(buildReport(def, back).headline === buildReport(def, s.r).headline && back.profileType === s.r.profileType, `${def.slug} reopens differently`);
  }
  assert((await list(`users/${riley.uid}/assessments`)).length === 0, 'a result landed on another member');
});

await t('every result is on the member\'s one CRM contact, tagged by assessment and interest', async () => {
  const user = await read(`users/${morgan.uid}`);
  const contacts = (await list('companies/academy/contacts')).filter((c) => c.email === 'morgan@e2e.test');
  assert(contacts.length === 1 && contacts[0].id === user.crmContactId, `contacts: ${contacts.length}`);
  const tags = contacts[0].tags || [];
  for (const def of ASSESSMENTS) assert(tags.includes(`Assessment: ${def.title}`), `no tag for ${def.slug}`);
  for (const tag of ['Assessment Taker', 'Member', 'Segment: Leader', 'Role: Manager', 'Campaign: audit', 'Interest: Self', 'Interest: Purpose', 'Interest: Leadership', 'Interest: Team', 'Interest: Finances']) {
    assert(tags.includes(tag), `missing tag ${tag}`);
  }
  assert(!tags.includes('Priority Lead'), 'a manager of 1 to 10 is not a priority lead');
  const acts = (await list(`companies/academy/contacts/${contacts[0].id}/activities`)).filter((a) => a.type === 'assessment');
  assert(acts.length === ASSESSMENTS.length, `activities: ${acts.length}`);
  for (const def of ASSESSMENTS) {
    const a = acts.find((y) => y.meta && y.meta.slug === def.slug);
    assert(a && a.description.includes(sent[def.slug].payload.label), `${def.slug} activity`);
    // A type result carries no number out of 100.
    assert(/\(score \d+\)/.test(a.description) === (def.mode === 'score'), `${def.slug}: ${a.description}`);
  }
});

await t('the same sitting sent again is not recorded twice', async () => {
  const def = getAssessment('alignment-scorecard');
  const res = await call('submitAssessment', sent[def.slug].payload, morgan.token);
  assert(res.result && res.result.ok, JSON.stringify(res));
  const d = await read(`users/${morgan.uid}/assessments/${def.slug}`);
  assert(d.takenCount === 1 && !d.previous, `counted again: ${d.takenCount}`);
  const history = (await list(`users/${morgan.uid}/assessmentHistory`)).filter((h) => h.slug === def.slug);
  assert(history.length === 1, `history: ${history.length}`);
});

await t('a real retake replaces the result and keeps the one before it', async () => {
  const def = getAssessment('alignment-scorecard');
  const first = sent[def.slug];
  const again = sitting(def, (q) => (q.reverse ? 1 : 5));
  const res = await call('submitAssessment', again.payload, morgan.token);
  assert(res.result && res.result.ok, JSON.stringify(res));
  const d = await read(`users/${morgan.uid}/assessments/${def.slug}`);
  assert(d.score === 100 && d.label === 'Aligned' && d.takenCount === 2, JSON.stringify([d.score, d.label, d.takenCount]));
  assert(d.previous && d.previous.score === first.r.overall && d.previous.label === first.payload.label, JSON.stringify(d.previous));
});

await t('a visitor unlocks by name and email: an account, the result, one contact, one email', async () => {
  const def = getAssessment('leadership-style');
  const s = sitting(def, (q) => (q.dim === 'coach' ? 5 : 2));
  const before = emails.length;
  const res = await call('claimAssessment', Object.assign({ name: 'Vera Visitor', email: 'vera@e2e.test' }, s.payload));
  assert(res.result && res.result.status === 'created' && res.result.saved && res.result.emailed, JSON.stringify(res));
  const users = await list('users');
  const vera = users.find((u) => u.email === 'vera@e2e.test');
  assert(vera && vera.displayName === 'Vera Visitor' && vera.signupSource === 'assessment', 'no profile for the visitor');
  const d = await read(`users/${vera.id}/assessments/${def.slug}`);
  assert(d && d.label === 'You lead like a Coach' && d.highest === 'coach' && d.mode === 'profile', JSON.stringify(d && [d.label, d.highest]));
  const mail = emails.slice(before).filter((e) => JSON.stringify(e).includes('vera@e2e.test'));
  assert(mail.length === 1, `emails: ${mail.length}`);
  const body = mail[0].text_body || '';
  assert(body.includes('You lead like a Coach') && !/out of 100/.test(body), `a type result was given a score: ${body.slice(0, 200)}`);
  await sleep(1500);
  const contacts = (await list('companies/academy/contacts')).filter((c) => c.email === 'vera@e2e.test');
  assert(contacts.length === 1 && contacts[0].tags.includes(`Assessment: ${def.title}`), `contacts: ${contacts.length}`);

  // The same visitor logs in on that device: the page may send the result again.
  await fetch(`${AUTH}/accounts:update?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: vera.id, password: 'e2e-pass-123' })
  });
  const login = await (await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'vera@e2e.test', password: 'e2e-pass-123', returnSecureToken: true })
  })).json();
  assert(login.idToken, `could not log the visitor in: ${JSON.stringify(login).slice(0, 200)}`);
  const dup = await call('submitAssessment', s.payload, login.idToken);
  assert(dup.result && dup.result.ok, JSON.stringify(dup));
  const after = await read(`users/${vera.id}/assessments/${def.slug}`);
  assert(after.takenCount === 1 && !after.previous, `logging in recorded it twice: ${after.takenCount}`);
});

await t('a score result is emailed with its number', async () => {
  const def = getAssessment('burnout-check');
  const s = sitting(def, () => 3);
  const before = emails.length;
  const res = await call('claimAssessment', Object.assign({ name: 'Sam Score', email: 'sam@e2e.test' }, s.payload));
  assert(res.result && res.result.status === 'created', JSON.stringify(res));
  const body = (emails.slice(before).find((e) => JSON.stringify(e).includes('sam@e2e.test')) || {}).text_body || '';
  assert(body.includes('Stretched Thin (50 out of 100)'), body.slice(0, 240));
});

await t('typing a member\'s email never overwrites the result they already have', async () => {
  const def = getAssessment('alignment-scorecard');
  const stranger = sitting(def, (q) => (q.reverse ? 5 : 1));
  const res = await call('claimAssessment', Object.assign({ name: 'Not Morgan', email: 'morgan@e2e.test' }, stranger.payload));
  assert(res.result && res.result.status === 'existing' && res.result.saved === false, JSON.stringify(res));
  const d = await read(`users/${morgan.uid}/assessments/${def.slug}`);
  assert(d.score === 100 && d.takenCount === 2, `overwritten: ${d.score}`);
  assert((await read(`users/${morgan.uid}`)).displayName === 'Morgan Member', 'the name was changed');
});

await t('a member reads only their own results', async () => {
  const mine = env.authenticatedContext(morgan.uid).firestore();
  const theirs = env.authenticatedContext(riley.uid).firestore();
  assert((await getDocs(collection(mine, `users/${morgan.uid}/assessments`))).size === ASSESSMENTS.length, 'cannot read own results');
  let blocked = false;
  try { await getDocs(collection(theirs, `users/${morgan.uid}/assessments`)); } catch (e) { blocked = true; }
  assert(blocked, 'another member could read the results');
  let wrote = true;
  try { await setDoc(doc(mine, `users/${morgan.uid}/assessments/burnout-check`), { score: 100 }); } catch (e) { wrote = false; }
  assert(!wrote, 'a member could write their own score');
});

capture.close();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
