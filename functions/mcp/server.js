// The 1P Portal MCP connector: a read-only remote MCP server so Claude
// (claude.ai custom connector) can answer "how far is X in the Coach course?"
// from live Firestore data.
//
// - Streamable HTTP, stateless: a fresh McpServer + transport per request.
// - POST only. GET/DELETE get 405 (no SSE stream, no sessions to end).
// - Auth: MCP_API_KEY (Secret Manager). Accepted as `Authorization: Bearer
//   <key>`, or, for claude.ai accounts without the beta "Request headers"
//   option, as the last path segment: /mcp/<key>. Compared with
//   crypto.timingSafeEqual; any mismatch is a bare 401.
// - Every tool is annotated readOnlyHint and only calls data.js, which never
//   writes.
// - Each tool call is logged with its name, arguments and time. The key is
//   never logged: request headers and the path are not logged at all.

const crypto = require('crypto');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const data = require('./data');
const { registerEditTools, EDIT_INSTRUCTIONS } = require('./edit');
const { PROSPECT_INSTRUCTIONS } = require('./prospects');

const MAX_BODY_BYTES = 100 * 1024;
const SERVER_INFO = { name: '1p-portal', version: '1.0.0' };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// ── Auth ───────────────────────────────────────────────────────────────────

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  // Hashing first makes both buffers 32 bytes, so timingSafeEqual never
  // throws on a length mismatch and the length of the key is not leaked.
  return crypto.timingSafeEqual(ha, hb) && String(a).length === String(b).length;
}

/** The key the caller presented, from the header or the path. */
function presentedKey(req, mount = 'mcp') {
  const h = String(req.get('authorization') || '');
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  // /mcp/<key> via Hosting, or /<key> on the direct run.app URL.
  const segs = String(req.path || '').split('/').filter(Boolean);
  const last = segs[segs.length - 1];
  if (last && last !== mount) return decodeURIComponent(last);
  return '';
}

function authorized(req, expected, { mount = 'mcp', mustDifferFrom = null } = {}) {
  const key = (expected || '').trim();
  if (key.length < 32) return false; // unset or weak: fail closed
  // The edit endpoint refuses to run on the read key: one leaked key must
  // never be enough to change data.
  if (mustDifferFrom !== null && safeEqual(key, String(mustDifferFrom || '').trim())) return false;
  const given = presentedKey(req, mount);
  return !!given && safeEqual(given, key);
}

// ── Tool plumbing ──────────────────────────────────────────────────────────

function asText(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }] };
}

function logCall(tool, args) {
  console.log(JSON.stringify({ mcpTool: tool, args, at: new Date().toISOString() }));
}

function wrap(tool, fn) {
  return async (args) => {
    logCall(tool, args);
    try {
      return asText(await fn(args || {}));
    } catch (e) {
      console.error(`[mcp] ${tool} failed:`, e && e.message);
      return { isError: true, content: [{ type: 'text', text: `The ${tool} lookup failed on the server. Try again.` }] };
    }
  };
}

async function resolveMember(db, users, { uid, email }) {
  if (uid) {
    const u = users ? users.find((x) => x.uid === uid) : null;
    if (u) return u;
    const s = await db.collection('users').doc(uid).get();
    return s.exists ? { uid: s.id, ...s.data() } : null;
  }
  const e = data.lower(email);
  const list = users || await data.loadUsers(db);
  return list.find((x) => data.lower(x.email) === e) || null;
}

function buildServer(db, { edit = null } = {}) {
  const server = new McpServer(edit ? { ...SERVER_INFO, name: '1p-portal-edit' } : SERVER_INFO, {
    instructions: (edit ? 'Lookups and changes for' : 'Read-only lookups of') + ' The One Percent Nation member portal: members, course progress, '
      + 'capstones and beta testers. Use find_member to turn a name into a uid, then get_member_progress. '
      + 'Dates are ISO 8601 in America/Chicago. Course ids are slugs such as 1p-clc (Certified Life Coach), '
      + '1p-clc-leader (Certified Leader Coach) and icant; a course title or part of one also works.'
      + (edit ? EDIT_INSTRUCTIONS + PROSPECT_INSTRUCTIONS : '')
  });

  server.registerTool('find_member', {
    title: 'Find member',
    description: 'Search members by name or email (partial, case-insensitive). Returns up to 10 matches '
      + 'with uid, name, email, role, tier, created date and last active date.',
    inputSchema: { query: z.string().min(1).max(200).describe('Name or email, or part of one') },
    annotations: READ_ONLY
  }, wrap('find_member', async ({ query }) => {
    const matches = data.findMembers(await data.loadUsers(db), query, 10);
    return matches.length ? { matches } : { notFound: `No member matches "${query}".` };
  }));

  server.registerTool('get_member_progress', {
    title: 'Member progress',
    description: 'Course-by-course progress for one member (by uid or email): modules in order with '
      + 'completed yes/no and date, percent complete, current module, capstone status, exam score, '
      + 'notes (truncated to 500 chars), and last active date. Optional courseId narrows to one course.',
    inputSchema: {
      uid: z.string().max(128).optional().describe('Member uid (from find_member)'),
      email: z.string().max(320).optional().describe('Member email'),
      courseId: z.string().max(200).optional().describe('Course slug or title, e.g. 1p-clc or "Life Coach"')
    },
    annotations: READ_ONLY
  }, wrap('get_member_progress', async ({ uid, email, courseId }) => {
    if (!uid && !email) return { notFound: 'Provide a uid or an email. Use find_member to look one up by name.' };
    const u = await resolveMember(db, null, { uid, email });
    if (!u) return { notFound: `No member found for ${uid ? `uid ${uid}` : email}.` };
    const catalog = await data.loadCourses(db);
    let courseSlug = null;
    if (courseId) {
      const c = data.resolveCourse(catalog.courses, courseId);
      if (!c) return { notFound: `No course matches "${courseId}".` };
      courseSlug = c.slug;
    }
    const act = await data.loadUserActivity(db, u.uid);
    const courses = data.memberCourseRows(u, act, catalog, { courseSlug, detail: true });
    return {
      member: data.memberSummary(u),
      courses,
      ...(courses.length ? {} : { note: 'This member has no course access and no recorded progress.' })
    };
  }));

  server.registerTool('list_members', {
    title: 'List members',
    description: 'One row per member per course: name, email, course, percent complete, current module, '
      + 'last active. Newest activity first. Filter by course, by activity within N days, or by status.',
    inputSchema: {
      courseId: z.string().max(200).optional().describe('Course slug or title'),
      activeWithinDays: z.number().int().min(1).max(3650).optional(),
      status: z.enum(['not_started', 'in_progress', 'caught_up', 'completed']).optional()
        .describe('caught_up = finished every published module of a course that still has modules in draft'),
      limit: z.number().int().min(1).max(200).optional().describe('Default 50, max 200')
    },
    annotations: READ_ONLY
  }, wrap('list_members', async ({ courseId, activeWithinDays, status, limit }) => {
    const [users, catalog, activity] = await Promise.all([
      data.loadUsers(db), data.loadCourses(db), data.loadAllActivity(db)
    ]);
    let courseSlug = null;
    if (courseId) {
      const c = data.resolveCourse(catalog.courses, courseId);
      if (!c) return { notFound: `No course matches "${courseId}".` };
      courseSlug = c.slug;
    }
    const since = activeWithinDays ? Date.now() - activeWithinDays * data.DAY_MS : null;
    const rows = [];
    users.forEach((u) => {
      const last = data.toMillis(u.lastActiveAt);
      if (since && !(last && last >= since)) return;
      const act = activity.get(u.uid) || data.emptyActivity();
      const courseRows = data.memberCourseRows(u, act, catalog)
        .filter((r) => !courseSlug || r.courseId === courseSlug)
        .filter((r) => !status || r.status === status);
      courseRows.forEach((r) => rows.push({
        uid: u.uid,
        name: data.memberName(u),
        email: u.email || null,
        course: r.course,
        courseId: r.courseId,
        status: r.status,
        percentComplete: r.percentComplete,
        currentModule: r.currentModule,
        lastActive: data.isoChicago(u.lastActiveAt),
        _sort: last || 0
      }));
    });
    rows.sort((a, b) => b._sort - a._sort);
    const cap = Math.min(limit || 50, 200);
    const out = rows.slice(0, cap).map(({ _sort, ...r }) => r);
    if (!out.length) return { notFound: 'No members match those filters.' };
    return { total: rows.length, returned: out.length, rows: out };
  }));

  server.registerTool('course_overview', {
    title: 'Course overview',
    description: 'Per course: enrolled, not started, in progress, completed, capstones submitted, and '
      + 'members inactive 14+ days. Optional courseId for one course.',
    inputSchema: { courseId: z.string().max(200).optional().describe('Course slug or title') },
    annotations: READ_ONLY
  }, wrap('course_overview', async ({ courseId }) => {
    const [users, catalog, activity] = await Promise.all([
      data.loadUsers(db), data.loadCourses(db), data.loadAllActivity(db)
    ]);
    return courseOverview(users, catalog, activity, courseId);
  }));

  server.registerTool('list_beta_testers', {
    title: 'Beta testers',
    description: 'Beta tester signups: name, email, status, course requested, signup date, and whether '
      + 'they have created a member account yet (matched on email).',
    inputSchema: {
      status: z.enum(['applied', 'declined', 'granted', 'active', 'completed']).optional()
    },
    annotations: READ_ONLY
  }, wrap('list_beta_testers', async ({ status }) => {
    const [testers, users, catalog] = await Promise.all([
      data.loadBetaTesters(db), data.loadUsers(db), data.loadCourses(db)
    ]);
    const byEmail = new Map(users.filter((u) => u.email).map((u) => [data.lower(u.email), u]));
    const rows = testers
      .map((t) => data.betaSummary(t, byEmail, catalog.courses))
      .filter((r) => !status || r.status === status)
      .sort((a, b) => String(b.signedUp || '').localeCompare(String(a.signedUp || '')));
    return rows.length ? { total: rows.length, testers: rows } : { notFound: 'No beta testers match.' };
  }));

  // Only the /mcp-edit endpoint passes `edit`; see edit.js.
  if (edit) registerEditTools(server, db, edit);

  return server;
}

/** Shared with the digest. */
function courseOverview(users, catalog, activity, courseId) {
  let only = null;
  if (courseId) {
    const c = data.resolveCourse(catalog.courses, courseId);
    if (!c) return { notFound: `No course matches "${courseId}".` };
    only = c.slug;
  }
  const inactiveBefore = Date.now() - data.INACTIVE_DAYS * data.DAY_MS;
  const stats = new Map();
  const bucket = (c) => {
    if (!stats.has(c.slug)) {
      stats.set(c.slug, {
        courseId: c.slug, course: c.title, courseStatus: c.status,
        enrolled: 0, notStarted: 0, inProgress: 0, caughtUp: 0, completed: 0,
        capstonesSubmitted: 0, inactive14Days: 0
      });
    }
    return stats.get(c.slug);
  };
  if (only) bucket(catalog.courses.get(only));
  users.forEach((u) => {
    const act = activity.get(u.uid) || data.emptyActivity();
    const last = data.toMillis(u.lastActiveAt);
    data.memberCourseRows(u, act, catalog).forEach((r) => {
      if (only && r.courseId !== only) return;
      const s = bucket(catalog.courses.get(r.courseId));
      s.enrolled += 1;
      if (r.status === 'completed') s.completed += 1;
      else if (r.status === 'in_progress') s.inProgress += 1;
      else if (r.status === 'caught_up') s.caughtUp += 1;
      else s.notStarted += 1;
      if (r.capstone && r.capstone.status !== 'not started') s.capstonesSubmitted += 1;
      // Someone caught up is waiting on content, not falling behind.
      const behind = r.status !== 'completed' && r.status !== 'caught_up';
      if (behind && (!last || last < inactiveBefore)) s.inactive14Days += 1;
    });
  });
  const courses = [...stats.values()].sort((a, b) => b.enrolled - a.enrolled);
  return { asOf: data.isoChicago(Date.now()), courses };
}

// ── HTTP handler ───────────────────────────────────────────────────────────

/**
 * `edit` (the helpers edit.js needs) turns this into the /mcp-edit handler:
 * same lookups plus the change tools, on its own key. `getReadKey` lets it
 * refuse a deployment where both keys were set to the same value.
 */
function makeHandler({ getDb, getKey, edit = null, mount = 'mcp', getReadKey = null }) {
  return async (req, res) => {
    const opts = { mount, mustDifferFrom: getReadKey ? getReadKey() : null };
    if (!authorized(req, getKey(), opts)) {
      res.status(401).set('WWW-Authenticate', 'Bearer').send('');
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).set('Allow', 'POST').json({
        jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null
      });
      return;
    }
    const size = req.rawBody ? req.rawBody.length : Buffer.byteLength(JSON.stringify(req.body || ''));
    if (size > MAX_BODY_BYTES) {
      res.status(413).json({ jsonrpc: '2.0', error: { code: -32600, message: 'Request too large.' }, id: null });
      return;
    }

    const server = buildServer(getDb(), { edit });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true
    });
    res.on('close', () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp] request failed:', e && e.message);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error.' }, id: null });
      }
    }
  };
}

module.exports = { makeHandler, buildServer, courseOverview, authorized, presentedKey };
