// What to tell a visitor when a form submission fails.
//
// A callable that throws on purpose (a missing name, a rate limit) carries a
// sentence written for the visitor, and that sentence should be shown. One
// that fails unexpectedly arrives with the bare word "internal" (or a network
// string) as its message, which is not something to print under a form. This
// picks between the two: the server's sentence when it is one, the page's own
// fallback otherwise.

const VISITOR_CODES = new Set([
  'invalid-argument', 'failed-precondition', 'resource-exhausted',
  'already-exists', 'not-found', 'permission-denied', 'unauthenticated',
  'out-of-range'
]);

export function friendlyError(err, fallback) {
  const code = String((err && err.code) || '').replace(/^functions\//, '');
  const message = String((err && err.message) || '').trim();
  const bare = !message || /^(internal|unknown|deadline-exceeded|unavailable)$/i.test(message);
  return VISITOR_CODES.has(code) && !bare ? message : fallback;
}
