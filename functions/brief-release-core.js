// The One Percent Brief's weekly release: the pure half.
//
// Every week, at the first automation tick after the release time, the next
// draft brief is published and announced: a dashboard announcement (which
// rings the bell and sends a push), a post in the community's #announcements
// channel, and two branded emails, one to Brief members ("your new brief is
// open") and one to every other portal member (a preview with a join link).
//
// This file decides WHEN a release is due, WHICH brief goes next, and WHAT
// every message says. It touches no database, so tests can run all of it.
// The Firestore half is releaseDueBrief in functions/index.js.
//
// The schedule lives on courses/one-percent-brief as `release`:
//   enabled    false stops releases (nothing else changes)
//   weekday    0 Sunday … 6 Saturday
//   hour       local hour, 0-23
//   timeZone   IANA zone the weekday and hour are read in
// Anything missing falls back to DEFAULT_RELEASE. The tick also writes its own
// bookkeeping there (lastSlot, lastBriefId, lastReleasedAt, pending).

const BRIEF_SLUG = 'one-percent-brief';
const BRIEF_TITLE = 'The One Percent Brief';
const SITE = 'https://the1pnation.com';

const DEFAULT_RELEASE = Object.freeze({
  enabled: true,
  weekday: 1, // Monday
  hour: 9,
  timeZone: 'America/New_York'
});

// The four things a release does after publishing. Each one is retried on
// later ticks until it succeeds, for up to PENDING_RETRY_MS.
const RELEASE_STEPS = Object.freeze(['announcement', 'post', 'emailMembers', 'emailCommunity']);
const PENDING_RETRY_MS = 48 * 3600 * 1000;

// A manual publish in /manage-courses.html counts as this week's release when
// it is this recent, so the tick does not publish a second brief on top.
const MANUAL_RELEASE_GRACE_MS = 5 * 24 * 3600 * 1000;

function releaseConfig(course) {
  const r = (course && course.release) || {};
  const cfg = { ...DEFAULT_RELEASE };
  if (typeof r.enabled === 'boolean') cfg.enabled = r.enabled;
  if (Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6) cfg.weekday = r.weekday;
  if (Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23) cfg.hour = r.hour;
  if (typeof r.timeZone === 'string' && r.timeZone.trim()) cfg.timeZone = r.timeZone.trim();
  return cfg;
}

/** { date: 'YYYY-MM-DD', weekday: 0-6, minutes } on the wall clock of timeZone. */
function localClock(now, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(now);
  } catch (e) { return null; }
  const g = (t) => (parts.find((p) => p.type === t) || {}).value;
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: `${g('year')}-${g('month')}-${g('day')}`,
    weekday: WD[g('weekday')],
    minutes: (Number(g('hour')) % 24) * 60 + Number(g('minute'))
  };
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/**
 * The local date of the most recent release time at or before `now`. Two
 * ticks in the same week get the same slot; the first tick after the next
 * release time gets a new one. That date is the once-a-week key.
 */
function releaseSlot(now, cfg) {
  const clock = localClock(now, cfg.timeZone);
  if (!clock) return null;
  let back = (clock.weekday - cfg.weekday + 7) % 7;
  if (back === 0 && clock.minutes < cfg.hour * 60) back = 7;
  return addDays(clock.date, -back);
}

function toMillis(v) {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const n = Date.parse(v);
  return Number.isNaN(n) ? null : n;
}

/** Briefs in release order: sortOrder, then numeric id. */
function sortBriefs(modules) {
  const key = (m) => (Number.isFinite(Number(m.sortOrder)) ? Number(m.sortOrder) : Number(m.id));
  return [...(modules || [])].sort((a, b) => key(a) - key(b));
}

/** The next brief to release: the first draft in order, or null. */
function nextDraft(modules) {
  return sortBriefs(modules).find((m) => m && m.published === false) || null;
}

/**
 * Is a release due right now?
 *   { due: true, slot, brief, remainingAfter }
 *   { due: false, reason, slot? }
 * `modules` are the course's module docs ({ id, published, publishedAt, ... }).
 */
function releaseDecision(course, modules, now) {
  if (!course) return { due: false, reason: 'course not found' };
  const cfg = releaseConfig(course);
  if (!cfg.enabled) return { due: false, reason: 'releases turned off' };
  if (course.status !== 'live') return { due: false, reason: `course is ${course.status || 'not live'}` };
  const slot = releaseSlot(now, cfg);
  if (!slot) return { due: false, reason: `bad timeZone ${cfg.timeZone}` };
  const state = course.release || {};
  if (state.lastSlot === slot) return { due: false, reason: 'already released this week', slot };

  const drafts = (modules || []).filter((m) => m && m.published === false).length;

  // A brief published by hand in /manage-courses.html in the last few days,
  // and not yet announced, is this week's release: announce it rather than
  // publishing another one on top of it.
  const nowMs = now.getTime();
  const manual = sortBriefs(modules).find((m) => {
    const at = toMillis(m.publishedAt);
    return m && m.published === true && !m.announcedAt && at && at <= nowMs
      && nowMs - at < MANUAL_RELEASE_GRACE_MS;
  });
  if (manual) return { due: true, slot, brief: manual, alreadyPublished: true, remainingAfter: drafts };

  const brief = nextDraft(modules);
  if (!brief) return { due: false, reason: 'no draft briefs left', slot, empty: true };
  return { due: true, slot, brief, alreadyPublished: false, remainingAfter: drafts - 1 };
}

/** Steps of the last release still owed, if it is recent enough to retry. */
function pendingSteps(course, now) {
  const r = (course && course.release) || {};
  const pending = Array.isArray(r.pending) ? r.pending.filter((s) => RELEASE_STEPS.includes(s)) : [];
  if (!pending.length || r.lastBriefId == null) return [];
  const at = toMillis(r.lastReleasedAt);
  if (!at || now.getTime() - at > PENDING_RETRY_MS) return [];
  return pending;
}

// ── Copy ──────────────────────────────────────────────────────────────

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, '\'').replace(/&ldquo;|&rdquo;/g, '"');
}

/** The brief's first `n` paragraphs as plain text. */
function openingParagraphs(html, n = 2) {
  const out = [];
  const re = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) && out.length < n) {
    const text = decodeEntities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
  }
  return out;
}

// The branded email turns "[Label](url)", "**bold**", "# Heading" and "- item"
// into markup, so a brief's own text must not be read as any of those.
function plainLine(s) {
  return String(s || '')
    .replace(/\*\*/g, '*')
    .replace(/\[([^\]]*)\]\(/g, '$1 (')
    .replace(/^(#|-)\s/, '$1 ');
}

function briefUrls(brief, utmCampaign) {
  const utm = `utm_source=email&utm_medium=campaign&utm_campaign=${encodeURIComponent(utmCampaign)}`;
  const id = encodeURIComponent(String(brief.id));
  return {
    // Signed-in members open the brief itself; anyone else who follows it is
    // sent to the sales page (courses-page.js).
    member: `${SITE}/courses.html?course=${BRIEF_SLUG}&module=${id}`,
    memberTracked: `${SITE}/courses.html?course=${BRIEF_SLUG}&module=${id}&${utm}`,
    join: `${SITE}/course.html?course=${BRIEF_SLUG}&${utm}`,
    sitePath: `/courses.html?course=${BRIEF_SLUG}&module=${id}`
  };
}

/**
 * Everything one release says, keyed by step. Pure.
 *   brief: { id, title, subtitle, html, announce?: { subject?, memberSubject?, teaser? } }
 */
function releaseMessages(brief) {
  const title = String(brief.title || `Brief ${brief.id}`).trim();
  const subtitle = String(brief.subtitle || '').trim();
  const announce = brief.announce || {};
  const opening = openingParagraphs(brief.html, 2);
  const teaser = announce.teaser ? [String(announce.teaser).trim()] : opening;
  const campaignKey = `brief-${brief.id}`;
  const urls = briefUrls(brief, campaignKey);

  const memberBody = [
    `# ${plainLine(title)}`,
    subtitle ? `**${plainLine(subtitle)}**` : '',
    'This week\'s brief is open in the portal.',
    teaser[0] ? plainLine(teaser[0]) : '',
    `[Read the brief](${urls.memberTracked})`,
    'Read it this week, pick one idea, and put it to work before Friday. That is the whole practice: one percent better, on purpose.',
    'Anthony'
  ].filter(Boolean).join('\n\n');

  const communityBody = [
    `# ${plainLine(title)}`,
    subtitle ? `**${plainLine(subtitle)}**` : '',
    ...teaser.map(plainLine),
    'That is how this week\'s brief opens. The full read teaches one framework in depth and ends with a toolkit you can use the same week: scripts, worksheets and checklists.',
    `${BRIEF_TITLE} is a new focused read every week on one real challenge. It is $12 a month or $99 a year, every past brief stays open while you are a member, and you can end it yourself anytime.`,
    `[Read the full brief](${urls.join})`,
    'Anthony'
  ].filter(Boolean).join('\n\n');

  const postText = [
    `New in ${BRIEF_TITLE}: ${title}`,
    subtitle,
    teaser[0] || '',
    `Members, it is open now: ${urls.member}`,
    `Not a member yet? Read what it covers and join here: ${SITE}/course.html?course=${BRIEF_SLUG}`,
    'Once you have read it, come back and share the one idea you are putting to work this week.'
  ].filter(Boolean).join('\n\n');

  return {
    announcement: {
      title: `New brief: ${title}`,
      body: subtitle || `This week's ${BRIEF_TITLE} is out.`,
      ctaLabel: 'Read the brief',
      ctaHref: urls.sitePath,
      kind: 'course'
    },
    post: { text: postText },
    emailMembers: {
      name: `The Brief: ${title} (members)`,
      subject: announce.memberSubject || `Your new brief is open: ${title}`,
      preheader: subtitle,
      bodyText: memberBody
    },
    emailCommunity: {
      name: `The Brief: ${title} (community)`,
      subject: announce.subject || `This week's One Percent Brief: ${title}`,
      preheader: subtitle,
      bodyText: communityBody
    },
    campaignKey
  };
}

/** The owner's heads-up when the queue is running low or has run out. */
function queueNotice(remaining, lastTitle) {
  if (remaining > 1) return null;
  const manage = `${SITE}/manage-courses.html`;
  if (remaining === 1) {
    return {
      subject: 'One brief left in the queue',
      text: `${lastTitle ? `"${lastTitle}" just went out. ` : ''}Only one draft brief is left, so next week's release is the last one scheduled. ` +
        `Add the next brief (a new file in scripts/brief-content, or a new draft lesson in ${manage}) so the weekly release keeps going.`
    };
  }
  return {
    subject: 'The Brief has no drafts left',
    text: `${lastTitle ? `"${lastTitle}" just went out, and it was the last draft. ` : 'There are no draft briefs left. '}` +
      `Nothing will be released next week until a new draft brief is added (a new file in scripts/brief-content, or a new draft lesson in ${manage}). ` +
      'Members keep every brief already released.'
  };
}

module.exports = {
  BRIEF_SLUG,
  BRIEF_TITLE,
  DEFAULT_RELEASE,
  RELEASE_STEPS,
  PENDING_RETRY_MS,
  MANUAL_RELEASE_GRACE_MS,
  releaseConfig,
  localClock,
  releaseSlot,
  sortBriefs,
  nextDraft,
  releaseDecision,
  pendingSteps,
  openingParagraphs,
  briefUrls,
  releaseMessages,
  queueNotice
};
