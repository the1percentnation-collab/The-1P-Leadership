// The pure parts of agent email: building the message, merging names, the
// daily limit and who a campaign reaches.
//
// Run: node tests/agent-email.test.cjs
const assert = require('assert');
const m = require('../functions/agent-email.js');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const headOf = (mime) => mime.split('\r\n\r\n')[0];
const base = { from: { email: 'dana@gmail.test', name: 'Dana' }, to: 'pat@x.test', subject: 'Hi', text: 'a', html: 'a' };

ok('typed text cannot add a header or a second recipient', () => {
  const h = headOf(m.buildMime({ ...base, subject: 'Hi\r\nBcc: spy@x.test', from: { ...base.from, name: 'Dana\r\nBcc: spy@x.test' } }));
  assert.ok(!/^Bcc:/mi.test(h), h);
  for (const to of ['a@x.test, b@x.test', 'a@x.test\r\nBcc: b@x.test', 'Pat <a@x.test>', 'nope', '']) {
    assert.throws(() => m.buildMime({ ...base, to }), /valid email/, to);
  }
});
ok('a long subject with accents and emoji survives', () => {
  const s = 'Café réunion 🎉 '.repeat(12).trim();
  const enc = m.encodeHeader(s);
  assert.ok(enc.split('\r\n ').every((w) => w.length <= 75));
  assert.strictEqual(enc.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8')).join(''), s);
  assert.strictEqual(m.encodeHeader('Plain (text)'), 'Plain (text)');
});
ok('the body round-trips, and typed HTML is shown as text', () => {
  const mime = m.buildMime({ ...base, text: 'Hé <b>', html: m.toHtml('Hé <b>') });
  const parts = mime.split('base64\r\n\r\n').slice(1).map((p) => Buffer.from(p.split('\r\n--')[0], 'base64').toString('utf8'));
  assert.strictEqual(parts[0], 'Hé <b>');
  assert.ok(parts[1].includes('Hé &lt;b&gt;'));
});
ok('links are clickable without swallowing punctuation or breaking out', () => {
  assert.ok(m.toHtml('See https://x.test/a?b=1&c=2.').includes('<a href="https://x.test/a?b=1&amp;c=2">https://x.test/a?b=1&amp;c=2</a>.'));
  assert.ok(!/onmouseover="/.test(m.toHtml('https://x.test/"onmouseover="alert(1)')));
});
ok('names are merged, with a fallback, and never merged twice', () => {
  assert.strictEqual(m.mergeTemplate('Hi {{firstName}}, {{ agentName }}', { firstName: '', agentName: 'Dana' }), 'Hi there, Dana');
  assert.strictEqual(m.mergeTemplate('Hi {{firstName}}', { firstName: '{{agentName}}', agentName: 'Dana' }), 'Hi {{agentName}}');
  assert.deepStrictEqual(m.unknownFields('{{firstName}} {{last name}}'), ['last name']);
  assert.strictEqual(m.firstNameOf('(214) 555-0101'), '');
  assert.strictEqual(m.firstNameOf('eve@x.test'), '');
  assert.strictEqual(m.firstNameOf('Pat Client'), 'Pat');
});
ok('a campaign email carries who sent it, their address and the way out', () => {
  const r = m.renderCampaign({ subject: 'Hi {{firstName}}', body: 'B', firstName: 'Pat', settings: { fromName: 'Dana', postalAddress: '1 Main St', signature: 'D.' }, unsubscribe: 'https://u.test/x' });
  assert.strictEqual(r.subject, 'Hi Pat');
  for (const s of ['Dana', '1 Main St', 'https://u.test/x', 'D.']) assert.ok(r.text.includes(s) && r.html.includes(s), s);
});
ok('the daily limits hold and reset with the day', () => {
  const day = '2026-12-28';
  assert.strictEqual(m.usageToday({ day, sent: 10, campaign: m.DAILY_CAMPAIGN_LIMIT }, day).campaignLeft, 0);
  assert.strictEqual(m.usageToday({ day, sent: m.DAILY_LIMIT - 3, campaign: 0 }, day).campaignLeft, 3);
  assert.strictEqual(m.usageToday({ day: '2026-12-27', sent: 999, campaign: 999 }, day).left, m.DAILY_LIMIT);
  assert.strictEqual(m.dayKey(Date.UTC(2026, 11, 29, 5, 0)), '2026-12-28');
});
ok('a group with nothing ticked reaches nobody; opt-outs and repeats are left out', () => {
  const rows = [
    { id: 'a', email: 'A@x.test', tags: ['VIP'], stage: 'new' }, { id: 'b', email: 'a@x.test', tags: ['VIP'] },
    { id: 'c', email: null, tags: ['VIP'] }, { id: 'd', email: 'gone@x.test', tags: ['VIP'] }, { id: 'e', email: 'e@x.test' }
  ];
  const pick = (f) => m.pickRecipients(rows, f, (c, e) => e === 'gone@x.test');
  for (const f of [null, {}, { mode: 'tags', tags: [] }, { mode: 'stages', stages: [] }, { mode: 'x' }]) assert.strictEqual(pick(f).recipients.length, 0);
  const v = pick({ mode: 'tags', tags: ['VIP'] });
  assert.deepStrictEqual([v.recipients.map((r) => r.id), v.noEmail, v.unsubscribed], [['a'], 1, 1]);
  assert.strictEqual(pick({ mode: 'all' }).recipients.length, 2);
});
console.log(`\n${passed} passed`);
