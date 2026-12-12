// The Apps Script clock (scripts/apps-script/crm-clock.gs).
//
// The script runs in Google, not here, so its pure functions are loaded
// straight from the file: the URL it calls and how it reads the answer. What
// this cannot run is the call itself and the trigger; docs/crm-clock.md has
// the by-hand check for those.
//
// Run: node tests/crm-clock.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const gs = fs.readFileSync(path.join(root, 'scripts/apps-script/crm-clock.gs'), 'utf8');
const fnSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const script = new Function(gs + '\nreturn { tickUrl_, clockProblem_, failedSteps_, CLOCK_HANDLER, CLOCK_EVERY_MINUTES };')();

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const URL_ = 'https://us-central1-the-1p-leadership.cloudfunctions.net/runAutomationTick';

console.log('the call');

ok('a real tick calls the URL as given', () => {
  assert.strictEqual(script.tickUrl_(' ' + URL_ + ' ', false), URL_);
});
ok('a preview adds dryRun=1, whatever the URL already carries', () => {
  assert.strictEqual(script.tickUrl_(URL_, true), URL_ + '?dryRun=1');
  assert.strictEqual(script.tickUrl_(URL_ + '?x=1', true), URL_ + '?x=1&dryRun=1');
});
ok('the scheduled run is never a dry run', () => {
  const run = gs.slice(gs.indexOf('function runCrmClock()'), gs.indexOf('// ── The call'));
  assert.ok(/tick_\(false\)/.test(run) && !/tick_\(true\)/.test(run), 'runCrmClock would preview instead of tick');
});
ok('it sends the header the function reads', () => {
  assert.ok(/'X-Tick-Secret': secret/.test(gs), 'the script no longer sends X-Tick-Secret');
  assert.ok(/req\.get\('X-Tick-Secret'\)/.test(fnSrc), 'runAutomationTick no longer reads X-Tick-Secret');
  assert.ok(/method: 'post'/.test(gs), 'the function only accepts POST');
});

console.log('reading the answer');

ok('200 is healthy, including a tick that stood down for another', () => {
  assert.strictEqual(script.clockProblem_(200, '{"ok":true}'), null);
  assert.strictEqual(script.clockProblem_(200, '{"ok":true,"skipped":"another tick is still running"}'), null);
  assert.ok(/skipped: 'another tick is still running'/.test(fnSrc), 'the function no longer answers a second caller that way');
});
ok('a wrong secret says where the two copies live', () => {
  const p = script.clockProblem_(403, '{"ok":false,"error":"forbidden"}');
  assert.ok(/TICK_SECRET/.test(p) && /CRM_TICK_SECRET/.test(p), p);
});
ok('a function with no secret says to redeploy', () => {
  assert.ok(/re-run the backend deploy/.test(script.clockProblem_(503, '')));
});
ok('a failed tick names the steps that failed', () => {
  const p = script.clockProblem_(500, JSON.stringify({ ok: false, failedSteps: ['reminders', 'campaigns'] }));
  assert.ok(/reminders, campaigns/.test(p), p);
  assert.ok(script.clockProblem_(500, 'not json').indexOf('not json') > 0);
});
ok('anything else is reported, not swallowed', () => {
  assert.ok(/Unexpected HTTP 502/.test(script.clockProblem_(502, 'bad gateway')));
});

console.log('the script itself');

ok('a failed tick throws, which is what makes Google send the alert', () => {
  const run = gs.slice(gs.indexOf('function runCrmClock()'), gs.indexOf('// ── The call'));
  assert.ok(/if \(problem\) throw new Error\(problem\)/.test(run), 'a failed tick is logged but no longer thrown');
});
ok('the trigger is every 5 minutes and installing twice leaves one', () => {
  assert.strictEqual(script.CLOCK_EVERY_MINUTES, 5);
  const install = gs.slice(gs.indexOf('function installCrmClock()'), gs.indexOf('function removeCrmClock()'));
  assert.ok(install.indexOf('removeCrmClock()') < install.indexOf('ScriptApp.newTrigger('), 'install does not clear old triggers first');
  assert.ok(new RegExp('function ' + script.CLOCK_HANDLER + '\\(\\)').test(gs), 'the trigger names a function that does not exist');
});
ok('no secret is written in the file', () => {
  assert.ok(/getProperty\('TICK_SECRET'\)/.test(gs), 'the secret no longer comes from Script Properties');
  assert.ok(!/[0-9a-f]{32,}/i.test(gs), 'something that looks like a secret is in the script');
});

console.log(`\n${passed} checks passed${process.exitCode ? ', with failures above' : ''}`);
