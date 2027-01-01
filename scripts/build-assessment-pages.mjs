#!/usr/bin/env node
// Builds one real page per free assessment, so search engines and link
// previews see each one as its own page:
//   public/assessments/<slug>.html   served at /assessments/<slug>
//   public/assessments.html          the static list inside #library
//
// Before this, every /assessments/<slug> was the same file
// (public/assessment.html, by a hosting rewrite): one shared title, no
// canonical, and the only heading in the HTML was the not-found message. The
// quiz itself is unchanged. Each generated page is that same shell with its
// own title, description, canonical, share preview and structured data, the
// intro already in the HTML, and a short "what this measures" section that
// shows under the intro.
//
// Hosting serves a real file before a rewrite, so these pages win over the
// /assessments/** rewrite, which stays as the fallback for an unknown slug.
//
// No credentials needed. Run after adding or editing an assessment, and
// commit the output:
//   node scripts/build-assessment-pages.mjs
// `--check` exits non-zero if the committed pages are out of date
// (tests/assessment-pages.test.mjs runs it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPure } from '../tests/_load-pure.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const SITE = 'https://the1pnation.com';
const OG_IMAGE = `${SITE}/assets/founder-stage-banner.jpg`;

const { ASSESSMENTS } = await loadPure('assessments-data.js');
const { CATEGORIES } = await loadPure('assessment-core.js');

// The words people type into a search box for each one. The assessment keeps
// its own name on the page; this only leads the browser title and the
// structured data. A slug with no entry falls back to its own title.
export const SEARCH_LABELS = {
  'alignment-scorecard': 'Life Alignment Assessment',
  'success-on-paper': 'Successful but Unfulfilled Quiz',
  'burnout-check': 'Burnout Quiz',
  'discipline-score': 'Self-Discipline Test',
  'playing-small': 'Playing Small Quiz',
  'find-your-why': 'Find Your Why Quiz',
  'purpose-at-work': 'Purpose at Work Quiz',
  'leadership-style': 'Leadership Style Quiz',
  'leadership-readiness': 'Leadership Readiness Assessment',
  'limiting-beliefs': 'Limiting Beliefs Quiz',
  'delegation-audit': 'Delegation Skills Assessment',
  'faith-leader': 'Pastor and Ministry Leader Health Check',
  'alignment-assessment': 'Organizational Alignment Assessment',
  'team-alignment': 'Team Alignment Assessment',
  'sales-mindset': 'Sales Mindset Quiz',
  'financial-readiness': 'Financial Readiness Quiz',
  'financial-audit': 'Financial Preparedness Checklist',
  'money-mindset': 'Money Personality Quiz',
  'legacy-protection': 'Family Protection and Legacy Check'
};

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function labelFor(def) { return SEARCH_LABELS[def.slug] || def.title; }

export function titleFor(def) {
  const label = labelFor(def);
  // "Free Team Alignment Assessment | The One Percent", not the name twice.
  const same = norm(def.title).includes(norm(label)) || norm(label).includes(norm(def.title));
  return same ? `Free ${label} | The One Percent` : `Free ${label}: ${def.title} | The One Percent`;
}

export function descriptionFor(def) {
  return `${def.short} Free, ${def.questions.length} questions, about ${def.minutes} minutes. Get your result and three actions to start this week.`;
}

const urlFor = (def) => `${SITE}/assessments/${def.slug}`;
const ownScale = (def) => !!def.scale;

function structuredData(def) {
  const url = urlFor(def);
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', '@id': url, url, name: titleFor(def), description: descriptionFor(def),
        isPartOf: { '@id': `${SITE}/#site` }, publisher: { '@id': `${SITE}/#org` }
      },
      {
        '@type': 'Quiz', name: def.title, alternateName: labelFor(def), url,
        description: def.short, isAccessibleForFree: true, timeRequired: `PT${def.minutes}M`,
        provider: { '@id': `${SITE}/#org` }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Free Assessments', item: `${SITE}/assessments` },
          { '@type': 'ListItem', position: 3, name: def.title, item: url }
        ]
      }
    ]
  }).replace(/</g, '\\u003c');
}

// The intro as it reads before the page script runs. The script redraws it
// (adding the start button and any saved progress), so keep the words the
// same as renderIntro() in public/js/assessment-page.js.
function staticIntro(def) {
  const points = def.mode === 'profile'
    ? ['<b>Your result:</b> the type that fits you best, and what it means.', '<b>Your full profile</b> across every type.', '<b>Three actions</b> to start this week.']
    : ['<b>Your score</b> out of 100, and what it means.', `<b>Your breakdown</b> across ${def.dimensions.length} areas, with your weakest one named.`,
      def.audit ? '<b>Your list:</b> every question you could not confirm, in one place.' : '<b>Three actions</b> to start this week.'];
  return `
      <div class="eyebrow">Free assessment</div>
      <h1 class="display">${esc(def.title)}</h1>
      <p class="hook">${esc(def.hook)}</p>
      <p class="lead">${esc(def.intro || def.short)}</p>
      <div class="intro-meta">
        <span class="pill">${def.questions.length} ${ownScale(def) ? 'questions' : 'statements'}</span>
        <span class="pill">${def.minutes} minutes</span>
        <span class="pill">Free</span>
      </div>
      <ul class="intro-list">${points.map((p) => `<li><span>${p}</span></li>`).join('')}</ul>${def.disclaimer ? `
      <p class="disclaimer">${esc(def.disclaimer)}</p>` : ''}
    `;
}

function aboutSection(def) {
  const cat = CATEGORIES.find((c) => c.key === def.category);
  const related = ASSESSMENTS.filter((a) => a.category === def.category && a.slug !== def.slug).slice(0, 4);
  const noun = def.mode === 'profile' ? 'types' : 'areas';
  return `
    <!-- Shown under the intro only (see .a-about in assessment.css). -->
    <section class="a-about" id="s-about" aria-labelledby="about-h">
      <h2 class="display" id="about-h">What this ${def.mode === 'profile' ? 'quiz' : 'assessment'} measures</h2>
      <p class="muted">${esc(def.short)} It looks at ${def.dimensions.length} ${noun}:</p>
      <dl class="a-dims">${def.dimensions.map((d) => `
        <div><dt>${esc(d.label)}</dt><dd>${esc(d.desc)}</dd></div>`).join('')}
      </dl>
      <p class="muted">It takes about ${def.minutes} minutes and it is free. Answer honestly, enter your name and email at the end, and your result comes with three actions you can start this week.</p>${related.length ? `
      <h3>More free assessments${cat ? `: ${esc(cat.label)}` : ''}</h3>
      <ul class="a-related">${related.map((a) => `
        <li><a href="/assessments/${a.slug}">${esc(a.title)}</a> <span>${esc(a.short)}</span></li>`).join('')}
      </ul>` : ''}
      <p><a class="a-link" href="/assessments">See all ${ASSESSMENTS.length} free assessments</a></p>
    </section>
`;
}

function swap(html, from, to, what) {
  if (!html.includes(from)) throw new Error(`public/assessment.html changed: cannot find ${what}`);
  return html.replace(from, () => to);
}

export function pageFor(def, shell) {
  const title = titleFor(def);
  const desc = descriptionFor(def);
  const url = urlFor(def);
  let html = shell;
  html = swap(html, '<meta charset="UTF-8">',
    `<meta charset="UTF-8">\n  <!-- Generated by scripts/build-assessment-pages.mjs from public/assessment.html and public/js/assessments/${def.slug}.js. Do not edit by hand. -->`, 'the charset tag');
  // The bare shell is the fallback for an unknown slug and stays out of
  // search. A built page is the opposite.
  html = html.replace(/[ \t]*<meta name="robots" content="noindex[^"]*">\n/, '');
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*">/, () =>
    `<meta name="description" content="${esc(desc)}">\n  <link rel="canonical" href="${url}">\n  <script type="application/ld+json">${structuredData(def)}</script>`);
  html = html.replace(/<meta property="og:title" content="[^"]*">/, () =>
    `<meta property="og:type" content="website">\n  <meta property="og:site_name" content="The One Percent Nation">\n  <meta property="og:url" content="${url}">\n  <meta property="og:title" content="${esc(def.title)} | Free Assessment">`);
  html = html.replace(/<meta property="og:description" content="[^"]*">/, () =>
    `<meta property="og:description" content="${esc(def.hook)} ${esc(def.short)}">`);
  html = html.replace(/(<meta property="og:image" content="[^"]*">)/, (m) =>
    `${m}\n  <meta name="twitter:card" content="summary_large_image">`);
  html = swap(html, '<section class="screen intro" id="s-intro" aria-live="polite"></section>',
    `<section class="screen intro on" id="s-intro" aria-live="polite">${staticIntro(def)}</section>`, 'the intro section');
  html = swap(html, '  </main>', `${aboutSection(def)}  </main>`, 'the end of main');
  if (/name="robots" content="noindex/.test(html)) throw new Error(`${def.slug}: the page would be noindex`);
  for (const need of [`<title>${esc(title)}</title>`, `rel="canonical" href="${url}"`, 'og:url', 'twitter:card']) {
    if (!html.includes(need)) throw new Error(`${def.slug}: the page is missing ${need}`);
  }
  return html;
}

// The list the library page carries in its HTML. assessments-library.js
// replaces it with the interactive cards, so a visitor never sees this one;
// it is there so every assessment is linked from plain HTML.
export function libraryList() {
  const groups = CATEGORIES.filter((c) => ASSESSMENTS.some((a) => a.category === c.key));
  return `<!-- static-list:start (generated by scripts/build-assessment-pages.mjs) -->
${groups.map((c) => `      <section class="cat">
        <div class="cat-head"><h2 class="display">${esc(c.label)}</h2><p>${esc(c.blurb)}</p></div>
        <ul>${ASSESSMENTS.filter((a) => a.category === c.key).map((a) => `
          <li><a href="/assessments/${a.slug}">${esc(a.title)}</a>: ${esc(a.short)}</li>`).join('')}
        </ul>
      </section>`).join('\n')}
      <!-- static-list:end -->`;
}

export function libraryPage(current) {
  const block = libraryList();
  if (/<!-- static-list:start[\s\S]*?static-list:end -->/.test(current)) {
    return current.replace(/<!-- static-list:start[\s\S]*?static-list:end -->/, () => block);
  }
  return swap(current, '<div id="library"></div>', `<div id="library">\n      ${block}\n    </div>`, 'the #library container in assessments.html');
}

export function build() {
  const shell = fs.readFileSync(path.join(PUBLIC, 'assessment.html'), 'utf8');
  const out = new Map();
  for (const def of ASSESSMENTS) out.set(`assessments/${def.slug}.html`, pageFor(def, shell));
  out.set('assessments.html', libraryPage(fs.readFileSync(path.join(PUBLIC, 'assessments.html'), 'utf8')));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const out = build();
  const stale = [];
  for (const [rel, html] of out) {
    const file = path.join(PUBLIC, rel);
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (have === html) continue;
    stale.push(rel);
    if (!check) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, html); }
  }
  // A page left behind by a removed assessment would keep being served.
  const dir = path.join(PUBLIC, 'assessments');
  const extra = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.html') && !out.has(`assessments/${f}`)) : [];
  for (const f of extra) { stale.push(`assessments/${f} (no longer in the library)`); if (!check) fs.unlinkSync(path.join(dir, f)); }
  if (check && stale.length) {
    console.error('Assessment pages are out of date. Run: node scripts/build-assessment-pages.mjs\n  ' + stale.join('\n  '));
    process.exit(1);
  }
  console.log(check ? `${out.size} pages up to date.` : `${stale.length} of ${out.size} pages written.`);
}
