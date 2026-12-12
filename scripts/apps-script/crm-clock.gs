/**
 * The CRM's clock.
 *
 * Runs in Google Apps Script on the 1P Google Workspace account. Every 5
 * minutes it calls the CRM's runAutomationTick function, which sends the
 * sequence steps that have come due, the task and appointment reminders, the
 * scheduled campaigns and the rest of the timed work.
 *
 * Why this exists: the clock used to be the GitHub workflow crm-tick.yml,
 * which asks for a run every 15 minutes and gets one every few hours. Apps
 * Script time triggers fire when they say they will. The GitHub workflow
 * stays on as the backup, and the function refuses to run two ticks at once,
 * so the two never double up.
 *
 * Setup: docs/crm-clock.md. The secret lives in Script Properties, never in
 * this file.
 *
 * Script Properties:
 *   TICK_URL     https://us-central1-the-1p-leadership.cloudfunctions.net/runAutomationTick
 *   TICK_SECRET  the same value as the CRM_TICK_SECRET GitHub secret
 */

var CLOCK_HANDLER = 'runCrmClock';
var CLOCK_EVERY_MINUTES = 5;

// ── Entry points ────────────────────────────────────────────────────────────

/** Run once by hand: installs the 5-minute trigger (and removes old copies). */
function installCrmClock() {
  removeCrmClock();
  ScriptApp.newTrigger(CLOCK_HANDLER).timeBased().everyMinutes(CLOCK_EVERY_MINUTES).create();
  Logger.log('Installed: ' + CLOCK_HANDLER + ' every ' + CLOCK_EVERY_MINUTES + ' minutes.');
}

/** Run by hand to switch the clock off. The GitHub backup keeps going. */
function removeCrmClock() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === CLOCK_HANDLER) ScriptApp.deleteTrigger(t);
  });
}

/** Run by hand to see what a tick would do. Sends and writes nothing. */
function previewCrmClock() {
  var res = tick_(true);
  Logger.log('HTTP ' + res.code + ' ' + res.text);
  return res;
}

/** What the trigger runs. */
function runCrmClock() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still going
  try {
    var res = tick_(false);
    var problem = clockProblem_(res.code, res.text);
    Logger.log('HTTP ' + res.code + ' ' + String(res.text).slice(0, 2000));
    // Throwing is what makes Google email the account when the clock breaks.
    if (problem) throw new Error(problem);
  } finally {
    lock.releaseLock();
  }
}

// ── The call ────────────────────────────────────────────────────────────────

function tick_(dryRun) {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty('TICK_URL') || '').trim();
  var secret = (props.getProperty('TICK_SECRET') || '').trim();
  if (!url || !secret) throw new Error('Set TICK_URL and TICK_SECRET in Project Settings → Script Properties.');
  var res = UrlFetchApp.fetch(tickUrl_(url, dryRun), {
    method: 'post',
    headers: { 'X-Tick-Secret': secret },
    payload: '',
    muteHttpExceptions: true
  });
  return { code: res.getResponseCode(), text: res.getContentText() };
}

// ── Pure (tests/crm-clock.test.cjs runs these in Node) ──────────────────────

/** The URL to call: the tick itself, or its dry run. */
function tickUrl_(url, dryRun) {
  var u = String(url || '').trim();
  if (!dryRun) return u;
  return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'dryRun=1';
}

/** null when the tick went through, otherwise what is wrong and what fixes it. */
function clockProblem_(code, text) {
  if (code === 200) return null;
  if (code === 403) {
    return 'The CRM refused the secret. TICK_SECRET here and the CRM_TICK_SECRET GitHub secret are different. ' +
      'Set both to the same value, then re-run the backend deploy.';
  }
  if (code === 503) {
    return 'The CRM has no tick secret yet. Add the CRM_TICK_SECRET GitHub secret and re-run the backend deploy.';
  }
  if (code === 500) {
    return 'A tick ran and part of it failed: ' + failedSteps_(text);
  }
  return 'Unexpected HTTP ' + code + ' from the tick: ' + String(text || '').slice(0, 300);
}

/** The step names a failed tick reported, for the error email. */
function failedSteps_(text) {
  try {
    var j = JSON.parse(String(text || ''));
    if (j && j.failedSteps && j.failedSteps.length) return j.failedSteps.join(', ');
  } catch (e) {}
  return String(text || '').slice(0, 300) || 'no detail returned';
}
