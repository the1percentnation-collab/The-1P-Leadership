// Loads an essay series from its markdown folder into the shape both the page
// builder (build-reads.js) and the seed (seed-focus-tax.js) use. No Firebase
// here, so the public pages can be built without Admin credentials.
//
// There are two series. Each is a folder of markdown plus a meta.js, and an
// entry in SERIES_LIST below that says where its archive lives and how it
// reads. Every essay, from either series, is served at /reads/<slug>, so a
// slug has to be unique across both.

const fs = require('fs');
const path = require('path');
const { parseFrontmatter, toBlocks, previewBlocks, wordCount, escapeHtml } = require('./markdown');

const BRIEF_SLUG = 'one-percent-brief';
const MONEY_COURSE_SLUG = 'aligned-money';

function briefPointer(m) {
  if (!m.brief) return '';
  return `<p class="ft-next">Going deeper on this one: ` +
    `<a href="/courses.html?course=${BRIEF_SLUG}">The One Percent Brief</a>, brief ${escapeHtml(String(m.brief))}.</p>`;
}

function lessonPointer(m) {
  if (!m.lesson) return '';
  return `<p class="ft-next">Going deeper on this one: ` +
    `<a href="/courses.html?course=${MONEY_COURSE_SLUG}">Aligned Money</a>, the free course, lesson ${escapeHtml(String(m.lesson))}.</p>`;
}

const SERIES = {
  slug: 'the-focus-tax',
  title: 'The Focus Tax',
  tagline: 'Deep reads on what an unstructured day really costs.',
  description: 'Every open loop, every decision you make twice, every meeting you try to hold in your head charges you a little. ' +
    'These essays are about that tax: what it costs, why trying harder never pays it, and the structure that does.',
  author: 'Anthony Brown Sr.',
  contentDir: path.join(__dirname, '..', 'focus-tax-content'),
  filePattern: /^focus-tax-\d+\.md$/,
  // Where the archive is served and the file that holds it, under public/.
  archivePath: '/reads',
  archiveFile: 'reads.html',
  kicker: 'A series from The One Percent',
  noun: 'essays',
  // The series is long form; tests/reads.test.cjs holds every essay to this.
  minWords: 1200,
  maxWords: null,
  previewShare: 0.25,
  pointer: briefPointer,
  endLink: { href: '/assessments', label: 'Take a free assessment' },
  disclaimer: ''
};

// Money Notes: short reads on how money works, for Aligned Wealth. General
// education only. Every note ends with the disclaimer below, and the public
// page carries it under the sign-up form, so no reader sees a note without it.
const MONEY_NOTES = {
  slug: 'money-notes',
  title: 'Money Notes',
  tagline: 'Short reads on how money actually works.',
  description: 'Most of us were taught how to earn money and almost nothing about what it does next. ' +
    'Each note takes one idea, how money grows, how it is taxed, or how it is protected, and makes it plain in about three minutes.',
  author: 'Anthony Brown Sr.',
  contentDir: path.join(__dirname, '..', 'money-notes-content'),
  filePattern: /^money-note-\d+\.md$/,
  archivePath: '/reads/money-notes',
  archiveFile: path.join('reads', 'money-notes.html'),
  kicker: 'A series from The One Percent and Aligned Wealth',
  noun: 'notes',
  minWords: 400,
  maxWords: 900,
  // A short note shows a shorter opening, so the preview stays a taste.
  previewWords: 90,
  previewShare: 0.4,
  pointer: lessonPointer,
  endLink: { href: '/assessments/financial-readiness', label: 'Get your Financial Readiness Score' },
  disclaimer: 'Money Notes is general education. It is not tax, legal, investment or insurance advice, and it does not ' +
    'recommend any product. Examples use round, hypothetical numbers and are not a prediction or a guarantee. ' +
    'Talk with a licensed professional about your own situation.'
};

const SERIES_LIST = [SERIES, MONEY_NOTES];

function loadSeries(series = SERIES) {
  const meta = require(path.join(series.contentDir, 'meta.js'));
  const files = fs.readdirSync(series.contentDir).filter((f) => series.filePattern.test(f)).sort();

  const essays = files.map((file) => {
    const { data, body } = parseFrontmatter(fs.readFileSync(path.join(series.contentDir, file), 'utf8'));
    if (!data.slug || !/^[a-z0-9-]+$/.test(data.slug)) throw new Error(`${file}: bad slug "${data.slug}"`);
    const issue = Number(data.issue);
    if (!Number.isInteger(issue) || issue < 1) throw new Error(`${file}: bad issue "${data.issue}"`);
    const m = meta[data.slug] || {};

    // The pointer to the longer form sits after the last line of the essay
    // and before the source note, where a reader who wants more is looking
    // for it. A series disclaimer closes the essay, after everything else.
    const blocks = toBlocks(body);
    const parts = blocks.map((b) => b.html);
    const pointer = series.pointer(m);
    if (pointer) {
      const at = blocks.findIndex((b) => b.kind === 'source');
      parts.splice(at === -1 ? parts.length : at, 0, pointer);
    }
    if (series.disclaimer) parts.push(`<p class="ft-source">${escapeHtml(series.disclaimer)}</p>`);

    const words = wordCount(body);
    return {
      issue,
      issueLabel: String(issue).padStart(3, '0'),
      slug: data.slug,
      title: data.title,
      hook: data.hook || '',
      pillar: data.pillar || '',
      date: data.date || '',
      tags: data.tags || [],
      words,
      readTime: data.read_time || `${Math.max(1, Math.round(words / 230))} min`,
      brief: m.brief || null,
      lesson: m.lesson || null,
      html: parts.join('\n'),
      previewHtml: previewBlocks(body, { minWords: series.previewWords || 260 }).map((b) => b.html).join('\n')
    };
  });

  const seen = new Set();
  for (const e of essays) {
    if (seen.has(e.slug)) throw new Error(`duplicate slug "${e.slug}"`);
    seen.add(e.slug);
  }
  return { series, essays };
}

// Every series, loaded. Slugs share one URL space (/reads/<slug>), and a slug
// may not shadow a series archive page either.
function loadAll() {
  const all = SERIES_LIST.map((s) => loadSeries(s));
  const taken = new Set(SERIES_LIST.map((s) => path.basename(s.archiveFile, '.html')));
  for (const { series, essays } of all) {
    for (const e of essays) {
      if (taken.has(e.slug)) throw new Error(`${series.slug}: slug "${e.slug}" is already used under /reads`);
      taken.add(e.slug);
    }
  }
  return all;
}

module.exports = { SERIES, MONEY_NOTES, SERIES_LIST, BRIEF_SLUG, MONEY_COURSE_SLUG, loadSeries, loadAll };
