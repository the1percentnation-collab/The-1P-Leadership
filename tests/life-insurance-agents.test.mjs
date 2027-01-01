// /life-insurance-agents: the page for agents who want to join the Aligned
// Wealth team. It follows the same copy rules as /join and the Join the Team
// section of /financial-services: no pay figures or income claims, no product
// offers, the three restricted titles never appear, and the disclosure is the
// one the financial team already carries.
//
// Run: node tests/life-insurance-agents.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { loadPure } from './_load-pure.mjs';

const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = rd('public/life-insurance-agents.html');
const js = rd('public/js/life-insurance-agents.js');
const main = html.split('<main')[1].split('</main>')[0];
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<\/?(a|strong|span|em|small)\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&middot;/g, '·').replace(/&rarr;/g, '→').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const text = strip(main);
const { TEAMS } = await loadPure('careers-data.js');
const fin = TEAMS.find((t) => t.key === 'financial');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

console.log('life insurance agents — the page and its wording');

ok('one h1, its own canonical, and a sitemap entry', () => {
  assert.strictEqual((html.match(/<h1/g) || []).length, 1);
  assert(html.includes('<link rel="canonical" href="https://the1pnation.com/life-insurance-agents">'));
  assert(rd('public/sitemap.xml').includes('<loc>https://the1pnation.com/life-insurance-agents</loc>'));
  assert(!/name="robots" content="noindex/.test(html));
});

ok('no pay figures, income claims or promises', () => {
  [/\$\s?\d/, /commission/i, /six.figure/i, /unlimited/i, /per (month|year|week)/i, /passive income/i, /residual/i, /get rich/i]
    .forEach((re) => assert(!re.test(text), `page uses ${re}`));
  // "guarantee" and "income" appear only to say there is none.
  const blocks = [...main.matchAll(/<(li|p|div class="answer")[^>]*>([\s\S]*?)<\/(?:li|p|div)>/g)].map((m) => strip(m[2]));
  blocks.filter((b) => /\bguarantee|\bincome\b/i.test(b)).forEach((b) => assert(/\bno\b/i.test(b), `guarantee or income without a "no": ${b}`));
});

ok('no product is offered or described', () => {
  [/\bIUL\b/, /indexed universal/i, /whole life/i, /term life/i, /annuit/i, /final expense/i, /tax.?free|tax.?advantaged/i, /returns?\b/i]
    .forEach((re) => assert(!re.test(text), `page uses ${re}`));
});

ok('the three restricted titles never appear', () => {
  [/financial\s+advis[eo]r/i, /wealth\s+manager/i, /financial\s+planner/i].forEach((re) => assert(!re.test(text), `page uses ${re}`));
});

ok('the affiliated firm is described, never named, and no carrier is named', () => {
  assert(/national financial services firm/.test(text));
  assert(/covered on the call and in writing, not on this page/.test(text));
});

ok('the disclosure is the financial team\'s own, word for word', () => {
  assert(text.includes(fin.disclaimer), 'disclosure differs from careers-data.js');
});

ok('no agent results, quotes or testimonials', () => {
  assert(!/<blockquote|testimonial/i.test(main));
  assert(/No income is promised or implied anywhere on this page/.test(text));
});

ok('the brokerage is never mentioned', () => {
  assert(!/homestead|real estate|realt/i.test(html));
});

ok('no em dashes in the copy', () => {
  assert(!/\u2014/.test(main));
});

ok('the visible FAQ and the FAQPage block ask the same questions', () => {
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity;
  const shown = [...main.matchAll(/<summary>([^<]+)<\/summary>\s*<div class="answer">([\s\S]*?)<\/div>/g)]
    .map((m) => ({ q: m[1].trim(), a: strip(m[2]) }));
  assert.deepStrictEqual(faq.map((q) => q.name), shown.map((s) => s.q));
  faq.forEach((q, i) => assert.strictEqual(q.acceptedAnswer.text, shown[i].a, `answer differs: ${q.name}`));
});

ok('every in-page link lands on a section that exists', () => {
  [...html.matchAll(/href="#([a-z-]+)"/g)].forEach((m) => assert(html.includes(` id="${m[1]}"`), `#${m[1]} has no target`));
});

ok('the not-licensed path goes to the posted role, and the ask is the calendar', () => {
  assert(/href="\/join\?role=life-insurance#team-financial"/.test(main));
  assert(/id="scheduler-frame"/.test(main) && /id="scheduler-fallback"/.test(main));
  assert(/SCHEDULER_KEYS = \['recruitingSchedulerUrl', 'schedulerUrl'\]/.test(js));
  assert(/from '\.\/booking-embed\.js'/.test(js));
});

// Draft notes mark what only the owner can supply. They are allowed on a
// preview and must be gone before the page is published.
const todos = (main.match(/class="la-todo"/g) || []).length;
if (todos) console.log(`\n  ! ${todos} draft note(s) still on the page: remove them before publishing`);

console.log(`\n${passed} passed`);
