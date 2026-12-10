// Module titles for the two code-rendered courses.
//
// Every other course keeps its lessons in courses/{slug}/modules, which the
// server reads directly. These two are built in browser JS, so their titles
// exist only there:
//   1p-clc-leader → public/js/modules.js       (MODULES)
//   icant         → public/js/icant-course.js  (MODULES)
// Keep these lists in step with those files. tests/mcp.test.cjs checks that
// every title here still appears in its source file.
//
// progressId(id) is the doc name under users/{uid}/progress for that module:
// the Leader Coach predates per-course namespacing and uses the bare id
// (store.js); I Can't mirrors finished modules as `icant__m{id}`
// (course-renderer.js recordModuleComplete).

const CODE_COURSES = {
  '1p-clc-leader': {
    progressId: (id) => String(id),
    modules: [
      { id: 0, title: 'Program Overview' },
      { id: 1, title: 'Redefining Leadership Success' },
      { id: 2, title: 'Mindset Mastery for Leaders' },
      { id: 3, title: 'The Coaching Conversation' },
      { id: 4, title: 'Accountability That Works' },
      { id: 5, title: 'Culture, Vision & Values' },
      { id: 6, title: 'Certification Capstone' }
    ]
  },
  icant: {
    progressId: (id) => `icant__m${id}`,
    modules: [
      { id: 0, title: 'Start Here: How This Works' },
      { id: 1, title: 'Understanding Limiting Beliefs' },
      { id: 2, title: 'The Neuroscience of Belief' },
      { id: 3, title: 'Identifying Limiting Beliefs' },
      { id: 4, title: 'Challenging and Reframing Beliefs' },
      { id: 5, title: 'The Power of Mindset Shifts' },
      { id: 6, title: 'Six Weeks Deep' },
      { id: 7, title: 'Building Resilience and Overcoming Setbacks' },
      { id: 8, title: 'Embracing Empowering Beliefs' },
      { id: 9, title: 'Creating a Supportive Environment' },
      { id: 10, title: 'The Journey of Continuous Growth' }
    ]
  }
};

// Mirrors functions/membership-core.js: certifications are never part of the
// membership, whatever config/membership says.
const CERTIFICATION_SLUGS = ['1p-clc', '1p-clc-leader'];
const DEFAULT_MEMBERSHIP_SLUGS = [
  'icant', 'mindset-foundations', 'performance-discipline', 'business-alignment',
  'faith-leadership', 'one-percent-brief', 'the-focus-tax'
];

module.exports = { CODE_COURSES, CERTIFICATION_SLUGS, DEFAULT_MEMBERSHIP_SLUGS };
