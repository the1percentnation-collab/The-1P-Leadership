// Entry point for the 1P Portal MCP connector and the owner digest.
//
// Wired into functions/index.js with a single line at the bottom of that file:
//   Object.assign(exports, require('./mcp')({ ... }));
// Everything else lives in this folder, so the existing functions are
// untouched. The email seam (sendEmail / emailConfigured) is passed in rather
// than duplicated, so the provider switch stays in one place.
//
// Exports:
//   mcp                      HTTPS  read-only MCP server (see server.js)
//   mcpEdit                  HTTPS  the same lookups plus change tools, own key (see edit.js)
//   ownerDigest              HTTPS  weekly digest, POSTed by owner-digest.yml
//   ownerProgressAlert       trigger users/{uid}/progress/{docId}  (NOTIFY_ON_PROGRESS)
//   ownerCapstoneAlert       trigger users/{uid}/capstone/{docId}  (always on)

const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentWritten, onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { makeHandler } = require('./server');
const { makeDigestHandler, makeProgressNotifier, makeCapstoneNotifier } = require('./digest');

const mcpApiKey = defineSecret('MCP_API_KEY');
// A separate key for the endpoint that can change data. It must differ from
// MCP_API_KEY; the handler refuses every request if the two match.
const mcpEditKey = defineSecret('MCP_EDIT_API_KEY');

module.exports = function mcpFunctions({
  admin, sendEmail, emailConfigured, timingSafeEqualStr, sendgridKey, notifyEmail, fromEmail,
  editHelpers, getCompanyId, reviewUrl
}) {
  const getDb = () => admin.firestore();
  const mail = {
    getDb, getCompanyId, sendEmail, emailConfigured, timingSafeEqualStr,
    to: notifyEmail,
    from: { email: fromEmail, name: '1P Portal' },
    // The submission alert takes the coach's address from Auth, which owns
    // it; the profile document is written from the browser.
    getAuthUser: (uid) => admin.auth().getUser(uid),
    reviewUrl
  };

  return {
    mcp: onRequest({
      region: 'us-central1',
      invoker: 'public',
      cors: false,
      secrets: [mcpApiKey],
      timeoutSeconds: 60,
      memory: '512MiB',
      maxInstances: 5
    }, makeHandler({ getDb, getKey: () => mcpApiKey.value() })),

    mcpEdit: onRequest({
      region: 'us-central1',
      invoker: 'public',
      cors: false,
      secrets: [mcpEditKey, mcpApiKey],
      timeoutSeconds: 60,
      memory: '512MiB',
      maxInstances: 3
    }, makeHandler({
      getDb,
      getKey: () => mcpEditKey.value(),
      getReadKey: () => mcpApiKey.value(),
      mount: 'mcp-edit',
      edit: { admin, ...editHelpers }
    })),

    ownerDigest: onRequest({
      region: 'us-central1',
      invoker: 'public',
      cors: false,
      secrets: [sendgridKey],
      timeoutSeconds: 120,
      memory: '512MiB',
      maxInstances: 1
    }, makeDigestHandler(mail)),

    ownerProgressAlert: onDocumentWritten({
      document: 'users/{uid}/progress/{docId}',
      region: 'us-central1',
      secrets: [sendgridKey]
    }, makeProgressNotifier(mail)),

    ownerCapstoneAlert: onDocumentCreated({
      document: 'users/{uid}/capstone/{docId}',
      region: 'us-central1',
      secrets: [sendgridKey]
    }, makeCapstoneNotifier(mail))
  };
};
