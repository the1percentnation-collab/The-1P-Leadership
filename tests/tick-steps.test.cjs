// runTick's steps are one list written three times, and they must agree.
//
// functions/index.js → runTick awaits a Promise.all of step('name', …) calls
// and destructures the results by POSITION into named variables, then reports
// them through a `steps` object. In December 2026 a `licenses` step was added
// to the calls and nowhere else. Nothing threw. Every result after it simply
// landed on the wrong name: the summary's `campaigns` held the license result,
// and the real campaign result fell off the end. A scheduled campaign that
// failed to send no longer appeared in failedSteps, so the tick stayed green
// while the send it was supposed to report on had failed.
//
// A position-matched list cannot be reviewed by eye once it has twelve
// entries, so this checks it: the destructured names, the step() names and
// the keys of `steps` are the same list in the same order.
//
// Run: node tests/tick-steps.test.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}

// The body of runTick, from its declaration to the next top-level function.
const start = src.indexOf('async function runTick(');
assert.ok(start !== -1, 'runTick is gone from functions/index.js; update this test to follow it.');
const end = src.indexOf('\nexports.runAutomationTick', start);
assert.ok(end !== -1, 'could not find the end of runTick.');
const body = src.slice(start, end)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^[ \t]*\/\/.*$/gm, '');

const names = (list) => list.split(',').map((s) => s.trim()).filter(Boolean);

const destructured = /const\s*\[([^\]]+)\]\s*=\s*await\s+Promise\.all\(/.exec(body);
const stepsObject = /const\s+steps\s*=\s*\{([^}]+)\}/.exec(body);
const called = [];
const callRe = /\bstep\(\s*'([^']+)'/g;
for (let m = callRe.exec(body); m; m = callRe.exec(body)) called.push(m[1]);

ok('runTick still has the three lists this test reads', () => {
  assert.ok(destructured, 'no `const [...] = await Promise.all(` in runTick');
  assert.ok(stepsObject, 'no `const steps = { ... }` in runTick');
  assert.ok(called.length > 0, 'no step(\'name\', …) calls in runTick');
});

ok('every step() result is destructured under its own name, in order', () => {
  assert.deepStrictEqual(names(destructured[1]), called,
    'the destructured names and the step() calls differ. Results are matched by '
    + 'position, so every name after the first difference now holds another step\'s result.');
});

ok('every step is reported in the tick summary', () => {
  assert.deepStrictEqual(names(stepsObject[1]), called,
    'the `steps` object and the step() calls differ. A step missing from `steps` '
    + 'can fail without appearing in failedSteps, so the tick reports success.');
});

ok('no step name is used twice', () => {
  assert.strictEqual(new Set(called).size, called.length, 'duplicate step name: ' + called.join(', '));
});

console.log(`\n${passed} passed`);
