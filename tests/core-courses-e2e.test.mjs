// The four core courses, in the real course player, on the Firebase emulators.
//
// The per-course tests (mindset-course.test.cjs and the rest) read the lesson
// files. This one runs what a person actually goes through:
//
//   1. the real seed scripts write the lessons, as drafts;
//   2. the owner previews every lesson in the shipped player;
//   3. the real publish script releases them and the course is set live;
//   4. a member reads the course on a phone: writes in the workbook, ticks the
//      tracker, marks every lesson complete and reaches the certificate;
//   5. someone who has not bought the course cannot open it.
//
// Nothing in public/ is stubbed except the two lines that point the SDK at
// the emulators and the sign-in, the same way reader-e2e.test.mjs does it.
// Reads go through firestore.rules.
//
// Needs the Auth and Firestore emulators, Chromium via Playwright, and
// `npm ci` in scripts/ and tests/. From tests/:
//   npm run e2e:core-courses
// Set CORE_E2E_SHOTS=/some/dir to keep screenshots of each course, and
// CORE_E2E_ONLY=<slug> to run a single course.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, updateDoc } from 'firebase/firestore';

const require = createRequire(import.meta.url);
const { chromium, devices } = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PUB = path.join(ROOT, 'public');
const SDK_DIR = path.join(ROOT, 'tests', 'node_modules', 'firebase');
const PURIFY = path.join(ROOT, 'tests', 'node_modules', 'dompurify', 'dist', 'purify.es.mjs');
const PROJECT = 'demo-1p';
const AUTH = 'http://127.0.0.1:9099';
const PORT = 8768;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.CORE_E2E_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// CORE_E2E_ONLY=faith-leadership runs one course, for a quick look at it.
const COURSES = ['seed-mindset.js', 'seed-performance.js', 'seed-business.js', 'seed-faith.js'].map((file) => {
  const s = require(path.join(ROOT, 'scripts', file));
  return { file, slug: s.SLUG, title: s.TITLE, price: s.PRICE, lessons: s.loadLessons() };
}).filter((c) => !process.env.CORE_E2E_ONLY || c.slug === process.env.CORE_E2E_ONLY);
if (!COURSES.length) throw new Error(`CORE_E2E_ONLY names no course: ${process.env.CORE_E2E_ONLY}`);

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')]); console.log('❌', name, '-', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || 'not equal'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const count = (html, re) => (html.match(re) || []).length;

// ── Static server for public/, as Firebase Hosting serves it ──────────────
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
  if (p === '/') p = '/index.html';
  let f = path.join(PUB, p);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html'; // cleanUrls
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// ── Emulator users ────────────────────────────────────────────────────────
async function createAuthUser(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const j = await r.json();
  if (!j.localId) throw new Error('auth emulator signUp failed: ' + JSON.stringify(j));
  return j.localId;
}
const PW = 'password123';
const ownerUid = await createAuthUser('owner@e2e.test', PW);
const memberUid = await createAuthUser('member@e2e.test', PW);
const outsiderUid = await createAuthUser('outsider@e2e.test', PW);
// The owner is the owner by a custom claim (the bootstrapOwner function sets
// it), and the rules read the claim, not the users record.
{
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: ownerUid, customAttributes: JSON.stringify({ role: 'owner' }) })
  });
  if (!r.ok) throw new Error('could not set the owner claim: ' + await r.text());
}
const OWNER = { email: 'owner@e2e.test', password: PW };
const MEMBER = { email: 'member@e2e.test', password: PW };
const OUTSIDER = { email: 'outsider@e2e.test', password: PW };

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: '127.0.0.1', port: 8080, rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }
});
/** Runs fn(db) with the rules off: the test's own reads and the server-side writes it stands in for. */
async function admin(fn) {
  let out;
  await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); });
  return out;
}
const today = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const goal = new Date(today.getTime() + 60 * 86400000);
await admin(async (db) => {
  await setDoc(doc(db, `users/${ownerUid}`), { email: OWNER.email, role: 'owner', onboardingComplete: true });
  // A member who bought all four: the Stripe webhook writes the enrollment and
  // /commit.html (through its callable) the commitment.
  await setDoc(doc(db, `users/${memberUid}`), { email: MEMBER.email, role: 'user', onboardingComplete: true, enrolledCourseSlugs: COURSES.map((c) => c.slug) });
  for (const c of COURSES) {
    await setDoc(doc(db, `users/${memberUid}/courseCommitments/${c.slug}`), { startDate: iso(today), goalDate: iso(goal), weeklyMinutes: 120, sessionMinutes: 30, days: [1, 3, 5] });
  }
  await setDoc(doc(db, `users/${outsiderUid}`), { email: OUTSIDER.email, role: 'user', onboardingComplete: true, enrolledCourseSlugs: [] });
});

// ── The repo's own scripts, pointed at the emulator ───────────────────────
const SCRIPT_ENV = { ...process.env, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', GCLOUD_PROJECT: PROJECT, GOOGLE_CLOUD_PROJECT: PROJECT };
delete SCRIPT_ENV.GOOGLE_APPLICATION_CREDENTIALS;
function script(file, args = []) {
  return execFileSync('node', [path.join(ROOT, 'scripts', file), ...args], { env: SCRIPT_ENV, cwd: path.join(ROOT, 'scripts'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
const courseDoc = (slug) => admin(async (db) => (await getDoc(doc(db, `courses/${slug}`))).data());
const moduleDocs = (slug) => admin(async (db) => (await getDocs(collection(db, `courses/${slug}/modules`))).docs.map((d) => d.data()));

// ── The two shipped files that need pointing at the emulators ─────────────
const firebaseJs = fs.readFileSync(path.join(PUB, 'js/firebase.js'), 'utf8')
  .replace('projectId: "the-1p-leadership"', `projectId: "${PROJECT}"`)
  + `
import { connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { connectFirestoreEmulator } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
connectAuthEmulator(_auth, '${AUTH}', { disableWarnings: true });
connectFirestoreEmulator(_db, '127.0.0.1', 8080);
`;
const shippedAuth = fs.readFileSync(path.join(PUB, 'js/auth.js'), 'utf8');
const authHook = `if (firebaseReady) {
  const __who = JSON.parse(localStorage.getItem('__e2e_user') || 'null');
  (__who ? signInWithEmailAndPassword(auth, __who.email, __who.password) : Promise.resolve())
    .catch((e) => console.error('e2e sign-in failed', e))
    .then(() => onAuthStateChanged(auth, (u) => {`;
if (!shippedAuth.includes('if (firebaseReady) {\n  onAuthStateChanged(auth, (u) => {')) throw new Error('auth.js shape changed; update the e2e hook');
const authJs = shippedAuth
  .replace('if (firebaseReady) {\n  onAuthStateChanged(auth, (u) => {', authHook)
  .replace(/_authReadyResolve\(u\);\n  \}\);\n\}/, '_authReadyResolve(u);\n  }));\n}');

const SDK = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js', 'firebase-functions.js', 'firebase-storage.js', 'firebase-app-check.js'];
const browser = await chromium.launch();
const pageErrors = [];

async function makeContext(who, device = { viewport: { width: 1280, height: 900 } }) {
  const ctx = await browser.newContext(device);
  await ctx.addInitScript((w) => { localStorage.setItem('__e2e_user', JSON.stringify(w)); }, who);
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'www.gstatic.com') {
      const base = path.basename(u.pathname);
      // The npm bundles import each other by their own version's CDN URL;
      // rewrite it so every module resolves to the one URL the site uses.
      if (SDK.includes(base)) return route.fulfill({
        body: fs.readFileSync(path.join(SDK_DIR, base), 'utf8').replace(/firebasejs\/[\d.]+\//g, 'firebasejs/10.12.0/'),
        contentType: 'text/javascript'
      });
      return route.abort();
    }
    // The lesson sanitizer, at the version course-renderer.js pins.
    if (u.hostname === 'cdn.jsdelivr.net' && u.pathname === '/npm/dompurify@3.1.6/dist/purify.es.mjs') {
      return route.fulfill({ body: fs.readFileSync(PURIFY, 'utf8'), contentType: 'text/javascript' });
    }
    if (u.hostname === '127.0.0.1' && u.port === String(PORT)) {
      if (u.pathname === '/js/firebase.js') return route.fulfill({ body: firebaseJs, contentType: 'text/javascript' });
      if (u.pathname === '/js/auth.js') return route.fulfill({ body: authJs, contentType: 'text/javascript' });
      return route.continue();
    }
    if (u.hostname === '127.0.0.1') return route.continue(); // emulators
    return route.abort(); // fonts, analytics, the functions host
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { pageErrors.push(e.message); console.log('   [pageerror]', e.message); });
  return { ctx, page };
}

/**
 * Waits for the course page to land on `want` (welcome, roadmap, player or
 * coming-soon) and returns the view it is actually showing. The welcome view
 * is on screen from the first paint, so for it this waits for the page to
 * reach its decision: the "available" list is drawn immediately before.
 */
async function settled(page, want) {
  const view = () => page.evaluate(() => ['workspace-roadmap', 'workspace-player', 'workspace-coming-soon', 'workspace-welcome']
    .find((id) => { const el = document.getElementById(id); return el && !el.hidden; }).replace('workspace-', ''));
  try {
    if (want === 'welcome') {
      await page.waitForFunction(() => document.getElementById('welcome-available').children.length > 0, null, { timeout: 30000 });
      await page.waitForTimeout(400);
    } else {
      await page.waitForFunction((id) => { const el = document.getElementById(id); return el && !el.hidden && el.children.length > 0; }, `workspace-${want}`, { timeout: 30000 });
    }
  } catch (e) { /* report what is showing instead */ }
  return view();
}
const playerAt = (page, title) => page.waitForFunction((x) => {
  const h = document.querySelector('.cp-module-title');
  return h && h.textContent.trim() === x && document.querySelector('.lesson-body, #cp-tab-content');
}, title, { timeout: 30000 });
const tab = async (page, id) => { await page.click(`.cp-tab[data-tab="${id}"]`); await page.waitForSelector(`.cp-tab.is-active[data-tab="${id}"]`); };
/** Is the middle of `sel` on screen and the thing a tap there would land on? */
const reachable = (page, sel) => page.evaluate((q) => {
  const el = document.querySelector(q);
  const r = el.getBoundingClientRect();
  const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const hit = !!at && (at === el || el.contains(at));
  return { hit, top: r.top, bottom: r.bottom, vh: window.innerHeight, over: at ? (at.id ? '#' + at.id : '.' + String(at.className).split(' ')[0]) : 'nothing (off screen)' };
}, sel);
/**
 * The finished last lesson on a phone: the review ask and the certificate
 * panel can each be scrolled into view and tapped, and the footer (Previous
 * and the certificate button) is on screen wherever the column is scrolled.
 */
async function finishScreenWorks(page, c, when) {
  const footCert = `.cp-footbar a.cp-btn-primary[href="/certificate.html?course=${c.slug}"]`;
  const footer = async (where) => {
    for (const sel of ['#cp-prev', footCert]) {
      const r = await reachable(page, sel);
      assert(r.hit, `${when}, ${where}: ${sel} sits at ${Math.round(r.top)}-${Math.round(r.bottom)}px of a ${r.vh}px screen, under ${r.over}`);
    }
  };
  await footer('before scrolling');
  for (const kind of ['review', 'certificate']) {
    const sel = `a.course-done-btn[href="/${kind}.html?course=${c.slug}"]`;
    await page.locator(sel).scrollIntoViewIfNeeded();
    const r = await reachable(page, sel);
    assert(r.hit, `${when}: the ${kind} button sits at ${Math.round(r.top)}-${Math.round(r.bottom)}px of a ${r.vh}px screen, under ${r.over}`);
    // Scrolled there by the column, not by the page sliding under the tab bar.
    eq(await page.evaluate(() => Math.round(window.scrollY)), 0, `${when}: px the page itself scrolled to show the ${kind} button`);
    await footer(`scrolled to the ${kind} button`);
  }
  assert((await noSidewaysScroll(page)) <= 1, `${when}: the finish screen scrolls sideways`);
}
const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ═══ 1. Seed ═══════════════════════════════════════════════════════════════
await t('the seed scripts write all four courses as coming-soon drafts with a lesson count of 0', async () => {
  for (const c of COURSES) {
    script(c.file);
    const d = await courseDoc(c.slug);
    eq(d.title, c.title); eq(d.status, 'coming-soon'); eq(d.price, c.price); eq(d.contentSource, 'firestore');
    eq(d.publishedModuleCount, 0, `${c.slug} lesson count`);
    const mods = await moduleDocs(c.slug);
    eq(mods.length, c.lessons.length, `${c.slug} lessons`);
    assert(mods.every((m) => m.published === false), `${c.slug} has a published lesson straight from the seed`);
    assert(mods.every((m) => !('baseline' in m)), 'the baseline list leaked into a lesson document');
  }
});

await t('before anything is published, the courses are on no listing and a buyer who lands on one sees "coming soon"', async () => {
  const { ctx, page } = await makeContext(OUTSIDER);
  await page.goto(`${ORIGIN}/courses`);
  await settled(page, 'welcome');
  const listed = await page.evaluate(async (slugs) => {
    const { loadCourses } = await import('/js/courses-data.js');
    const { isEmptyCourse, normalizeCourse } = await import('/js/catalog-core.js');
    const all = await loadCourses({ force: true });
    return slugs.map((s) => { const c = all.find((x) => x.slug === s); return { s, empty: isEmptyCourse(c), status: normalizeCourse(c).status }; });
  }, COURSES.map((c) => c.slug));
  for (const l of listed) { assert(l.empty, `${l.s} is not treated as empty`); eq(l.status, 'hidden', l.s); }
  const body = await page.textContent('#welcome-available');
  for (const c of COURSES) assert(!body.includes(c.title), `${c.title} is listed before it has a published lesson`);
  await page.goto(`${ORIGIN}/courses?course=${COURSES[0].slug}`);
  eq(await settled(page, 'coming-soon'), 'coming-soon');
  await ctx.close();
});

// ═══ 2. Owner preview ═════════════════════════════════════════════════════
const ownerCtx = await makeContext(OWNER);
for (const c of COURSES) {
  await t(`owner preview: ${c.title} opens with all ${c.lessons.length} lessons, each one whole`, async () => {
    const page = ownerCtx.page;
    await page.goto(`${ORIGIN}/courses?course=${c.slug}&preview=1`);
    eq(await settled(page, 'roadmap'), 'roadmap');
    const road = await page.textContent('#workspace-roadmap');
    for (const l of c.lessons) assert(road.includes(l.title), `roadmap is missing "${l.title}": ${road.replace(/\s+/g, ' ').slice(0, 600)}`);

    await page.goto(`${ORIGIN}/courses?course=${c.slug}&module=0`);
    eq(await settled(page, 'player'), 'player');
    assert(await page.isVisible('#owner-preview-banner'), 'no preview banner');
    eq(await page.locator('.cp-mod').count(), c.lessons.length, 'lessons in the module list');

    for (const l of c.lessons) {
      await page.click(`.cp-mod[data-mod="${l.id}"]`);
      await playerAt(page, l.title);
      const eyebrow = await page.textContent('.cp-eyebrow');
      assert(/draft/i.test(eyebrow), `lesson ${l.id} is not marked as a draft`);
      // The player numbers lessons by position and counts Start Here as the
      // first, so a lesson that carried its own number read "Module 2 · Module 1".
      eq(count(eyebrow, /MODULE \d/g), 1, `lesson ${l.id} label "${eyebrow.trim()}"`);
      // The lesson body, after the sanitizer: nothing the lesson relies on is stripped.
      const got = await page.evaluate(() => {
        const b = document.querySelector('.lesson-body');
        return {
          h2: [...b.querySelectorAll('h2')].map((h) => h.textContent.trim()),
          h3: b.querySelectorAll('h3').length, li: b.querySelectorAll('li').length,
          table: b.querySelectorAll('table').length, quote: b.querySelectorAll('blockquote').length,
          links: [...b.querySelectorAll('a')].map((a) => a.getAttribute('href')),
          chars: b.textContent.replace(/\s+/g, ' ').trim().length
        };
      });
      eq(got.h2.length, count(l.html, /<h2>/g), `lesson ${l.id} headings`);
      eq(got.h2[got.h2.length - 1], 'Your next one percent', `lesson ${l.id} last heading`);
      eq(got.h3, count(l.html, /<h3>/g), `lesson ${l.id} sub-headings`);
      eq(got.li, count(l.html, /<li>/g), `lesson ${l.id} list items`);
      eq(got.table, count(l.html, /<table>/g), `lesson ${l.id} tables`);
      eq(got.quote, count(l.html, /<blockquote>/g), `lesson ${l.id} pull quotes`);
      eq(JSON.stringify(got.links), JSON.stringify((l.html.match(/href="([^"]+)"/g) || []).map((h) => h.slice(6, -1))), `lesson ${l.id} links`);
      assert(Math.abs(got.chars - text(l.html).length) < 40, `lesson ${l.id} lost text: ${got.chars} on the page, ${text(l.html).length} written`);

      await tab(page, 'workbook');
      eq(await page.locator('#cp-tab-content textarea').count(), l.workbook.prompts.length, `lesson ${l.id} workbook prompts`);
      const wb = await page.textContent('#cp-tab-content');
      assert(wb.includes(l.workbook.reflection) && wb.includes(l.workbook.action), `lesson ${l.id} workbook is missing its reflection or action`);

      await tab(page, 'summary');
      const sum = await page.textContent('#cp-tab-content');
      for (const s of l.summary) assert(sum.includes(s), `lesson ${l.id} summary is missing "${s.slice(0, 40)}"`);

      await tab(page, 'tracker');
      const ticks = await page.locator('.lx-tick').count();
      eq(ticks, l.tracker ? l.tracker.items.length * l.tracker.days : 0, `lesson ${l.id} tracker boxes`);
    }
  });
}
await ownerCtx.ctx.close();

// ═══ 3. Publish and go live ═══════════════════════════════════════════════
await t('the publish script accepts every lesson, and a re-seed keeps them published and counts them', async () => {
  for (const c of COURSES) {
    const last = c.lessons.length - 1;
    const out = script('publish-modules.js', ['--slug', c.slug, '--modules', `0-${last}`]);
    assert(out.includes(`Published ${c.lessons.length} module(s)`), `publish said: ${out.split('\n').slice(-2).join(' ')}`);
    assert((await moduleDocs(c.slug)).every((m) => m.published === true), `${c.slug} still has a draft`);
    // The owner sets the course live and changes the price in Manage Courses.
    await admin((db) => updateDoc(doc(db, `courses/${c.slug}`), { status: 'live', price: c.price - 50 }));
    // The next merge re-runs the seed. It must undo none of that.
    script(c.file);
    const d = await courseDoc(c.slug);
    eq(d.status, 'live', `${c.slug} status after a re-seed`);
    eq(d.price, c.price - 50, `${c.slug} price after a re-seed`);
    eq(d.publishedModuleCount, c.lessons.length, `${c.slug} lesson count after a re-seed`);
    assert((await moduleDocs(c.slug)).every((m) => m.published === true), `the re-seed unpublished a ${c.slug} lesson`);
    await admin((db) => updateDoc(doc(db, `courses/${c.slug}`), { price: c.price }));
  }
});

// ═══ 4. A member, on a phone ══════════════════════════════════════════════
const phone = devices['iPhone 13'];
for (const c of COURSES) {
  const { ctx, page } = await makeContext(MEMBER, phone);
  const lastLesson = c.lessons[c.lessons.length - 1];

  await t(`member on a phone: ${c.title} reads cleanly and nothing runs off the screen`, async () => {
    await page.goto(`${ORIGIN}/courses?course=${c.slug}`);
    eq(await settled(page, 'roadmap'), 'roadmap');
    const road = await page.textContent('#workspace-roadmap');
    for (const l of c.lessons) assert(road.includes(l.title), `roadmap is missing "${l.title}"`);
    assert(!/draft/i.test(road), 'a member sees the word draft on the roadmap');
    assert((await noSidewaysScroll(page)) <= 1, 'the roadmap scrolls sideways');

    await page.goto(`${ORIGIN}/courses?course=${c.slug}&module=0`);
    eq(await settled(page, 'player'), 'player');
    await playerAt(page, c.lessons[0].title);
    assert(!/draft/i.test(await page.textContent('.cp-eyebrow')), 'a member sees a draft label');
    assert(!(await page.locator('#owner-preview-banner').count()), 'a member sees the preview banner');
    assert((await noSidewaysScroll(page)) <= 1, `Start Here scrolls sideways by ${await noSidewaysScroll(page)}px`);
    const off = await page.evaluate(() => [...document.querySelectorAll('.lesson-body table, .lesson-body blockquote, .lesson-body p, .lesson-body li')]
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length);
    eq(off, 0, 'lesson elements running past the right edge');
    if (SHOTS) {
      await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-lesson.png`) });
      await page.locator('.lesson-body table').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-table.png`) });
      await page.locator('.lesson-body blockquote').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-quote.png`) });
    }
  });

  await t(`member on a phone: ${c.title} has its Mark Complete button on screen, clear of the tab bar`, async () => {
    const b = await reachable(page, '#cp-complete');
    assert(b.hit, `the button sits at ${Math.round(b.top)}-${Math.round(b.bottom)}px of a ${b.vh}px screen, under ${b.over}`);
    const p = await reachable(page, '#cp-prev');
    assert(p.hit, `Previous sits under ${p.over}`);
    // The whole button, not only its middle: a long label used to run on
    // under the chat bubble in the corner.
    const bar = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const fab = document.querySelector('.opn-fab');
      return { btn: box(document.getElementById('cp-complete')), prev: box(document.getElementById('cp-prev')), fab: fab && box(fab), vw: window.innerWidth };
    });
    assert(bar.fab, 'the chat bubble is not on the page, so this check proves nothing');
    const clear = bar.btn.right <= bar.fab.left || bar.btn.bottom <= bar.fab.top || bar.btn.top >= bar.fab.bottom;
    assert(clear, `the Mark Complete button ends at ${Math.round(bar.btn.right)}px, under the chat bubble that starts at ${Math.round(bar.fab.left)}px`);
    assert(bar.prev.right <= bar.btn.left, 'Previous and Mark Complete overlap');
    // An ordinary lesson scrolls inside its own pane, and only there: the
    // column around it stays fixed, with the footer at the bottom.
    const scroll = await page.evaluate(() => {
      const col = document.querySelector('.cp-module'); const pane = document.getElementById('cp-tab-content');
      pane.scrollTop = 400; col.scrollTop = 400;
      const out = { finished: col.classList.contains('is-finished'), colOver: col.scrollHeight - col.clientHeight, col: col.scrollTop, pane: pane.scrollTop, page: document.scrollingElement.scrollHeight - window.innerHeight };
      pane.scrollTop = 0; col.scrollTop = 0;
      return out;
    });
    assert(!scroll.finished, 'an unfinished lesson is laid out as the finish screen');
    eq(scroll.colOver, 0, 'px the lesson column overflows by');
    eq(scroll.col, 0, 'px the lesson column scrolled');
    eq(scroll.pane, 400, 'px the lesson pane scrolled');
    assert(scroll.page <= 1, `the page itself scrolls by ${scroll.page}px`);
  });

  await t(`member on a phone: ${c.title} workbook answers reach the account`, async () => {
    await tab(page, 'workbook');
    assert((await noSidewaysScroll(page)) <= 1, 'the workbook scrolls sideways');
    await page.fill('#cp-tab-content textarea >> nth=0', '4');
    await page.waitForTimeout(2200); // 1.5s save delay + the write
    const saved = await admin(async (db) => (await getDoc(doc(db, `users/${memberUid}/workbook/${c.slug}`))).data());
    assert(saved && saved.answers && saved.answers.m0_0 === '4', `not saved: ${JSON.stringify(saved && saved.answers)}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-workbook.png`) });
  });

  await t(`member on a phone: ${c.title} completes lesson by lesson to the certificate`, async () => {
    for (let i = 0; i < c.lessons.length; i += 1) {
      const l = c.lessons[i];
      await playerAt(page, l.title);
      // Every lesson, not only the first: a wide table or a long word must
      // wrap inside the lesson, not make the page or the lesson slide sideways.
      const wide = await page.evaluate(() => { const p = document.getElementById('cp-tab-content'); return { page: document.documentElement.scrollWidth - window.innerWidth, pane: p.scrollWidth - p.clientWidth }; });
      assert(wide.page <= 1 && wide.pane <= 1, `lesson ${l.id} is ${Math.max(wide.page, wide.pane)}px too wide for a phone`);
      if (SHOTS && count(l.html, /<th>/g) >= 3) {
        await page.locator('.lesson-body table').first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-table-m${l.id}.png`) });
      }
      if (i === c.lessons.length - 1) {
        await tab(page, 'tracker');
        assert((await noSidewaysScroll(page)) <= 1, 'the tracker pushes the page sideways');
        const wrap = await page.evaluate(() => { const w = document.querySelector('.lx-table-wrap'); return { inner: w.scrollWidth, outer: w.clientWidth, right: w.getBoundingClientRect().right, vw: window.innerWidth }; });
        assert(wrap.right <= wrap.vw + 1 && wrap.inner > wrap.outer, 'the 28-day grid does not scroll inside its own box');
        await page.click('.lx-tick[data-item="0"][data-day="0"]');
        const total = l.tracker.items.length * l.tracker.days;
        assert((await page.textContent('#lx-tr-label')).startsWith(`1 of ${total} done`), 'the tick did not count');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-tracker.png`) });
        await page.waitForTimeout(2200);
      }
      await page.click('#cp-complete');
    }
    await page.waitForSelector(`a.cp-btn-primary[href="/certificate.html?course=${c.slug}"]`, { timeout: 15000 });
    assert((await page.textContent('.cp-module')).includes('Rate the course'), 'no review ask at the end');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-finish.png`) });
    // The finish screen is taller than a phone: the lesson, the "Course
    // complete" panel, the review ask and the footer. The column scrolls, and
    // finishing lands on the panel, so its button is on screen untouched.
    const certSel = `a.course-done-btn[href="/certificate.html?course=${c.slug}"]`;
    const reviewSel = `a.course-done-btn[href="/review.html?course=${c.slug}"]`;
    const cert = await reachable(page, certSel);
    assert(cert.hit, `the certificate button sits at ${Math.round(cert.top)}-${Math.round(cert.bottom)}px of a ${cert.vh}px screen, under ${cert.over}`);
    await finishScreenWorks(page, c, 'after finishing');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-finish-review.png`) });

    // Coming back to the finished lesson later (the 28-day tracker lives on
    // it): it opens at the top like any lesson, with a pane tall enough to
    // read, and the panels and footer are a scroll away.
    await page.goto(`${ORIGIN}/courses?course=${c.slug}&module=${lastLesson.id}`);
    eq(await settled(page, 'player'), 'player');
    await playerAt(page, lastLesson.title);
    await page.waitForSelector(reviewSel, { state: 'attached', timeout: 15000 });
    const back = await page.evaluate(() => {
      const col = document.querySelector('.cp-module'); const pane = document.getElementById('cp-tab-content');
      return { top: col.scrollTop, pane: pane.clientHeight, paneScrolls: pane.scrollHeight > pane.clientHeight, paneTop: pane.getBoundingClientRect().top, vh: window.innerHeight };
    });
    eq(back.top, 0, 'px the finished lesson is scrolled on opening');
    assert(back.pane >= 140 && back.paneScrolls, `the lesson pane is ${back.pane}px tall on the finished lesson`);
    assert(back.paneTop < back.vh * 0.6, `the lesson pane starts at ${Math.round(back.paneTop)}px of a ${back.vh}px screen`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${c.slug}-phone-finish-return.png`) });
    await finishScreenWorks(page, c, 'on coming back');
    // And the review ask is a real tap away.
    await page.tap(reviewSel);
    await page.waitForURL((u) => u.pathname.startsWith('/review') && u.searchParams.get('course') === c.slug, { timeout: 15000 });
    const done = await admin(async (db) => (await getDocs(collection(db, `users/${memberUid}/progress`))).docs
      .filter((d) => d.id.startsWith(`${c.slug}__m`) && d.data().completed).length);
    eq(done, c.lessons.length, 'completed lessons on the account');
  });
  await ctx.close();

  await t(`member on another device: ${c.title} shows the same answers, ticks and progress`, async () => {
    const laptop = await makeContext(MEMBER);
    await laptop.page.goto(`${ORIGIN}/courses?course=${c.slug}&module=${lastLesson.id}`);
    eq(await settled(laptop.page, 'player'), 'player');
    await playerAt(laptop.page, lastLesson.title);
    eq(await laptop.page.locator('.cp-mod.is-done').count(), c.lessons.length, 'lessons shown as done');
    for (const sel of [`a.course-done-btn[href="/certificate.html?course=${c.slug}"]`, `a.course-done-btn[href="/review.html?course=${c.slug}"]`, '#cp-prev']) {
      const r = await reachable(laptop.page, sel);
      assert(r.hit, `${sel} sits under ${r.over} on a laptop`);
    }
    if (SHOTS) await laptop.page.screenshot({ path: path.join(SHOTS, `${c.slug}-desktop-finish.png`) });
    await tab(laptop.page, 'tracker');
    eq(await laptop.page.getAttribute('.lx-tick[data-item="0"][data-day="0"]', 'aria-pressed'), 'true', 'the tick from the phone');
    await laptop.page.click('.cp-mod[data-mod="0"]');
    await playerAt(laptop.page, c.lessons[0].title);
    await tab(laptop.page, 'workbook');
    eq(await laptop.page.inputValue('#cp-tab-content textarea >> nth=0'), '4', 'the answer from the phone');
    if (SHOTS) {
      await tab(laptop.page, 'lesson');
      await laptop.page.screenshot({ path: path.join(SHOTS, `${c.slug}-desktop-lesson.png`) });
      await laptop.page.locator('.lesson-body table').first().scrollIntoViewIfNeeded();
      await laptop.page.screenshot({ path: path.join(SHOTS, `${c.slug}-desktop-table.png`) });
    }
    await laptop.ctx.close();
  });
}

// ═══ 5. Someone who has not bought it ═════════════════════════════════════
await t('a signed-in visitor who has not bought a course sees it for sale at its price and cannot read a lesson', async () => {
  const { ctx, page } = await makeContext(OUTSIDER);
  for (const c of COURSES) {
    await page.goto(`${ORIGIN}/courses?course=${c.slug}&module=1`);
    eq(await settled(page, 'welcome'), 'welcome', `${c.slug} opened for someone who has not bought it`);
    const list = await page.textContent('#welcome-available');
    assert(list.includes(c.title), `${c.title} is not offered`);
    assert(list.includes(`$${c.price}`), `${c.title} is not shown at $${c.price}`);
    const denied = await page.evaluate(async (slug) => {
      const { db } = await import('/js/firebase.js');
      const { getDocs: gd, collection: col } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js');
      try { await gd(col(db, 'courses', slug, 'modules')); return 'read'; } catch (e) { return e.code; }
    }, c.slug);
    eq(denied, 'permission-denied', `${c.slug} lessons`);
  }
  await ctx.close();
});

await t('no page threw an error anywhere in the run', async () => {
  eq(pageErrors.length, 0, pageErrors.slice(0, 3).join(' | '));
});

await browser.close();
server.close();
await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
for (const f of failed) console.log('FAILED:', f[1], '\n   ', f[2]);
process.exit(failed.length ? 1 : 0);
