// Agent CRMs in a real browser: what the owner, an agent and an ordinary
// member each see, against the real rules and functions on the emulators.
//
// Run: `PLAYWRIGHT_PATH=... npm run e2e:agent-crm-ui` in tests/. Set SHOTS to
// a folder to keep screenshots.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PUB = path.join(ROOT, 'public');
const PROJECT = 'demo-1p';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const PORT = 8768;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const PASS = 'e2e-pass-123';

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(true); console.log('✅', name); }
  catch (e) { results.push(false); console.log('❌', name, '—', String(e && e.message || e).split('\n').slice(0, 4).join(' | ')); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

// ── The site, with firebase.js pointed at the emulators ───────────────────
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CDN = 'https://www.gstatic.com/firebasejs/10.12.0';
const firebaseJs = fs.readFileSync(path.join(PUB, 'js/firebase.js'), 'utf8')
  .replace('projectId: "the-1p-leadership"', `projectId: "${PROJECT}"`)
  .replace('  // Persist sessions', `  connectAuthEmulator(_auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(_db, '127.0.0.1', 8080);
  connectFunctionsEmulator(_functions, '127.0.0.1', 5001);
  // Persist sessions`)
  + `\nimport { connectAuthEmulator } from '${CDN}/firebase-auth.js';
import { connectFirestoreEmulator } from '${CDN}/firebase-firestore.js';
import { connectFunctionsEmulator } from '${CDN}/firebase-functions.js';\n`;
assert(/connectAuthEmulator\(_auth/.test(firebaseJs) && firebaseJs.includes(`"${PROJECT}"`), 'firebase.js changed shape');
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
  if (p === '/js/firebase.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(firebaseJs); return; }
  let f = path.join(PUB, p === '/' ? 'index.html' : p);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// ── Google, as far as the functions can tell ─────────────────────────────
const gmail = [];
const google = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let out = { data: { id: 'x' } };
    if (req.url === '/google/token') out = { access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/gmail.send' };
    else if (req.url === '/google/v1/userinfo') out = { email: 'dana.sends@gmail.test' };
    else if (req.url.startsWith('/google/gmail/')) { gmail.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString('utf8')); out = { id: `g${gmail.length}`, threadId: 't1' }; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
  });
});
await new Promise((r) => google.listen(8766, '127.0.0.1', r));

// ── People ────────────────────────────────────────────────────────────────
const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
const admin = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
const write = (p, d) => admin((db) => setDoc(doc(db, p), d, { merge: true }));
const read = (p) => admin(async (db) => (await getDoc(doc(db, p))).data());
const list = (p) => admin(async (db) => (await getDocs(collection(db, p))).docs.map((d) => ({ id: d.id, ...d.data() })));
async function account(email, name, claims) {
  const post = (op, body, auth) => fetch(`${AUTH}/accounts:${op}?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer owner' } : {}) }, body: JSON.stringify(body)
  }).then((r) => r.json());
  const j = await post('signUp', { email, password: PASS, displayName: name, returnSecureToken: true });
  if (claims) await post('update', { localId: j.localId, customAttributes: JSON.stringify(claims) }, true);
  return { uid: j.localId, email };
}
const owner = await account('owner@ui.test', 'Olive Owner', { role: 'owner' });
const dana = await account('dana@ui.test', 'Dana Agent');
const member = await account('member@ui.test', 'Max Member');
const base = { onboardedAt: new Date(), onboardingComplete: true, tourSeenAt: new Date() };
await write(`users/${owner.uid}`, { ...base, email: owner.email, displayName: 'Olive Owner', role: 'owner', companyId: 'co-main' });
await write(`users/${dana.uid}`, { ...base, email: dana.email, displayName: 'Dana Agent', role: 'user', companyId: null });
await write(`users/${member.uid}`, { ...base, email: member.email, displayName: 'Max Member', role: 'user', companyId: null });
await write('companies/co-main', { name: 'Main CRM', adminUids: [owner.uid], seatCount: 10, seatsUsed: 0 });
await write('companies/co-main/contacts/m1', { name: 'Main Lead', email: 'm@x.test', phone: '2145550111', stage: 'new', tags: [], createdAt: new Date(), lastActivityAt: new Date(), smsConsent: true });
const WS = `companies/agent-${dana.uid}`;

for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${FN}/listAgentCrms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}' })).status === 401) break; } catch (e) {}
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch();
const problems = [];
async function signIn(who, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  await context.route(/googletagmanager|google-analytics/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => problems.push(`${who.email} ${page.url()}: ${e.message}`));
  page.on('console', (m) => { if (/permission|insufficient/i.test(m.text())) problems.push(`${who.email} ${page.url()}: ${m.text().slice(0, 200)}`); });
  await page.goto(`${ORIGIN}/styles.css`);
  await page.evaluate(async ([email, pass, cdn]) => {
    const { auth } = await import('/js/firebase.js');
    const { signInWithEmailAndPassword } = await import(`${cdn}/firebase-auth.js`);
    await signInWithEmailAndPassword(auth, email, pass);
  }, [who.email, PASS, CDN]);
  return page;
}
const go = (page, p) => page.goto(ORIGIN + p, { waitUntil: 'load' });
const nav = (page) => page.locator('.crm-nav .crm-nav-label').allTextContents();
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: false }); };

const op = await signIn(owner);
await t('the owner turns on an agent CRM from the owner console', async () => {
  await go(op, '/owner.html');
  await op.getByText('No agent CRMs yet.').waitFor();
  await op.fill('#agent-email', dana.email);
  await op.click('#agent-add');
  await op.getByText('Dana Agent now has a CRM').waitFor();
  await op.locator('#agents-body').getByText('Turn off').waitFor();
  assert(!(await op.locator('#companies-body').textContent()).includes("Dana's CRM"), 'listed as an ordinary company');
  await op.locator('#agent-crm-card').scrollIntoViewIfNeeded();
  await shot(op, 'owner-console');
});

const dp = await signIn(dana);
await t('the agent sees My CRM, and only the pages that are open', async () => {
  await go(dp, '/courses.html');
  await dp.locator('#ak-sidebar').getByText('My CRM').waitFor({ state: 'attached' });
  assert(!/Admin Console|Manage Store/.test(await dp.locator('#ak-sidebar').textContent()), 'the back office is showing');
  await shot(dp, 'agent-sidebar');
  await go(dp, '/crm.html');
  await dp.locator('#btn-new-contact').waitFor();
  assert((await nav(dp)).join() === 'Dashboard,Contacts,Opportunities,Tasks,Email', (await nav(dp)).join());
});
await t('the agent imports a phone-only list', async () => {
  await dp.locator('#btn-import-csv').evaluate((a) => a.click());
  await dp.getByText('Or paste CSV text').click();
  await dp.fill('#paste-area', 'First Name,Last Name,Phone\nPat,Client,(214) 555-0101\nSam,Client,214-555-0101\nNo,Number,');
  await dp.click('#paste-go');
  await dp.getByText('2 to import').waitFor();
  await shot(dp, 'agent-import');
  await dp.click('#run-import');
  await dp.getByText('2 created').waitFor();
  assert((await list(`${WS}/contacts`)).length === 2);
});
let contactId;
await t('the board offers a call and a text', async () => {
  await go(dp, '/crm.html');
  await dp.getByText('Pat Client').first().waitFor();
  assert(await dp.locator('[data-quick-call]').count() > 0 && await dp.locator('[data-quick-text]').count() > 0);
  await shot(dp, 'agent-contacts');
  contactId = (await list(`${WS}/contacts`)).find((c) => c.name === 'Pat Client').id;
});
await t('the contact card has notes and tasks, with locked features gone', async () => {
  await go(dp, `/contact.html?id=${contactId}`);
  await dp.locator('#cp-note').waitFor();
  for (const sel of ['#btn-schedule-contact', '#btn-sequence-contact', '#ct-beta-wrap', '#btn-record-consent', '#ct-recruit', '#side-upcoming']) {
    assert(!(await dp.locator(sel).isVisible()), `${sel} is showing`);
  }
  await dp.fill('#cp-note', 'Met at the workshop');
  await dp.locator('#tl-compose-body button').first().click();
  await dp.locator('#tl-feed').getByText('Met at the workshop').waitFor();
  await shot(dp, 'agent-contact');
});
await t('a text opens Messages on the agent phone and is logged only once they say so', async () => {
  const texts = async () => (await list(`${WS}/contacts/${contactId}/activities`)).filter((a) => a.type === 'phone_text');
  await dp.click('#btn-text-contact');
  await dp.fill('#cp-pt', 'Hi Pat, free Tuesday & Friday?');
  await dp.click('#cp-pt-open');
  const href = await dp.getAttribute('#cp-pt-open', 'href');
  assert(href === 'sms:+12145550101?&body=Hi%20Pat%2C%20free%20Tuesday%20%26%20Friday%3F', href);
  await shot(dp, 'agent-text');
  await dp.click('#cp-pt-no');
  assert(!(await dp.locator('#cp-pt-ask').isVisible()) && (await texts()).length === 0, 'logged without a yes');
  await dp.click('#cp-pt-open');
  await dp.click('#cp-pt-yes');
  await dp.locator('#tl-feed').getByText('free Tuesday').waitFor();
  assert((await texts()).length === 1);
  const c = (await list(`${WS}/contacts`)).find((x) => x.name === 'Pat Client');
  assert(c.lastContactChannel === 'sms', `channel: ${c.lastContactChannel}`);
  await shot(dp, 'agent-text-logged');
  await dp.check('#ct-dnc');
  await dp.waitForFunction(() => document.getElementById('btn-text-contact').disabled && !document.getElementById('cp-pt-open'));
  await dp.uncheck('#ct-dnc');
  await dp.waitForFunction(() => !document.getElementById('btn-text-contact').disabled);
});
await t('a call opens the agent phone and its outcome is logged', async () => {
  // Outside calling hours the page asks first; leaving mid-call may ask too.
  dp.on('dialog', (d) => d.accept().catch(() => {}));
  await dp.click('#btn-call-contact');
  const calls = async () => list(`${WS}/calls`);
  for (let i = 0; i < 40 && !(await calls()).some((c) => c.status === 'in-progress'); i++) await dp.waitForTimeout(250);
  const [c] = await calls();
  assert(c && c.mode === 'manual' && c.status === 'in-progress', `call: ${JSON.stringify(c)}`);
  await shot(dp, 'agent-call');
});
await t('deals, tasks and the dashboard open', async () => {
  for (const [url, title] of [['/opportunities.html', 'Opportunities'], ['/tasks.html', 'Tasks'], ['/crm-dashboard.html', 'Dashboard']]) {
    await go(dp, url);
    await dp.locator('.crm-appbar-title', { hasText: title }).waitFor();
    await dp.waitForTimeout(1500);
    const text = await dp.locator('#crm-content').textContent();
    assert(!/Loading|Crunching|not an admin|backfill/i.test(text), `${url}: ${text.slice(0, 200)}`);
  }
  await dp.getByText('Needs contacting').first().waitFor();
  await shot(dp, 'agent-dashboard');
});
await t('the owner approves an email for agents to send', async () => {
  await go(op, '/owner.html');
  await op.getByText('None yet. Agents cannot send').waitFor();
  await op.fill('#ate-name', 'Year-end check-in');
  await op.fill('#ate-subject', 'Quick question, {{firstName}}');
  await op.fill('#ate-text', 'Hi {{firstName}},\n\nDo you have 15 minutes this week?\n\n{{agentName}}');
  await op.click('#ate-save');
  await op.locator('#ate-body').getByText('Approved').waitFor();
  await op.locator('#agent-emails-card').scrollIntoViewIfNeeded();
  await shot(op, 'owner-agent-emails');
});
await t('the agent connects Gmail and sets their name and address', async () => {
  // Google's consent screen, answered yes. The callback returns to the live
  // site's address, so only its path is followed here.
  await dp.route('https://accounts.google.com/**', async (route) => {
    const state = new URL(route.request().url()).searchParams.get('state');
    const cb = await fetch(`${FN}/googleOAuthCallback?code=abc&state=${state}`, { redirect: 'manual' });
    const to = new URL(cb.headers.get('location'));
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(ORIGIN + to.pathname + to.search)})</script>` });
  });
  await go(dp, '/agent-email.html');
  await dp.locator('#ae-connect').waitFor();
  await shot(dp, 'email-connect');
  await dp.click('#ae-connect');
  await dp.getByText('Connected dana.sends@gmail.test').waitFor();
  assert(!dp.url().includes('finish='), 'the one-time code stayed in the address bar');
  await dp.getByText('Save your mailing address above').waitFor();
  await dp.fill('#ae-postal', '1 Main St, Dallas, TX 75201');
  await dp.click('#ae-save');
  await dp.getByText('Saved.').waitFor();
});
await t('the agent emails one contact from the contact card', async () => {
  await write(`${WS}/contacts/${contactId}`, { email: 'pat@list.test', tags: ['Client'] });
  await go(dp, `/contact.html?id=${contactId}&compose=email`);
  await dp.fill('#cp-em-subject', 'Good to meet you');
  await dp.fill('#cp-em-body', 'Thanks for coming.');
  await dp.click('#cp-em-send');
  await dp.locator('#tl-feed').getByText('Good to meet you').waitFor();
  assert(gmail.length === 1 && /^To: pat@list\.test/m.test(gmail[0]), 'it did not go to Gmail');
  assert(!/anthony-brown/.test(await dp.locator('#tl-feed').innerHTML()), "the founder's photo is on an agent's email");
  await shot(dp, 'agent-contact-email');
});
await t('the agent sends a campaign to a tag, after seeing the number', async () => {
  await go(dp, '/agent-email.html');
  await dp.locator('#ae-preview').getByText('Do you have 15 minutes').waitFor();
  assert(await dp.locator('#ae-send').isDisabled(), 'it can be sent to nobody in particular');
  await dp.selectOption('#ae-mode', 'tags');
  await dp.locator('#ae-tags').getByText('Client').click();
  await dp.getByText('1 person will get this.').waitFor();
  await shot(dp, 'email-campaign');
  await dp.click('#ae-send');
  await dp.getByText('1 of 1 sent').waitFor();
  assert(gmail.length === 2, `${gmail.length} messages`);
  await dp.getByText('Your campaigns').scrollIntoViewIfNeeded();
  await shot(dp, 'email-sent');
  await dp.setViewportSize({ width: 390, height: 844 });
  await go(dp, '/agent-email.html');
  await dp.locator('#ae-send').waitFor();
  assert(await dp.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'it scrolls sideways on a phone');
  await shot(dp, 'email-phone');
  await dp.setViewportSize({ width: 1280, height: 900 });
});
await t('locked CRM pages and the back office turn the agent away', async () => {
  for (const url of ['/campaigns.html', '/sequences.html', '/conversations.html', '/dialer.html', '/calendar.html', '/crm-settings.html', '/recruiting.html', '/crm-ai-log.html', '/admin.html']) {
    await go(dp, url);
    if (url === '/campaigns.html') await dp.getByText('Admin access required.').waitFor();
    else if (url !== '/admin.html') await dp.waitForURL((u) => !u.pathname.startsWith(url.replace('.html', '')), { waitUntil: 'commit' }).catch(() => { throw new Error(`${url} stayed open`); });
    else { await dp.waitForTimeout(1500); assert(!(await dp.locator('#panel').isVisible().catch(() => false)), 'the admin console opened'); }
  }
});

await t('the owner cannot open the agent CRM, even by its address', async () => {
  await go(op, `/crm.html?companyId=agent-${dana.uid}`);
  await op.waitForTimeout(2500);
  assert(!/Pat Client|Sam Client/.test(await op.locator('body').textContent()), 'client names are showing');
  await go(op, `/contact.html?id=${contactId}&companyId=agent-${dana.uid}`);
  await op.waitForTimeout(2500);
  assert(!/Pat Client|Met at the workshop/.test(await op.locator('body').textContent()), 'the contact opened');
});
const ownerRefusals = problems.splice(0).filter((p) => !(p.startsWith(owner.email) && /companyId=agent-|crm\.html|contact\.html/.test(p)));
await t("the owner's own CRM still has everything", async () => {
  await go(op, '/crm.html?companyId=co-main');
  await op.getByText('Main Lead').first().waitFor();
  assert(!(await nav(op)).includes('Email'), 'the agent email page is in the main menu');
  assert((await nav(op)).includes('Campaigns') && (await nav(op)).includes('Settings'));
  assert(await op.locator('[data-quick-text]').count() > 0, 'texting is gone from the main CRM');
  await go(op, '/contact.html?id=m1&companyId=co-main');
  await op.locator('#btn-send-email').waitFor();
  assert(await op.locator('#btn-text-contact').isVisible() && await op.locator('[data-compose="email"]').isVisible());
});
await t('an ordinary member has no CRM', async () => {
  const mp = await signIn(member);
  await go(mp, '/courses.html');
  await mp.locator('#ak-sidebar').getByText('Courses').first().waitFor({ state: 'attached' });
  await mp.waitForTimeout(1000);
  assert(!(await mp.locator('#ak-sidebar').textContent()).includes('My CRM'));
  await go(mp, '/crm.html');
  await mp.waitForURL((u) => !u.pathname.startsWith('/crm'), { waitUntil: 'commit' });
});
await t('on a phone the agent finds My CRM under More', async () => {
  const pp = await signIn(dana, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await go(pp, '/courses.html');
  await pp.locator('#mnav-more').click();
  await pp.locator('#mnav-sheet').getByText('My CRM').waitFor();
  await pp.waitForTimeout(400);
  await shot(pp, 'agent-phone-menu');
});
await t('turning it off removes the agent access', async () => {
  op.on('dialog', (d) => d.accept());
  await go(op, '/owner.html');
  await op.locator('#agents-body').getByText('Turn off').click();
  await op.getByText('CRM turned off').waitFor();
  await go(dp, '/crm.html');
  await dp.waitForURL((u) => !u.pathname.startsWith('/crm'), { waitUntil: 'commit' });
  assert((await read(WS)).status === 'off' && (await list(`${WS}/contacts`)).length === 2);
});
await t('no page threw or was refused data it asked for', async () => {
  const all = [...ownerRefusals, ...problems];
  assert(!all.length, [...new Set(all)].slice(0, 6).join('\n'));
});

await browser.close();
server.close();
google.close();
await env.cleanup();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
