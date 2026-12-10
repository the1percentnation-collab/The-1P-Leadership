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

module.exports = {
  RECRUITING_TAG, CAREER_ROLE_TAGS, careerTags,
  ALIGNED_WEALTH_RECRUIT_TAG, ALIGNED_WEALTH_ROLES, isAlignedWealthRole
};
