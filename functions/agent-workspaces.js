// Agent workspaces: a private CRM for one agent, on their existing login.
//
// A workspace is a companies/{cid} document with kind: 'agent'. It reuses the
// CRM as it is, and differs in two ways that every caller has to respect:
//
//   1. It is private. The platform owner can see that it exists and who holds
//      it, and can turn it on or off, but cannot open it. firestore.rules says
//      the same thing for browsers; this file and assertCompanyAdmin say it
//      for the server.
//   2. Nothing may be sent for it on the platform's own email, SMS, voice or
//      AI accounts. Each agent will bring accounts of their own. Until then a
//      server feature is closed to a workspace unless it opts in by name.
//
// The holder keeps role 'user' and their own companyId. Making them an 'admin'
// would open the platform's back office to them, so access hangs only on the
// workspace's adminUids and on users/{uid}.crmWorkspaceId, both server-written.

const AGENT_KIND = 'agent';
const MAX_AGENT_WORKSPACES = 3;

function isAgentWorkspace(company) {
  return !!company && company.kind === AGENT_KIND;
}

/** One workspace per person, so turning it on twice can never make two. */
function workspaceIdFor(uid) {
  return `agent-${uid}`;
}

/** The first company in a query result that is not an agent's private one. */
function firstPlatformCompany(docs) {
  return (docs || []).find((d) => !isAgentWorkspace(d.data())) || null;
}

// ── Import matching ───────────────────────────────────────────────────────

/** Digits that identify a phone number, or null when there are too few. */
function phoneKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '1') return digits.slice(1);
  return digits.length >= 7 ? digits : null;
}

/** The ways one number is commonly typed, for an exact-match lookup. */
function phoneVariants(phone) {
  const raw = String(phone || '').trim();
  const key = phoneKey(raw);
  if (!key) return [];
  const out = new Set([raw, key, '+' + key]);
  if (key.length === 10) {
    const [a, b, c] = [key.slice(0, 3), key.slice(3, 6), key.slice(6)];
    [`+1${key}`, `1${key}`, `(${a}) ${b}-${c}`, `(${a})${b}-${c}`, `${a}-${b}-${c}`, `${a}.${b}.${c}`,
      `${a} ${b} ${c}`, `1-${a}-${b}-${c}`, `+1 ${a}-${b}-${c}`, `+1 (${a}) ${b}-${c}`].forEach((v) => out.add(v));
  }
  return Array.from(out);
}

function nameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Same person, going by phone? A shared number is common in a household, so
 * the names must agree too, unless one side has no name to compare.
 */
function samePersonByPhone(a, b) {
  const k = phoneKey(a.phone);
  if (!k || k !== phoneKey(b.phone)) return false;
  const [x, y] = [nameKey(a.name), nameKey(b.name)];
  const unnamed = (n) => !n || phoneKey(n) === k;
  return x === y || unnamed(x) || unnamed(y);
}

// ── Turning a workspace on and off ────────────────────────────────────────

function createAgentWorkspaces({ admin, HttpsError, ownerEmail }) {
  const FV = () => admin.firestore.FieldValue;

  function assertOwner(request) {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
    if (!request.auth.token || request.auth.token.role !== 'owner') {
      throw new HttpsError('permission-denied', 'Only the owner can manage agent CRMs.');
    }
  }

  /** True when this caller is the platform owner by any of the ways we know. */
  async function isPlatformOwner(db, uid, token) {
    if (token && token.role === 'owner') return true;
    if (token && String(token.email || '').toLowerCase() === ownerEmail.toLowerCase()) return true;
    const snap = await db.collection('users').doc(uid).get();
    return snap.exists && snap.data().role === 'owner';
  }

  /** Who has a workspace. Names the holder; says nothing about the contents. */
  async function list(request) {
    assertOwner(request);
    const db = admin.firestore();
    const snap = await db.collection('companies').where('kind', '==', AGENT_KIND).get();
    const workspaces = await Promise.all(snap.docs.map(async (d) => {
      const c = d.data();
      let person = null;
      try { person = await admin.auth().getUser(c.agentUid); } catch (e) { /* account is gone */ }
      return {
        id: d.id,
        on: c.status === 'active',
        agentName: (person && person.displayName) || null,
        agentEmail: (person && person.email) || null,
        accountExists: !!person
      };
    }));
    workspaces.sort((a, b) => Number(b.on) - Number(a.on)
      || String(a.agentName || a.agentEmail || '').localeCompare(String(b.agentName || b.agentEmail || '')));
    return { max: MAX_AGENT_WORKSPACES, workspaces };
  }

  async function turnOn(request) {
    const email = String((request.data && request.data.email) || '').trim().toLowerCase();
    if (!email) throw new HttpsError('invalid-argument', "Enter the member's email.");
    let person;
    try {
      person = await admin.auth().getUserByEmail(email);
    } catch (e) {
      if (e && (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-email')) {
        throw new HttpsError('not-found', 'No member has that email. They need to sign up first.');
      }
      throw e;
    }
    const uid = person.uid;
    const db = admin.firestore();
    const companies = db.collection('companies');
    const wsRef = companies.doc(workspaceIdFor(uid));
    const userRef = db.collection('users').doc(uid);

    const result = await db.runTransaction(async (tx) => {
      const [all, userSnap, wsSnap, runs] = await Promise.all([
        tx.get(companies.where('kind', '==', AGENT_KIND)),
        tx.get(userRef),
        tx.get(wsRef),
        tx.get(companies.where('adminUids', 'array-contains', uid))
      ]);
      const user = userSnap.exists ? userSnap.data() : null;
      if (!user) throw new HttpsError('not-found', 'That member has not finished signing up yet.');
      if (user.role === 'owner' || email === ownerEmail.toLowerCase()) {
        throw new HttpsError('failed-precondition', 'The owner account already has the main CRM.');
      }
      // Two CRMs on one login would let a page open the wrong one.
      if (user.role === 'admin' || user.role === 'staff' || firstPlatformCompany(runs.docs)) {
        throw new HttpsError('failed-precondition',
          'That member already runs a company CRM or is on your staff. Use a different login for an agent CRM.');
      }
      // An ordinary company sitting at this address would not be private.
      if (wsSnap.exists && !isAgentWorkspace(wsSnap.data())) {
        throw new HttpsError('failed-precondition', 'Another company record is using this CRM address. Remove it first.');
      }
      if (wsSnap.exists && wsSnap.data().status === 'active') return { already: true };
      const active = all.docs.filter((d) => d.data().status === 'active').length;
      if (active >= MAX_AGENT_WORKSPACES) {
        throw new HttpsError('resource-exhausted',
          `All ${MAX_AGENT_WORKSPACES} agent CRMs are in use. Turn one off first.`);
      }
      const now = FV().serverTimestamp();
      if (wsSnap.exists) {
        tx.update(wsRef, { adminUids: [uid], status: 'active', updatedAt: now });
      } else {
        const first = String(person.displayName || user.displayName || '').trim().split(/\s+/)[0];
        tx.create(wsRef, {
          kind: AGENT_KIND, status: 'active', agentUid: uid, adminUids: [uid],
          name: first ? `${first}'s CRM` : 'My CRM',
          seatCount: 1, seatsUsed: 0, tier: 'agent', createdAt: now, updatedAt: now
        });
      }
      tx.set(userRef, { crmWorkspaceId: wsRef.id }, { merge: true });
      return { already: false, restored: wsSnap.exists };
    });
    return { ok: true, id: wsRef.id, name: person.displayName || email, ...result };
  }

  /**
   * Close a workspace without touching what is in it. Nobody can open it while
   * it is off, and turning it back on hands it to the same agent unchanged.
   */
  async function lock(uid) {
    const db = admin.firestore();
    const wsRef = db.collection('companies').doc(workspaceIdFor(uid));
    const userRef = db.collection('users').doc(uid);
    return db.runTransaction(async (tx) => {
      const [ws, user] = await Promise.all([tx.get(wsRef), tx.get(userRef)]);
      if (!ws.exists) return false;
      tx.update(wsRef, { adminUids: [], status: 'off', updatedAt: FV().serverTimestamp() });
      if (user.exists) tx.update(userRef, { crmWorkspaceId: FV().delete() });
      return true;
    });
  }

  async function set(request) {
    assertOwner(request);
    const data = request.data || {};
    if (data.on === true) return turnOn(request);
    if (data.on !== false) throw new HttpsError('invalid-argument', 'Say whether to turn the CRM on or off.');
    const db = admin.firestore();
    const snap = await db.collection('companies').doc(String(data.id || '-')).get();
    if (!snap.exists || !isAgentWorkspace(snap.data())) {
      throw new HttpsError('not-found', 'That agent CRM was not found.');
    }
    await lock(snap.data().agentUid);
    return { ok: true };
  }

  /**
   * Erase a workspace and everything in it, for a member deleting their own
   * account. The parent document goes last: while it stands its contents stay
   * private, so a run that stops halfway never exposes what is left.
   */
  async function erase(uid) {
    const db = admin.firestore();
    const wsRef = db.collection('companies').doc(workspaceIdFor(uid));
    const snap = await wsRef.get();
    if (!snap.exists) return false;
    await lock(uid);
    for (const col of await wsRef.listCollections()) await db.recursiveDelete(col);
    await wsRef.delete();
    return true;
  }

  /** Ids of every agent workspace, for sweeps that must leave them alone. */
  async function ids(db) {
    const snap = await db.collection('companies').where('kind', '==', AGENT_KIND).get();
    return new Set(snap.docs.map((d) => d.id));
  }

  return { list, set, lock, erase, ids, isPlatformOwner };
}

module.exports = {
  AGENT_KIND, MAX_AGENT_WORKSPACES,
  isAgentWorkspace, workspaceIdFor, firstPlatformCompany,
  phoneKey, phoneVariants, samePersonByPhone,
  createAgentWorkspaces
};
