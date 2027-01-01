// Be the One They Call (/be-the-one): the dates never imply something untrue,
// the copy keeps the Aligned Wealth recruiting rules, a sign-up is a recruit
// only when the agent asked to talk, and every email goes out once, at the
// right time, to the right training.
//
// Run: node tests/agent-training.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { loadPure } from './_load-pure.mjs';

const { schedule, dayLabel, timeLabel, videoEmbed, tickerLines, STORIES } = await loadPure('agent-training-data.js');
const require = createRequire(import.meta.url);
const careers = require('../functions/careers.js');
const T = require('../functions/agent-training.js');
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

let passed = 0;
function ok(name, run) {
  try { run(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; }
}
const at = (iso) => Date.parse(iso);
const HOUR = 3600 * 1000;

console.log('agent training: the page');
const cfg = { night1: at('2027-02-02T19:00:00-06:00'), night2: at('2027-02-03T19:00:00-06:00') };

ok('no dates, half the dates, or dates out of order show no schedule', () => {
  assert.strictEqual(schedule({}), null);
  assert.strictEqual(schedule({ night1: cfg.night1 }, 0), null);
  assert.strictEqual(schedule({ night1: cfg.night2, night2: cfg.night1 }, 0), null);
});
ok('it counts to night one, then night two, then stops by itself', () => {
  assert.strictEqual(schedule(cfg, at('2027-01-20T12:00:00Z')).next, cfg.night1);
  assert.strictEqual(schedule(cfg, at('2027-02-03T12:00:00-06:00')).next, cfg.night2);
  assert.strictEqual(schedule(cfg, at('2027-02-04T12:00:00-06:00')), null);
});
ok('days and times are written in Central, with Eastern beside it', () => {
  assert.strictEqual(dayLabel(cfg.night1), 'Tue, Feb 2');
  assert.strictEqual(timeLabel(cfg.night1), '7 PM Central / 8 PM Eastern');
});
ok('the banner says only what is true, and counts seats only once there are enough', () => {
  const day = 86400000;
  assert.deepStrictEqual(tickerLines({}, 0), ['Next dates are being set', 'Save a free seat now and you are the first to hear them', 'VIP seats open when the dates are set']);
  assert.ok(!tickerLines({ seats: 3 }, 0).some((l) => /3 agents/.test(l)), 'a small count is not worth saying');
  assert.ok(tickerLines({ seats: 20 }, 0).includes('20 agents already have a seat'));
  const t = { ...cfg, vipOpen: true, seats: 41 };
  assert.deepStrictEqual(tickerLines(t, cfg.night1 - 10 * day), [
    'Live on Zoom: Tue, Feb 2 + Wed, Feb 3, 7 PM Central, 8 PM Eastern',
    'Night one starts in 10 days',
    'VIP seats close one hour before night one',
    'Recordings come only with the VIP seat',
    '41 agents already have a seat',
    'Free seat: both nights, no card needed'
  ]);
  assert.ok(tickerLines(t, cfg.night1 - 5 * HOUR).includes('Night one starts in 5 hours'));
  assert.ok(tickerLines(t, cfg.night1 - 30 * 60 * 1000).includes('Night one starts within the hour'));
  assert.ok(tickerLines(t, cfg.night1 + HOUR).includes('We are live right now'));
  assert.ok(tickerLines(t, cfg.night2 - 2 * HOUR).includes('Night two starts in 2 hours'));
  assert.ok(!tickerLines({ ...t, vipOpen: false }, 0).some((l) => /VIP/.test(l)), 'VIP is mentioned while it is not for sale');
  assert.strictEqual(tickerLines(t, cfg.night2 + 2 * day)[0], 'Next dates are being set', 'after the training the banner goes back to "dates coming"');
  for (const l of tickerLines(t, 0)) assert.ok(!/—|\$|only \d+ (seats|left)|hurry|last chance/i.test(l), l);
});
ok('a video link becomes an embed only for YouTube, Vimeo or a media file', () => {
  assert.deepStrictEqual(videoEmbed('https://youtu.be/dQw4w9WgXcQ'), { type: 'iframe', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1' });
  assert.strictEqual(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5').src, videoEmbed('https://youtube.com/shorts/dQw4w9WgXcQ').src);
  assert.deepStrictEqual(videoEmbed('https://vimeo.com/123456/abc123'), { type: 'iframe', src: 'https://player.vimeo.com/video/123456?h=abc123' });
  assert.deepStrictEqual(videoEmbed('https://cdn.example.com/a/b.mp4?x=1'), { type: 'file', src: 'https://cdn.example.com/a/b.mp4?x=1' });
  for (const bad of ['http://youtu.be/dQw4w9WgXcQ', 'https://evil.test/page', 'javascript:alert(1)', 'https://youtu.be/<script>', '']) {
    assert.strictEqual(videoEmbed(bad), null, bad);
  }
});
ok('no dollar figures beyond the price, no promised results, no em dashes', () => {
  const html = read('public/be-the-one.html');
  const copy = html.split('<main')[1];
  const prices = [...copy.matchAll(/\$\s?(\d+)/g)].map((m) => Number(m[1]));
  assert.ok(prices.length && prices.every((p) => p === 0 || p === T.VIP_PRICE), `prices on the page: ${prices}`);
  assert.ok(!/six.figure|commission|unlimited|guarantee(?!d income)/i.test(copy));
  assert.ok(!/—/.test(html));
  assert.ok(/I am building a team at Aligned Wealth/.test(copy));
  assert.ok(/separate company/.test(copy) && /independent contractors/.test(copy) && /no salary and no guaranteed income/.test(copy));
  assert.ok(/All sales are final/.test(copy), 'the VIP seat must say the refund rule');
  assert.ok(!/text messages|smsConsent/i.test(html) && /consent: false/.test(read('public/js/agent-training-signup.js')));
  assert.ok(!/\$\s?\d/.test(JSON.stringify(STORIES)), 'no dollar figures in a story');
});

console.log('agent training: the settings');
const NOW = at('2027-01-10T12:00:00-06:00');

ok('Central wall-clock times round-trip, on both sides of the clock change', () => {
  for (const local of ['2027-02-02T19:00', '2027-07-06T19:00', '2027-03-14T03:30', '2027-11-07T01:30']) {
    assert.strictEqual(T.msToCentral(T.centralToMs(local)), local, local);
  }
  assert.strictEqual(T.centralToMs('2027-02-02T19:00'), cfg.night1);
  assert.strictEqual(T.centralToMs('2027-02-30T19:00'), null);
  assert.strictEqual(T.centralToMs('soon'), null);
});
const typed = (over = {}) => ({ night1: '2027-02-02T19:00', night2: '2027-02-03T19:00', zoomUrl: 'https://zoom.us/j/1', vipZoomUrl: 'https://zoom.us/j/2', emailsOn: true, vipOn: true, ...over });
ok('the settings are checked before they are saved', () => {
  assert.deepStrictEqual(T.cleanSettings(typed(), {}, NOW).value, {
    night1: cfg.night1, night2: cfg.night2, zoomUrl: 'https://zoom.us/j/1', vipZoomUrl: 'https://zoom.us/j/2', videoUrl: '',
    vipOn: true, emailsOn: true, recordings: null
  });
  assert.match(T.cleanSettings(typed({ night2: '' }), {}, NOW).error, /both/);
  assert.match(T.cleanSettings(typed({ night2: '2027-02-02T21:00' }), {}, NOW).error, /later day/);
  assert.match(T.cleanSettings(typed({ night1: '2026-02-02T19:00', night2: '2026-02-03T19:00' }), {}, NOW).error, /passed/);
  assert.match(T.cleanSettings(typed({ zoomUrl: '' }), {}, NOW).error, /Zoom link/);
  assert.match(T.cleanSettings(typed({ zoomUrl: 'zoom.us/j/1' }), {}, NOW).error, /https/);
  assert.match(T.cleanSettings(typed({ vipZoomUrl: '' }), {}, NOW).error, /VIP hour/);
  assert.match(T.cleanSettings(typed({ emailsOn: false }), {}, NOW).error, /emails on/);
  assert.match(T.cleanSettings(typed({ night1: '', night2: '' }), {}, NOW).error, /dates before/);
  assert.match(T.cleanSettings(typed({ videoUrl: 'https://evil.test/x' }), {}, NOW).error, /YouTube/);
  assert.strictEqual(T.cleanSettings(typed({ videoUrl: 'https://youtu.be/dQw4w9WgXcQ' }), {}, NOW).value.videoUrl, 'https://youtu.be/dQw4w9WgXcQ');
  assert.ok(T.cleanSettings({ emailsOn: true }, {}, NOW).value, 'empty dates with the emails on is fine: confirmations still go');
});
ok('recordings are tied to the training they came from', () => {
  const saved = T.cleanSettings(typed(), {}, NOW).value;
  const after = cfg.night2 + 2 * HOUR * 24;
  const withRec = T.cleanSettings(typed({ recordingsUrl: 'https://drive.example/rec' }), saved, after).value;
  assert.deepStrictEqual(withRec.recordings, { url: 'https://drive.example/rec', night2: cfg.night2 });
  assert.match(T.cleanSettings(typed({ night1: '', night2: '', vipOn: false, recordingsUrl: 'https://drive.example/rec' }), saved, after).error, /Keep the dates/);
  // Same link, new dates: it stays stamped with the old training.
  const next = T.cleanSettings(typed({ night1: '2027-03-02T19:00', night2: '2027-03-03T19:00', recordingsUrl: 'https://drive.example/rec' }), withRec, after).value;
  assert.strictEqual(next.recordings.night2, cfg.night2);
});
ok('VIP is on sale only with dates, both switches and a VIP link, until an hour before night one', () => {
  const on = T.cleanSettings(typed(), {}, NOW).value;
  assert.strictEqual(T.vipOnSale(on, NOW), true);
  assert.strictEqual(T.vipOnSale({ ...on, vipOn: false }, NOW), false);
  assert.strictEqual(T.vipOnSale({ ...on, emailsOn: false }, NOW), false);
  assert.strictEqual(T.vipOnSale({ ...on, vipZoomUrl: '' }, NOW), false);
  assert.strictEqual(T.vipOnSale(on, cfg.night1 - 30 * 60 * 1000), false);
});

console.log('agent training: what is due');
const live = T.cleanSettings(typed(), {}, NOW).value;
const seat = (over = {}) => ({ open: true, vip: false, told: null, toldAt: null, sent: {}, ...over });
const told = (over = {}) => seat({ told: { night1: cfg.night1, night2: cfg.night2 }, toldAt: NOW, ...over });
const next = (s, when, c = live) => { const n = T.nextForSeat(s, c, when); return n ? (n.close ? 'close' : n.kind) : null; };

ok('a seat with no dates waits; dates announce once; changed dates say so', () => {
  assert.strictEqual(next(seat(), NOW, { emailsOn: true }), null);
  assert.strictEqual(next(seat(), NOW), 'announce');
  assert.strictEqual(next(told(), NOW), null);
  const moved = { ...live, night1: live.night1 + 7 * 24 * HOUR, night2: live.night2 + 7 * 24 * HOUR };
  assert.strictEqual(next(told(), NOW, moved), 'moved');
  const after = T.seatAfter(told(), 'moved', moved, NOW);
  assert.deepStrictEqual(after.told, { night1: moved.night1, night2: moved.night2 });
  assert.deepStrictEqual(after.sent, {}, 'reminders for the new dates start from nothing');
});
ok('an open VIP checkout holds the confirmation, then lets it go', () => {
  const holding = seat({ holdUntil: NOW + T.HOLD_MS });
  assert.strictEqual(next(holding, NOW + T.HOLD_MS - 1), null);
  assert.strictEqual(next(holding, NOW + T.HOLD_MS), 'confirm');
  assert.strictEqual(T.seatAfter(holding, 'confirm', live, NOW).holdUntil, null);
});
ok('each reminder goes once, inside its window, in order', () => {
  const s = told({ toldAt: NOW });
  assert.strictEqual(next(s, cfg.night1 - 25 * HOUR), null);
  assert.strictEqual(next(s, cfg.night1 - 20 * HOUR), 'night1Tomorrow');
  const s2 = { ...s, ...T.seatAfter(s, 'night1Tomorrow', live, cfg.night1 - 20 * HOUR) };
  assert.strictEqual(next(s2, cfg.night1 - 19 * HOUR), null);
  assert.strictEqual(next(s2, cfg.night1 - 2 * HOUR), null, 'a missed window is dropped, not sent late');
  assert.strictEqual(next(s2, cfg.night1 - 50 * 60 * 1000), 'night1Soon');
  const s3 = { ...s2, ...T.seatAfter(s2, 'night1Soon', live, cfg.night1 - 50 * 60 * 1000) };
  assert.strictEqual(next(s3, cfg.night1 + 30 * 60 * 1000), null, 'nothing during night one');
  assert.strictEqual(next(s3, cfg.night2 - 8 * HOUR), 'night2Today');
  const s4 = { ...s3, ...T.seatAfter(s3, 'night2Today', live, cfg.night2 - 8 * HOUR) };
  assert.strictEqual(next(s4, cfg.night2 - 30 * 60 * 1000), 'night2Soon');
  assert.deepStrictEqual(Object.keys({ ...s4, ...T.seatAfter(s4, 'night2Soon', live, 0) }.sent).sort(), ['night1Soon', 'night1Tomorrow', 'night2Soon', 'night2Today']);
});
ok('the morning reminder waits for 8am Central', () => {
  // A 3pm night two: the window opens at 6am, and the email waits until 8.
  const early = { night1: cfg.night1, night2: cfg.night2 - 4 * HOUR };
  const s = told({ told: early });
  const c = { ...live, night2: early.night2 };
  assert.strictEqual(next(s, early.night2 - 8.5 * HOUR, c), null, '6:30am');
  assert.strictEqual(next(s, early.night2 - 6.5 * HOUR, c), 'night2Today', '8:30am');
});
ok('someone told the dates an hour before night one is not reminded again that hour', () => {
  const late = told({ toldAt: cfg.night1 - 40 * 60 * 1000 });
  assert.strictEqual(next(late, cfg.night1 - 30 * 60 * 1000), null);
  assert.strictEqual(next(late, cfg.night2 - 8 * HOUR), 'night2Today');
});
ok('a VIP hears an hour earlier, and nobody hears about VIP before paying', () => {
  const v = told({ vip: true });
  assert.strictEqual(next(v, cfg.night1 - 110 * 60 * 1000), 'night1Soon');
  assert.strictEqual(next(told(), cfg.night1 - 110 * 60 * 1000), null);
});
ok('after night two: one follow-up the next morning, then the seat closes', () => {
  const s = told();
  assert.strictEqual(next(s, cfg.night2 + 4 * HOUR), null, 'not the same night');
  assert.strictEqual(next(s, cfg.night2 + 16 * HOUR), 'after');
  const done = { ...s, ...T.seatAfter(s, 'after', live, cfg.night2 + 16 * HOUR) };
  assert.strictEqual(next(done, cfg.night2 + 17 * HOUR), 'close');
  assert.strictEqual(next(s, cfg.night2 + 5 * 24 * HOUR), 'close', 'a follow-up never goes out days late');
});
ok('new dates in the settings never reach someone whose training is over', () => {
  const later = { ...live, night1: live.night1 + 30 * 24 * HOUR, night2: live.night2 + 30 * 24 * HOUR };
  const s = told();
  assert.strictEqual(next(s, cfg.night2 + 16 * HOUR, later), 'after');
  assert.strictEqual(next({ ...s, sent: { after: 1 } }, cfg.night2 + 17 * HOUR, later), 'close');
});
ok('a VIP gets the recordings for their training, and is kept open until they come', () => {
  const v = told({ vip: true, sent: { after: 1 } });
  assert.strictEqual(next(v, cfg.night2 + 17 * HOUR), null, 'kept open, waiting');
  const rec = { ...live, recordings: { url: 'https://drive.example/rec', night2: cfg.night2 } };
  assert.strictEqual(next(v, cfg.night2 + 17 * HOUR, rec), 'recordings');
  const other = { ...live, recordings: { url: 'https://drive.example/old', night2: cfg.night2 - 9999 } };
  assert.strictEqual(next(v, cfg.night2 + 17 * HOUR, other), null, 'another training\'s recordings');
  assert.strictEqual(next({ ...v, sent: { after: 1, recordings: 1 } }, cfg.night2 + 17 * HOUR, rec), 'close');
  assert.strictEqual(next(v, cfg.night2 + 31 * 24 * HOUR), 'close', 'not open forever');
});

console.log('agent training: the words');
const words = (kind, over = {}) => T.trainingEmail(kind, { name: 'Dana Reyes', dates: { night1: cfg.night1, night2: cfg.night2 }, cfg: { ...live, recordings: { url: 'https://drive.example/rec' } }, nowMs: NOW, ...over });

ok('every kind renders, names the night, and carries the link', () => {
  for (const kind of T.EMAIL_KINDS) {
    const m = words(kind, { vip: kind === 'vipConfirm' });
    assert.ok(m.subject && m.body.startsWith('Dana,'), kind);
    assert.ok(!/—|undefined|null|NaN/.test(m.body), `${kind}: ${m.body}`);
    if (!['confirmWaiting', 'after', 'recordings'].includes(kind)) assert.ok(m.body.includes('https://zoom.us/j/1'), `${kind} has no Zoom link`);
  }
  assert.ok(words('confirm').body.includes('Tuesday, February 2, 7 PM Central (8 PM Eastern)'));
});
ok('only a VIP is sent the VIP link, and only a recruit is sent the disclosure', () => {
  assert.ok(!words('confirm').body.includes('zoom.us/j/2'));
  assert.ok(words('vipConfirm', { vip: true }).body.includes('zoom.us/j/2'));
  assert.ok(words('night1Soon', { vip: true }).body.includes('6 PM Central'), 'the VIP hour is an hour before');
  assert.ok(!words('confirm').body.includes(T.DISCLOSURE));
  assert.ok(words('confirm', { talk: true }).body.includes(T.DISCLOSURE) && words('confirm', { talk: true }).body.includes('book-a-call'));
  assert.ok(words('after').body.includes(T.DISCLOSURE), 'the follow-up invites them to the team');
  assert.ok(words('recordings', { vip: true }).body.includes('https://drive.example/rec'));
});
ok('after night one, only night two is listed', () => {
  const m = words('moved', { nowMs: cfg.night1 + 5 * HOUR });
  assert.ok(m.body.includes('Night 2') && !m.body.includes('Night 1, Build'));
});
ok('a typed name is only printed when it looks like a name', () => {
  assert.strictEqual(T.firstNameOf('Dana Reyes'), 'Dana');
  assert.strictEqual(T.firstNameOf("D'Angelo"), "D'Angelo");
  assert.strictEqual(T.firstNameOf('José'), 'José');
  for (const bad of ['<b>Hi</b>', 'http://x.y', 'WIN$$$ now', 'a'.repeat(40), '']) assert.strictEqual(T.firstNameOf(bad), '', bad);
  assert.ok(words('confirm', { name: '<b>x</b>' }).body.startsWith('Hi there,'));
});
ok('no em dashes or dollar figures in any email', () => {
  for (const kind of T.EMAIL_KINDS) {
    const b = words(kind, { vip: true, talk: true }).body;
    assert.ok(!/—/.test(b) && !/\$\s?\d/.test(b), kind);
  }
});

console.log('agent training: the server');
const src = read('functions/index.js');
ok('a plain seat is not a recruit; asking to talk is; a licensed agent skips the licensing emails', () => {
  const start = src.indexOf("const trainingRecruit = formType === 'agent-training'");
  assert.ok(start > 0);
  const block = src.slice(start, src.indexOf('\n  }\n', start) + 4);
  const tagsFor = (formType, fields) => new Function('formType', 'fields', 'careerTags', 'ALIGNED_WEALTH_RECRUIT_TAG',
    `const tags = []; ${block} return tags;`)(formType, fields, careers.careerTags, careers.ALIGNED_WEALTH_RECRUIT_TAG);
  assert.deepStrictEqual(tagsFor('agent-training', { seat: 'vip', talk: 'no', licensed: 'no' }), []);
  assert.deepStrictEqual(tagsFor('newsletter', { talk: 'yes' }), []);
  assert.deepStrictEqual(tagsFor('agent-training', { talk: 'yes', licensed: 'yes' }), ['Recruiting', 'Recruit: Life Insurance']);
  assert.deepStrictEqual(tagsFor('agent-training', { talk: 'yes', licensed: 'studying' }), ['Recruiting', 'Recruit: Life Insurance', 'Aligned Wealth: Recruit']);
});
ok('the emails ride the sequence path, so an unsubscribe is honoured and linked', () => {
  const fn = src.slice(src.indexOf('async function sendTrainingEmail('), src.indexOf('async function saveTrainingSeat('));
  assert.ok(/executeSequenceStep\(db, seat\.companyId/.test(fn));
  assert.ok(!/sendEmail\(/.test(fn), 'a direct send would skip the opt-out');
});
ok('a seat is claimed in a transaction before its email is sent', () => {
  const fn = src.slice(src.indexOf('async function sendAgentTrainingEmails('), src.indexOf('exports.getAgentTraining'));
  assert.ok(/runTransaction\(async \(tx\) => \{\s*const s = await tx\.get\(ref\);/.test(fn));
  assert.ok(fn.indexOf('tx.update(ref, { ...patch') < fn.indexOf('await sendTrainingEmail('));
  assert.ok(/if \(!out\.on && !dryRun\) return out;/.test(fn), 'the switch is not honoured');
});
ok('the public read never returns a Zoom link', () => {
  const fn = src.slice(src.indexOf('exports.getAgentTraining'), src.indexOf('exports.agentTrainingSettings'));
  assert.ok(!/zoomUrl|vipZoomUrl|recordings/i.test(fn));
});
ok('the checkout is for the price on the page, expires, and is matched by its kind', () => {
  const fn = src.slice(src.indexOf('exports.createTrainingCheckout'), src.indexOf('async function handleTrainingCheckout'));
  assert.ok(/unit_amount: training\.VIP_PRICE \* 100/.test(fn) && /expires_at:/.test(fn) && /kind: 'agent-training'/.test(fn));
  assert.ok(/if \(!training\.vipOnSale\(cfg, Date\.now\(\)\)\) throw/.test(fn));
  assert.ok(/session\.metadata\.kind === 'agent-training'\) \{\s*await handleTrainingCheckout\(db, session\)/.test(src));
  assert.ok(/'membership', 'invoice', 'agent-training'/.test(src), 'the webhook would warn about a training checkout');
});
ok('a refund turns the VIP seat back into a free seat', () => {
  const fn = src.slice(src.indexOf('async function handleRefundOrDispute('), src.indexOf('exports.stripeWebhook'));
  assert.ok(/m\.kind === 'agent-training'/.test(fn) && /update\(\{ vip: false \}\)/.test(fn));
});

ok('the printed copy matches the code', () => {
  const { execFileSync } = require('node:child_process');
  const printed = execFileSync(process.execPath, [new URL('../scripts/print-agent-training-emails.js', import.meta.url).pathname]).toString();
  assert.strictEqual(printed, read('docs/agent-training-emails.md'), 'run: node scripts/print-agent-training-emails.js > docs/agent-training-emails.md');
});

console.log(`\n${passed} passed`);
