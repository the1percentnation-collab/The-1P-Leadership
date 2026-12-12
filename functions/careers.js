// Join the Team inquiries: which CRM tag each role's inquiry gets.
//
// Every inquiry is tagged "Recruiting" so the whole pipeline is one filter,
// plus one tag for the role so each hiring track is its own. Keys match
// public/js/careers-data.js; tests/careers.test.mjs fails if they drift.
// The page sends the key, never a tag, so the form cannot write arbitrary
// tags onto a contact.

const RECRUITING_TAG = 'Recruiting';

const CAREER_ROLE_TAGS = {
  'coach': 'Recruit: 1P Coach',
  'life-insurance': 'Recruit: Life Insurance',
  'securities': 'Recruit: Securities',
  'not-sure': 'Recruit: Not Sure'
};

// Roles on the Aligned Wealth financial team. An inquiry about one of these
// also gets ALIGNED_WEALTH_RECRUIT_TAG, and the owner's alert says RECRUIT,
// so a recruit is never mistaken for an Aligned Wealth client (whose leads
// come from the Financial Services page and are tagged as clients).
const ALIGNED_WEALTH_RECRUIT_TAG = 'Aligned Wealth: Recruit';
const ALIGNED_WEALTH_ROLES = {
  'life-insurance': 'Financial Representative',
  'securities': 'Investment and Securities Representative'
};

/** True when `roleKey` is a role on the Aligned Wealth financial team. */
function isAlignedWealthRole(roleKey) {
  return Object.prototype.hasOwnProperty.call(ALIGNED_WEALTH_ROLES, roleKey);
}

/** Tags for an inquiry about `roleKey`. Unknown keys fall back to Not Sure. */
function careerTags(roleKey) {
  const role = CAREER_ROLE_TAGS[roleKey] || CAREER_ROLE_TAGS['not-sure'];
  return [RECRUITING_TAG, role];
}

// ── The recruiting pipeline ──────────────────────────────────────────────
// A recruit is not a buyer, so they do not move through the sales stages
// (New to Customer). They move through their own, kept on the contact as
// `recruitTrack` and `recruitStage` and shown on /recruiting.
//
// Three tracks. The financial team's stages follow the path on /join: talk,
// pre-licensing, the state exam, the license, field training. The coaching
// team's follow the certification. "unsorted" holds a recruit whose role is
// not known yet (an Indeed applicant, or "not sure" on /join) until a role
// tag sorts them.
//
// Stage ids are stored on contacts and in sequence triggers ("financial:
// licensed"), so an id is never renamed; change the label instead. The page
// keeps its own copy with colors in public/js/recruiting-data.js, and
// tests/recruiting.test.cjs fails if the two drift.
const RECRUIT_CLOSED = 'closed';
const RECRUIT_TRACKS = {
  financial: {
    label: 'Financial Team',
    stages: [
      { id: 'applied', label: 'Applied' },
      { id: 'interviewed', label: 'Interviewed' },
      { id: 'pre_licensing', label: 'Pre-licensing' },
      { id: 'exam_scheduled', label: 'Exam scheduled' },
      { id: 'licensed', label: 'Licensed' },
      { id: 'field_training', label: 'Field training' },
      { id: RECRUIT_CLOSED, label: 'Not moving forward' }
    ]
  },
  coach: {
    label: 'Coaching Team',
    stages: [
      { id: 'applied', label: 'Applied' },
      { id: 'interviewed', label: 'Interviewed' },
      { id: 'certifying', label: 'In certification' },
      { id: 'certified', label: 'Certified' },
      { id: 'delivering', label: 'Delivering' },
      { id: RECRUIT_CLOSED, label: 'Not moving forward' }
    ]
  },
  unsorted: {
    label: 'Not sorted yet',
    stages: [
      { id: 'applied', label: 'Applied' },
      { id: 'interviewed', label: 'Interviewed' },
      { id: RECRUIT_CLOSED, label: 'Not moving forward' }
    ]
  }
};

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** The stage ids of a track, in order. Unknown track: none. */
function recruitStageIds(track) {
  return hasOwn(RECRUIT_TRACKS, track) ? RECRUIT_TRACKS[track].stages.map((s) => s.id) : [];
}

/** "Financial Team: Licensed", for a timeline line or a task. */
function recruitStageLabel(track, stage) {
  if (!hasOwn(RECRUIT_TRACKS, track)) return '';
  const st = RECRUIT_TRACKS[track].stages.find((s) => s.id === stage);
  return st ? `${RECRUIT_TRACKS[track].label}: ${st.label}` : '';
}

/**
 * The track a contact's tags put them on, or null when no tag says they are
 * a recruit. The financial tag wins over the coach tag, and either wins over
 * the general ones, so sorting a recruit only ever moves them to a named team.
 */
function recruitTrackForTags(tags) {
  const have = new Set(Array.isArray(tags) ? tags.map(String) : []);
  if (have.has(ALIGNED_WEALTH_RECRUIT_TAG)) return 'financial';
  if (have.has(CAREER_ROLE_TAGS.coach)) return 'coach';
  if (have.has(RECRUITING_TAG) || Object.values(CAREER_ROLE_TAGS).some((t) => have.has(t))) return 'unsorted';
  return null;
}

/**
 * Where a contact belongs in the recruiting pipeline, given the contact as
 * it now stands. Returns the fields to write, or null when nothing changes.
 *
 *   - A recruit with no stage starts at Applied.
 *   - A role tag moves an unsorted recruit onto that team. It never moves a
 *     recruit back to "unsorted", and never off a named team, so a track set
 *     another way (a certification purchase puts the buyer on the coaching
 *     track) is left alone.
 *   - A stage that does not exist on the new team falls back to Applied.
 */
function recruitPlacement(contact) {
  const c = contact || {};
  const fromTags = recruitTrackForTags(c.tags);
  const current = hasOwn(RECRUIT_TRACKS, c.recruitTrack) ? c.recruitTrack : null;
  let track = current;
  if (fromTags && (!current || (current === 'unsorted' && fromTags !== 'unsorted'))) track = fromTags;
  if (!track) return null;
  const stage = recruitStageIds(track).includes(c.recruitStage) ? c.recruitStage : 'applied';
  if (track === c.recruitTrack && stage === c.recruitStage) return null;
  return { recruitTrack: track, recruitStage: stage };
}

/**
 * true when `to` is further along `track` than `from`. Used by the automatic
 * moves (bought the certification, was certified), which only ever go
 * forward and never reopen a recruit who was closed.
 */
function recruitStageIsAhead(track, from, to) {
  const ids = recruitStageIds(track);
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (b < 0 || to === RECRUIT_CLOSED || from === RECRUIT_CLOSED) return false;
  return a < b;
}

// The certification that leads to the coaching bench: the 16-week 1P
// Certified Life Coach program, the one that carries the A.L.I.G.N.
// Practitioner License. Buying it or being issued it moves a contact along
// the coaching track. The Leader Coach course is a different product and
// moves nobody.
const COACH_BENCH_COURSE = '1p-clc';

/** The value a "recruiting stage" sequence waits for: "financial:licensed". */
function recruitStageKey(track, stage) {
  return recruitStageIds(track).includes(stage) ? `${track}:${stage}` : '';
}

/**
 * What an automatic move changes, or null when it changes nothing. Buying the
 * certification puts the buyer on the coaching team at "In certification";
 * being certified moves them to "Certified".
 *
 *   - Someone not in the pipeline, or not sorted yet, joins the team there.
 *   - Someone already on that team only ever moves forward.
 *   - Someone on the other team, or closed, is left exactly where they are:
 *     the owner put them there.
 */
function recruitAdvance(contact, track, stage) {
  if (!recruitStageKey(track, stage)) return null;
  const c = contact || {};
  const current = hasOwn(RECRUIT_TRACKS, c.recruitTrack) ? c.recruitTrack : null;
  if (current && current !== 'unsorted' && current !== track) return null;
  if (current === track && !recruitStageIsAhead(track, c.recruitStage, stage)) return null;
  if (c.recruitStage === RECRUIT_CLOSED) return null;
  return { recruitTrack: track, recruitStage: stage };
}

// Tags that start recruiting follow-up. "Indeed applicant" is spelled out
// here because indeed-intake.js already depends on nothing and should stay so;
// tests/recruiting.test.cjs holds the two to the same spelling.
const RECRUIT_SEQUENCE_TAGS = [
  RECRUITING_TAG, ...Object.values(CAREER_ROLE_TAGS), ALIGNED_WEALTH_RECRUIT_TAG, 'Indeed applicant'
];

/**
 * Is this sequence part of the recruiting follow-up? True for one started by
 * a recruiting stage or by a recruiting tag. A stage move ends these and only
 * these: a recruit who is also a customer keeps their customer emails.
 */
function isRecruitingSequence(seq) {
  const t = (seq && seq.trigger) || {};
  if (t.type === 'recruit_stage') return true;
  if (t.type !== 'tag_added' || !t.value) return false;
  const want = String(t.value).trim().toLowerCase();
  return RECRUIT_SEQUENCE_TAGS.some((tag) => tag.toLowerCase() === want);
}

module.exports = {
  RECRUITING_TAG, CAREER_ROLE_TAGS, careerTags,
  ALIGNED_WEALTH_RECRUIT_TAG, ALIGNED_WEALTH_ROLES, isAlignedWealthRole,
  RECRUIT_TRACKS, RECRUIT_CLOSED, recruitStageIds, recruitStageLabel,
  recruitTrackForTags, recruitPlacement, recruitStageIsAhead,
  recruitStageKey, recruitAdvance, RECRUIT_SEQUENCE_TAGS, isRecruitingSequence,
  COACH_BENCH_COURSE
};
