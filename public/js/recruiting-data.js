// The recruiting pipeline as the pages see it.
//
// A recruit is not a buyer, so they do not move through the sales stages.
// They move through one of these tracks, kept on the contact as
// `recruitTrack` and `recruitStage`. The rules (who is placed where, what a
// move does) are the server's: functions/careers.js. This file is the same
// list of tracks and stages plus the colors the board draws them in, and
// tests/recruiting.test.cjs fails if the two lists drift.
//
// A stage id is stored on contacts and in sequence triggers, so an id is
// never renamed. Change the label instead.

export const RECRUIT_CLOSED = 'closed';

export const RECRUIT_TRACKS = {
  financial: {
    label: 'Financial Team',
    stages: [
      { id: 'applied',        label: 'Applied',            color: '#6b7280' },
      { id: 'interviewed',    label: 'Interviewed',        color: '#155eef' },
      { id: 'pre_licensing',  label: 'Pre-licensing',      color: '#7c3aed' },
      { id: 'exam_scheduled', label: 'Exam scheduled',     color: '#d97706' },
      { id: 'licensed',       label: 'Licensed',           color: '#0d9488' },
      { id: 'field_training', label: 'Field training',     color: '#16a34a' },
      { id: 'closed',         label: 'Not moving forward', color: '#4b5563' }
    ]
  },
  coach: {
    label: 'Coaching Team',
    stages: [
      { id: 'applied',     label: 'Applied',            color: '#6b7280' },
      { id: 'interviewed', label: 'Interviewed',        color: '#155eef' },
      { id: 'certifying',  label: 'In certification',   color: '#7c3aed' },
      { id: 'certified',   label: 'Certified',          color: '#0d9488' },
      { id: 'delivering',  label: 'Delivering',         color: '#16a34a' },
      { id: 'closed',      label: 'Not moving forward', color: '#4b5563' }
    ]
  },
  unsorted: {
    label: 'Not sorted yet',
    stages: [
      { id: 'applied',     label: 'Applied',            color: '#6b7280' },
      { id: 'interviewed', label: 'Interviewed',        color: '#155eef' },
      { id: 'closed',      label: 'Not moving forward', color: '#4b5563' }
    ]
  }
};

// The order the board's tabs are drawn in.
export const RECRUIT_TRACK_IDS = ['financial', 'coach', 'unsorted'];

// Sorting a recruit whose role was not known. The tags are the same ones the
// Join the Team form writes for that role, so the role's own follow-up
// sequence starts exactly as it would have from the form.
export const RECRUIT_SORT_ROLES = [
  { key: 'coach',          label: '1P Coach',                  track: 'coach',     tags: ['Recruit: 1P Coach'] },
  { key: 'life-insurance', label: 'Life insurance (Financial)', track: 'financial', tags: ['Recruit: Life Insurance', 'Aligned Wealth: Recruit'] },
  { key: 'securities',     label: 'Securities (Financial)',     track: 'financial', tags: ['Recruit: Securities', 'Aligned Wealth: Recruit'] }
];

// The tags that make a contact a recruit, and the team each one points to.
// The server places a recruit the moment one of these arrives; the board
// uses the same list to find recruits who were in the CRM before it existed.
const FINANCIAL_TAG = 'Aligned Wealth: Recruit';
const COACH_TAG = 'Recruit: 1P Coach';
export const RECRUIT_TAGS = [
  'Recruiting', COACH_TAG, 'Recruit: Life Insurance', 'Recruit: Securities', 'Recruit: Not Sure', FINANCIAL_TAG
];

/** The team a contact's tags put them on, or null when no tag says recruit. */
export function recruitTrackForTags(tags) {
  const have = new Set(Array.isArray(tags) ? tags.map(String) : []);
  if (have.has(FINANCIAL_TAG)) return 'financial';
  if (have.has(COACH_TAG)) return 'coach';
  return RECRUIT_TAGS.some((t) => have.has(t)) ? 'unsorted' : null;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** The stages of a track, in order. Unknown track: none. */
export function recruitStages(track) {
  return has(RECRUIT_TRACKS, track) ? RECRUIT_TRACKS[track].stages : [];
}

/** "Financial Team: Licensed", or '' when the pair is not a real stage. */
export function recruitStageLabel(track, stage) {
  const st = recruitStages(track).find((s) => s.id === stage);
  return st ? `${RECRUIT_TRACKS[track].label}: ${st.label}` : '';
}

/**
 * Every stage a sequence can wait for, as the value a "recruiting stage"
 * trigger stores ("financial:licensed"). "Not moving forward" is left out:
 * closing a recruit ends their follow-up and starts none.
 */
export function recruitStageOptions() {
  const out = [];
  RECRUIT_TRACK_IDS.forEach((t) => {
    RECRUIT_TRACKS[t].stages.forEach((s) => {
      if (s.id !== RECRUIT_CLOSED) out.push({ value: `${t}:${s.id}`, label: `${RECRUIT_TRACKS[t].label}: ${s.label}` });
    });
  });
  return out;
}

/** Whole days a recruit has been in their stage, or null when not known. */
export function daysInStage(recruitStageAt, nowMs = Date.now()) {
  const ms = recruitStageAt && typeof recruitStageAt.toMillis === 'function'
    ? recruitStageAt.toMillis()
    : (typeof recruitStageAt === 'number' ? recruitStageAt : null);
  if (!ms || ms > nowMs) return ms ? 0 : null;
  return Math.floor((nowMs - ms) / (24 * 60 * 60 * 1000));
}
