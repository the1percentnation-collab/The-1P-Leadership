// capture-core.js: the rules for leads that arrive outside the main lead form.
//
// Pure: no Firestore, no network. functions/index.js does the reading and
// writing; this file decides what a class sign-up becomes in the CRM.
//
// Class and mastermind sign-ups (/matrix, /class) are written by a separate
// Cloud Functions codebase ("classes", in the the1pnation-site repository) to
// classes/{slug}/signups/{id}. That codebase mirrors them to GoHighLevel, the
// CRM this portal replaced, and creates a member account. So in the portal
// CRM a class sign-up used to appear as a plain "Member" with no class, no
// stage and no source. The rules here turn the sign-up record into a contact
// that says all three.

const CLASS_SOURCE = 'Class Signup';
const CLASS_TAGS = { interest: 'Class Interest', waitlist: 'Class Waitlist', student: 'Class Student' };
const STUDENT_STAGES = ['paid', 'enrolled'];

const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/**
 * The class backend writes a sign-up twice: once when the form arrives, and
 * again a moment later with what happened to the member account. Only the
 * second write is acted on, so the contact the member account creates and
 * the contact this mirror touches are the same one.
 */
function classSignupReady(data) {
  return !!data && Object.prototype.hasOwnProperty.call(data, 'portalCreated');
}

/** interest, waitlist or student, from the sign-up's stage. */
function classStageKind(stage) {
  const s = text(stage, 40).toLowerCase();
  if (STUDENT_STAGES.includes(s)) return 'student';
  if (s === 'waitlist') return 'waitlist';
  return 'interest';
}

/** "Class: The Social Media Matrix", held to the CRM's 40-character tags. */
function classTag(className, slug) {
  const name = text(className, 80) || text(slug, 80);
  return name ? `Class: ${name}`.slice(0, 40) : '';
}

/** The tags a sign-up adds. A student keeps the earlier interest tag too. */
function classSignupTags(className, slug, stage) {
  return [classTag(className, slug), CLASS_TAGS[classStageKind(stage)]].filter(Boolean);
}

/** "Dana Reyes", from the two name fields the form asks for. */
function classSignupName(data) {
  const d = data || {};
  return text([text(d.firstName, 80), text(d.lastName, 80)].filter(Boolean).join(' '), 120);
}

/**
 * What the class form remembered about the visit, in the shape the CRM's
 * own cleaner (functions/attribution.js) takes. Still raw: clean it there.
 */
function classAttribution(data) {
  const d = data || {};
  const utm = d.utm && typeof d.utm === 'object' ? d.utm : {};
  return {
    source: utm.utm_source || '',
    medium: utm.utm_medium || '',
    campaign: utm.utm_campaign || '',
    content: utm.utm_content || '',
    term: utm.utm_term || '',
    referrer: d.referrer || '',
    landing: d.landingPath || ''
  };
}

/**
 * The timeline entries, each with a fixed id so a sign-up record that is
 * written many times (stage changes, email log) is noted once per event.
 */
function classActivities(slug, className, stage) {
  const key = text(slug, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class';
  const name = text(className, 80) || text(slug, 80) || 'a class';
  const kind = classStageKind(stage);
  const out = [];
  if (kind === 'waitlist') {
    out.push({ id: `class-${key}-waitlist`, type: 'class_signup', description: `Joined the waitlist for ${name}` });
  } else {
    out.push({ id: `class-${key}-signup`, type: 'class_signup', description: `Signed up for ${name}` });
  }
  if (kind === 'student') {
    out.push({ id: `class-${key}-enrolled`, type: 'class_enrolled', description: `Enrolled in ${name}` });
  }
  return out;
}

// ── A sign-up reaches the admins ─────────────────────────────────────────
// A new member account, a class sign-up and a first purchase ring the portal
// bell and push to the company's admins. No email and no text: those stay
// for the leads that asked for a conversation.
const SIGNUP_ALERTS = {
  member: 'New member',
  interest: 'Class sign-up',
  waitlist: 'Class waitlist',
  student: 'Class student',
  customer: 'New customer'
};
// The bell records every sign-up. Pushes stop here, so a script making
// accounts cannot become a run of buzzes on the admins' phones.
const SIGNUP_PUSHES_PER_HOUR = 30;

/**
 * The bell row and the push for one sign-up, or null when there is nothing
 * to say. The id is fixed per contact and kind, so a trigger delivered twice
 * rings once.
 */
function signupAlert(kind, { name, detail, contactId } = {}) {
  const label = Object.prototype.hasOwnProperty.call(SIGNUP_ALERTS, kind) ? SIGNUP_ALERTS[kind] : '';
  const id = text(contactId, 120);
  if (!label || !id) return null;
  const who = text(name, 80) || 'Someone';
  const extra = text(detail, 140);
  return {
    id: `signup_${id}_${kind}`,
    type: 'new_signup',
    title: `${label}: ${who}`,
    preview: extra,
    pushTitle: label,
    pushBody: [who, extra].filter(Boolean).join(' · ').slice(0, 160)
  };
}

/**
 * Whether a write to a class sign-up is news for the admins: a first
 * sighting, or a move between interest, waitlist and student.
 */
function classSignupAlertKind(before, after) {
  if (!classSignupReady(after)) return null;
  const now = classStageKind(after.stage);
  if (!classSignupReady(before)) return now;
  return classStageKind(before.stage) === now ? null : now;
}

module.exports = {
  CLASS_SOURCE, CLASS_TAGS, SIGNUP_ALERTS, SIGNUP_PUSHES_PER_HOUR,
  signupAlert, classSignupAlertKind,
  classSignupReady, classStageKind, classTag, classSignupTags, classSignupName,
  classAttribution, classActivities
};
