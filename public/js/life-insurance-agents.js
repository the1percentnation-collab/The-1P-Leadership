// /life-insurance-agents: the page for agents who want to join the Aligned
// Wealth team. Its one ask is a 30-minute call, so the only script it needs
// is the calendar.
//
// The calendar URL comes from config/booking (see booking-embed.js).
// `recruitingSchedulerUrl` is optional: set it when recruiting calls have
// their own 30-minute event type. Without it the general booking page is used.

import { mountScheduler } from './booking-embed.js';

export const SCHEDULER_KEYS = ['recruitingSchedulerUrl', 'schedulerUrl'];

mountScheduler({
  frame: document.getElementById('scheduler-frame'),
  fallback: document.getElementById('scheduler-fallback'),
  keys: SCHEDULER_KEYS
});
