#!/usr/bin/env node
// Prints every email the agent training sends, as a readable page:
//   node scripts/print-agent-training-emails.js > docs/agent-training-emails.md
// tests/agent-training.test.mjs fails if the page and the code differ.
const T = require('../functions/agent-training.js');

const night1 = T.centralToMs('2027-02-02T19:00');
const dates = { night1, night2: night1 + 24 * 3600 * 1000 };
const cfg = { zoomUrl: 'https://zoom.us/j/MAIN', vipZoomUrl: 'https://zoom.us/j/VIP', recordings: { url: 'https://drive.google.com/RECORDINGS' } };
const nowMs = night1 - 30 * 24 * 3600 * 1000;

const WHEN = {
  confirm: 'The moment a free seat is saved, when the dates are set. Sent again to everyone with a seat if the dates change ("New dates for the training").',
  vipConfirm: 'The moment a VIP seat is paid for.',
  confirmWaiting: 'The moment a seat is saved while no dates are set. "The dates are set" follows once they are.',
  announce: 'To everyone waiting, within a few minutes of the dates being saved.',
  moved: 'To everyone with a seat, within a few minutes of the dates being changed.',
  night1Tomorrow: 'The day before night one, between 24 and 3 hours ahead.',
  night1Soon: 'An hour before night one. Two hours for a VIP seat, ahead of the VIP hour.',
  night2Today: 'The morning of night two, after 8am Central.',
  night2Soon: 'An hour before night two. Two hours for a VIP seat.',
  after: 'The morning after night two, after 8am Central.',
  recordings: 'VIP seats only, within a few minutes of the recordings link being saved.'
};

const lines = ['# Agent training emails', '',
  'Generated from `functions/agent-training.js` by `node scripts/print-agent-training-emails.js`. Edit the code, not this page.', '',
  'Every email is sent only while "Send the emails" is ticked in CRM > Settings > Agent training. Sample dates and links stand in below. The disclosure is added when the person asked to talk about the team, and always on the follow-up.', ''];
for (const kind of T.EMAIL_KINDS) {
  const vip = ['vipConfirm', 'recordings'].includes(kind);
  const m = T.trainingEmail(kind, { name: 'Dana', dates, cfg, vip, talk: kind === 'confirm', nowMs });
  lines.push(`## ${m.subject}${vip ? ' (VIP)' : ''}`, '', `**When:** ${WHEN[kind]}`, '', ...m.body.split('\n').map((l) => `> ${l}`), '');
}
process.stdout.write(lines.join('\n'));
