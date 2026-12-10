/**
 * Indeed applicants → 1P CRM.
 *
 * Runs in Google Apps Script on the 1P Gmail account (the inbox Indeed sends
 * application emails to). Every 5 minutes it looks for new Indeed emails,
 * reads the applicant's name, Indeed relay address, job title and candidate
 * link, and posts them to the CRM's indeedApplicantIntake function, which
 * creates the contact tagged "Indeed applicant".
 *
 * It also reads applicant messages ("New Message from …") and, when one holds
 * a US phone number, sends just that number so the CRM can fill a blank
 * phone on the contact. The message text itself never leaves Gmail.
 *
 * Setup: docs/indeed-intake.md. The secret lives in Script Properties, never
 * in this file.
 *
 * Script Properties:
 *   INTAKE_URL     https://us-central1-the-1p-leadership.cloudfunctions.net/indeedApplicantIntake
 *   INTAKE_SECRET  the same value as the INDEED_INTAKE_SECRET GitHub secret
 */

var PROCESSED_LABEL = 'CRM/Indeed added';
var REVIEW_LABEL = 'CRM/Indeed needs a look';
var SEEN_KEY = 'SEEN_MESSAGE_IDS';
var SEEN_CAP = 300;

// ── Entry points ────────────────────────────────────────────────────────────

/** Run once by hand: installs the 5-minute trigger (and removes old copies). */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processIndeedMail') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processIndeedMail').timeBased().everyMinutes(5).create();
  Logger.log('Installed: processIndeedMail every 5 minutes.');
}

/** Run once by hand, after the test: pulls in the last 60 days of applicants. */
function backfillLast60Days() {
  run_('60d');
}

/** What the trigger runs. Looks back 3 days, so a missed run catches up. */
function processIndeedMail() {
  run_('3d');
}

// ── Main loop ───────────────────────────────────────────────────────────────

function run_(window) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still going
  try {
    var props = PropertiesService.getScriptProperties();
    var url = (props.getProperty('INTAKE_URL') || '').trim();
    var secret = (props.getProperty('INTAKE_SECRET') || '').trim();
    if (!url || !secret) throw new Error('Set INTAKE_URL and INTAKE_SECRET in Project Settings → Script Properties.');

    var seen = loadSeen_(props);
    var done = labelFor_(PROCESSED_LABEL);
    var review = labelFor_(REVIEW_LABEL);
    var counts = { added: 0, phones: 0, skipped: 0, retryLater: 0, needsLook: 0 };

    var query = 'from:indeedemail.com newer_than:' + window +
      ' (subject:"New application for" OR subject:"New Message from")';
    var threads = GmailApp.search(query, 0, 100);
    threads.forEach(function (thread) {
      var threadOk = true;
      thread.getMessages().forEach(function (msg) {
        var id = msg.getId();
        if (seen.indexOf(id) >= 0) return;
        var from = msg.getFrom();
        if (!/@indeedemail\.com>?\s*$/i.test(from)) return; // your own replies
        var payload = buildPayload_(msg.getSubject(), from, msg.getPlainBody(), msg.getDate(), id);
        if (!payload) { seen.push(id); counts.skipped++; return; }

        var res = post_(url, secret, payload);
        if (res.code >= 200 && res.code < 300) {
          seen.push(id);
          if (payload.kind === 'application') counts.added++;
          else if (res.json && res.json.phoneAdded) counts.phones++;
        } else if (res.code === 400) {
          // The CRM refused the data. Retrying won't change that, so flag it.
          seen.push(id);
          threadOk = false;
          counts.needsLook++;
          thread.addLabel(review);
          Logger.log('Needs a look (' + id + '): ' + res.text);
        } else {
          // 403 wrong secret, 503 not set up, 5xx: try again next run.
          counts.retryLater++;
          threadOk = false;
          Logger.log('Will retry (' + id + '): HTTP ' + res.code + ' ' + res.text);
        }
      });
      if (threadOk) thread.addLabel(done);
    });

    saveSeen_(props, seen);
    Logger.log(JSON.stringify(counts));
    return counts;
  } finally {
    lock.releaseLock();
  }
}

// ── Parsing (pure: tests/indeed-intake.test.cjs runs these in Node) ────────

/** The request body for one Gmail message, or null if it isn't one we use. */
function buildPayload_(subject, from, body, date, messageId) {
  var s = String(subject || '');
  var relay = relayFromHeader_(from);
  if (/New application for/i.test(s)) {
    var app = parseApplication_(s, from, body);
    if (!app) return null;
    return {
      kind: 'application',
      name: app.name,
      email: app.email,
      jobTitle: app.jobTitle,
      applicationUrl: app.applicationUrl,
      receivedAt: date ? new Date(date).toISOString() : null,
      messageId: messageId
    };
  }
  if (/^\s*(Re:\s*)?New Message from/i.test(s)) {
    var phone = parseMessagePhone_(body);
    if (!phone || !relay) return null;
    return { kind: 'message', email: relay, phone: phone, messageId: messageId };
  }
  return null;
}

/** Name, relay address, job title and candidate link from an application email. */
function parseApplication_(subject, from, body) {
  var b = String(body || '');
  var nameLine = /^\s*Name:\s*(.+?)\s*$/im.exec(b);
  var emailLine = /^\s*Email:\s*(\S+@indeedemail\.com)\s*$/im.exec(b);
  var email = (emailLine ? emailLine[1] : relayFromHeader_(from) || '').toLowerCase();
  var name = nameLine ? nameLine[1] : displayNameFromHeader_(from);
  if (!email || !name) return null;
  return {
    name: name,
    email: email,
    jobTitle: jobTitleFromSubject_(subject),
    applicationUrl: candidateLink_(b)
  };
}

/** "…New application for TITLE, City, ST" → TITLE. */
function jobTitleFromSubject_(subject) {
  var m = /New application for\s+(.+)$/i.exec(String(subject || ''));
  if (!m) return null;
  var rest = m[1].trim();
  var loc = /^(.*),\s*[^,]+,\s*[A-Z]{2}\s*$/.exec(rest);
  return (loc ? loc[1] : rest).trim() || null;
}

/** The candidate page on Indeed, unwrapped from the sign-in redirect if needed. */
function candidateLink_(body) {
  var re = /https:\/\/[A-Za-z0-9.-]*indeed\.com\/[^\s)>\]"]+/g;
  var m;
  while ((m = re.exec(String(body || '')))) {
    var link = m[0];
    var cont = /[?&]continue=([^&]+)/.exec(link);
    if (cont) {
      try {
        var inner = decodeURIComponent(cont[1]);
        if (/^https:\/\/employers\.indeed\.com\/candidates\/view\?id=/.test(inner)) {
          var id = /[?&]id=([A-Za-z0-9]+)/.exec(inner);
          if (id) return 'https://employers.indeed.com/candidates/view?id=' + id[1];
        }
      } catch (e) {}
    }
    if (/^https:\/\/(employers|account)\.indeed\.com\//.test(link)) return link;
  }
  return null;
}

/** The first US phone number in what the applicant wrote, as +1XXXXXXXXXX. */
function parseMessagePhone_(body) {
  // The applicant's words come first; Indeed's template follows. Read only
  // up to the template so a number in the footer is never picked up.
  var text = String(body || '');
  var cut = text.search(/You've received a new message|\n\s*\|/);
  if (cut > 0) text = text.slice(0, cut);
  text = text.slice(0, 1500);
  var re = /(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})(?!\d)/g;
  var m;
  while ((m = re.exec(text))) {
    if (m.index > 0 && /\d/.test(text.charAt(m.index - 1))) continue;
    return '+1' + m[1] + m[2] + m[3];
  }
  return null;
}

function relayFromHeader_(from) {
  var m = /(conversation-[A-Za-z0-9._-]+@indeedemail\.com)/i.exec(String(from || ''));
  return m ? m[1].toLowerCase() : null;
}

function displayNameFromHeader_(from) {
  var m = /^\s*"?([^"<]+?)"?\s*</.exec(String(from || ''));
  return m ? m[1].trim() : null;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function post_(url, secret, payload) {
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Intake-Secret': secret },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  var text = resp.getContentText();
  var json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { code: resp.getResponseCode(), text: text.slice(0, 300), json: json };
}

function labelFor_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function loadSeen_(props) {
  try { return JSON.parse(props.getProperty(SEEN_KEY) || '[]'); } catch (e) { return []; }
}

function saveSeen_(props, seen) {
  props.setProperty(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_CAP)));
}
