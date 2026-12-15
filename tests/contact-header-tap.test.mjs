// The contact record's header row on a phone: Back to CRM, Prev and Next.
//
// "Back to CRM" shipped as a line of 11px text. It navigated when hit exactly,
// but its tappable area was a strip 13px tall with dead space all round, and in
// the home-screen app (no browser back button) it is the only way out of a
// record. This pins the fix: on phone widths each control is a 44px target,
// the row never spills off the screen, and every point inside the Back button
// lands on the link.
//
// Layout only, so the page's own script is blocked and no emulator is needed;
// the header is revealed the way contact-page.js reveals it. Needs Chromium
// via Playwright. From the repo root:
//   node tests/contact-header-tap.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');

const PUB = path.join(path.resolve(new URL('..', import.meta.url).pathname), 'public');
const PORT = 8767;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TARGET = 44; // Apple's minimum for a reliable thumb tap.
const GAP = 8; // The header row's own gap between its items, on phones.
const FONT_SLACK = 6; // Room the row must leave for the real font; see below.

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('✅', name); }
  catch (e) { results.push(['FAIL', name, String(e && e.message || e)]); console.log('❌', name, '—', e && e.message); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

// ── Static server for public/, as Firebase Hosting serves it ──────────────
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let f = path.join(PUB, decodeURIComponent(new URL(req.url, ORIGIN).pathname));
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html'; // cleanUrls
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch();

/** The contact page at a phone width, header shown as the page script shows it. */
async function openHeader(width, position) {
  const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: true, isMobile: true });
  // Only this site's HTML and CSS: no page script, no fonts, no analytics.
  await context.route((url) => !url.href.startsWith(ORIGIN) || url.pathname.startsWith('/js/'), (r) => r.abort());
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/contact.html?id=x`);
  await page.evaluate((pos) => {
    document.body.classList.add('has-mnav'); // mountMobileNav
    document.getElementById('panel').style.display = 'block';
    document.getElementById('ct-nav-pos').textContent = pos;
    document.getElementById('ct-nav').hidden = false; // mountContactNav
  }, position);
  return { context, page };
}

const measure = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const back = document.querySelector('.crm-contact-header .crm-back-link');
  const b = box(back);
  // Sample the Back button on a grid, inset past its rounded corners.
  let misses = 0;
  for (let x = b.left + 6; x <= b.right - 6; x += 4) {
    for (let y = b.top + 6; y <= b.bottom - 6; y += 4) {
      const el = document.elementFromPoint(x, y);
      if (!(el === back || back.contains(el))) misses += 1;
    }
  }
  return {
    back: b, misses,
    href: back.getAttribute('href'),
    name: back.getAttribute('aria-label'),
    prev: box(document.getElementById('ct-prev')),
    next: box(document.getElementById('ct-next')),
    header: box(document.querySelector('.crm-contact-header')),
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth
  };
});

// Phones from the narrowest still in use to the widest, with a short and a
// long position label: the label is the part of the row that grows.
const WIDTHS = [320, 360, 375, 390, 393, 402, 430];
const POSITIONS = ['2 of 202', '202 of 202'];

for (const width of WIDTHS) {
  for (const position of POSITIONS) {
    await t(`${width}px, "${position}": Back, Prev and Next are ${TARGET}px targets on one row that fits`, async () => {
      const { context, page } = await openHeader(width, position);
      try {
        const m = await measure(page);
        for (const [label, b] of [['Back', m.back], ['Prev', m.prev], ['Next', m.next]]) {
          assert(b.height >= TARGET, `${label} is ${b.height}px tall`);
          assert(b.width >= TARGET, `${label} is ${b.width}px wide`);
        }
        assert(m.href === '/crm', `Back goes to ${m.href}, expected /crm`);
        // The narrowest phones show "← CRM"; the name read aloud stays whole.
        assert(m.name === 'Back to CRM', `Back is announced as "${m.name}"`);
        assert(m.misses === 0, `${m.misses} point(s) inside the Back button land on something else`);
        // Web fonts are blocked here, and the fallback monospace sets this row
        // about 4px narrower than Space Mono does. Ask for more room than
        // that, so a row that fits here also fits on a real phone.
        const spare = m.prev.left - m.back.right - GAP;
        assert(spare >= FONT_SLACK, `only ${spare.toFixed(1)}px to spare between Back and Prev`);
        assert(m.next.right <= m.viewport, `Next runs off the screen (${m.next.right} > ${m.viewport})`);
        assert(m.scrollWidth <= m.viewport, `the page scrolls sideways (${m.scrollWidth} > ${m.viewport})`);
        assert(m.header.height < TARGET * 2, `the row wrapped onto two lines (${m.header.height}px tall)`);
      } finally { await context.close(); }
    });
  }
}

await t('a list too long for one row wraps instead of running off the screen', async () => {
  const { context, page } = await openHeader(320, '12,345 of 12,345');
  try {
    const m = await measure(page);
    assert(m.scrollWidth <= m.viewport, `the page scrolls sideways (${m.scrollWidth} > ${m.viewport})`);
    assert(m.back.height >= TARGET && m.misses === 0, 'Back is no longer a full target once the row wraps');
  } finally { await context.close(); }
});

await t('a save message sits under the buttons and does not move them', async () => {
  const { context, page } = await openHeader(393, '2 of 202');
  try {
    const before = await measure(page);
    await page.evaluate(() => {
      const el = document.getElementById('ct-save-status');
      el.textContent = 'Finish the call and log the outcome first.';
      el.className = 'crm-save-status err';
    });
    const after = await measure(page);
    const status = await page.evaluate(() => document.getElementById('ct-save-status').getBoundingClientRect().top);
    assert(after.back.top === before.back.top && after.next.left === before.next.left, 'the buttons moved');
    assert(status >= after.back.bottom, 'the message is not below the buttons');
    assert(after.scrollWidth <= after.viewport, 'the page scrolls sideways');
  } finally { await context.close(); }
});

await t('tapping Back to CRM opens the CRM', async () => {
  const { context, page } = await openHeader(393, '2 of 202');
  try {
    await page.tap('.crm-contact-header .crm-back-link');
    await page.waitForURL(`${ORIGIN}/crm`, { timeout: 10000 });
  } finally { await context.close(); }
});

await browser.close();
server.close();

const failed = results.filter((r) => r[0] === 'FAIL');
for (const r of failed) console.log('   ', r[1], '=>', r[2]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
