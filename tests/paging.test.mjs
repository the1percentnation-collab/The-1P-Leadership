// Paging on the CRM and members pages: the pure helpers, plus guards that the
// pages that used to read or draw everything at once still use them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGE, pageOf, mayHaveMore, nextCap, moreLabel } from '../public/js/paging-core.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const src = (f) => readFileSync(new URL('../public/js/' + f, import.meta.url), 'utf8');
const rows = (n) => Array.from({ length: n }, (_, i) => i);

test('pageOf draws the first page and counts the rest', () => {
  const p = pageOf(rows(250), 100);
  assert.equal(p.rows.length, 100);
  assert.equal(p.rows[0], 0);
  assert.equal(p.remaining, 150);
});
test('pageOf with fewer rows than a page leaves nothing behind', () => {
  const p = pageOf(rows(7), 100);
  assert.equal(p.rows.length, 7);
  assert.equal(p.remaining, 0);
});
test('pageOf tolerates bad input', () => {
  assert.deepEqual(pageOf(null, 10), { rows: [], remaining: 0 });
  assert.deepEqual(pageOf(rows(3), -5), { rows: [], remaining: 3 });
  assert.equal(pageOf(rows(3), 'x').rows.length, 0);
});
test('mayHaveMore is true only when a capped read came back full', () => {
  assert.equal(mayHaveMore(rows(100), 100), true);
  assert.equal(mayHaveMore(rows(99), 100), false);
  assert.equal(mayHaveMore(rows(500), 0), false);   // uncapped read: that is everything
  assert.equal(mayHaveMore(null, 100), false);
});
test('nextCap doubles and stops at the ceiling', () => {
  assert.equal(nextCap(100), 200);
  assert.equal(nextCap(150), 300);
  assert.equal(nextCap(4000), 5000);
  assert.equal(nextCap(5000), 5000);
  assert.equal(nextCap(0), 2);
});
test('moreLabel names the next step and what is left', () => {
  assert.equal(moreLabel(150, 100), 'Show 100 more (150 left)');
  assert.equal(moreLabel(30, 100), 'Show 30 more');
  assert.equal(moreLabel(60, 48, 'members'), 'Show 48 more members (60 left)');
});
test('page sizes are sane', () => {
  for (const [k, v] of Object.entries(PAGE)) assert.ok(Number.isInteger(v) && v >= 10 && v <= 500, k);
});

test('CRM loaders accept a cap and use limit()', () => {
  const s = src('crm.js');
  for (const fn of ['listNotes', 'listActivities', 'listMessages']) {
    assert.match(s, new RegExp(`export async function ${fn}\\(companyId, contactId, \\{ max = 0 \\} = \\{\\}\\)`), fn);
  }
  assert.match(s, /export async function listConversations\(companyId, \{ max = 0 \} = \{\}\)/);
  const msgs = s.slice(s.indexOf('export async function listMessages'), s.indexOf('export async function sendSms'));
  assert.match(msgs, /orderBy\('createdAt', 'desc'\), limit\(max\)/);
  assert.match(msgs, /\.reverse\(\)/, 'capped messages still come back oldest first');
});
test('contact card reads a capped timeline and offers earlier history', () => {
  const s = src('contact-page.js');
  assert.match(s, /listMessages\(state\.companyId, state\.contactId, \{ max: cap \}\)/);
  assert.match(s, /listNotes\(state\.companyId, state\.contactId, \{ max: cap \}\)/);
  assert.match(s, /listActivities\(state\.companyId, state\.contactId, \{ max: cap \}\)/);
  assert.match(s, /data-tl-earlier/);
});
test('inbox caps conversations and threads', () => {
  const s = src('conversations.js');
  assert.match(s, /listConversations\(state\.companyId, \{ max: state\.convCap \}\)/);
  assert.doesNotMatch(s, /listMessages\(state\.companyId, convId\)/, 'no uncapped thread read');
  assert.match(s, /data-earlier-msgs/);
  assert.match(s, /data-more-convs/);
});
test('dialer side panels are capped', () => {
  const s = src('dialer-page.js');
  assert.doesNotMatch(s, /listMessages\(state\.companyId, [a-zA-Z.]+\)/);
  assert.doesNotMatch(s, /listNotes\(state\.companyId, contactId\)/);
});
test('CRM list and board draw a page at a time', () => {
  const s = src('crm-page.js');
  assert.match(s, /pageOf\(rows, state\.listShown\)/);
  assert.match(s, /page\.rows\.map\(\(c\) =>/);
  assert.match(s, /pageOf\(byStage\[s\.id\], state\.colShown\[s\.id\] \|\| PAGE\.column\)/);
  // Prev / Next on the contact card must still walk every contact, not one page.
  assert.match(s, /rememberContactOrder\(state\.companyId, rows\.map\(\(c\) => c\.id\)\)/);
});
test('members directory enriches only the cards it draws', () => {
  const s = src('members-page.js');
  assert.match(s, /pageOf\(members, shown\)/);
  assert.match(s, /await enrich\(page\.rows\)/);
  assert.doesNotMatch(s, /Promise\.all\(members\.map/);
});

console.log(`\n${passed} checks passed.`);
