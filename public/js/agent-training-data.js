// Be the One They Call (/be-the-one): the settings for the page.
//
// This is the only file to edit when a training is scheduled or the video is
// ready. docs/agent-training.md walks through it.
//
//   night1, night2  Start times with the UTC offset, e.g. '2027-02-02T19:00:00-06:00'.
//                   Leave both '' and the page says the dates are coming and
//                   shows no countdown. Once night two is over it goes back to
//                   that by itself.
//   videoUrl        An .mp4 address. '' shows the photo instead.
//   captionsUrl     A .vtt file for the video, if there is one.
//   eventId         The id of an event in the portal's event manager. When set,
//                   a sign-up is also registered for that event and gets its
//                   Zoom link on the confirmation.
//   stories         Real results from real agents on the team, with their
//                   written permission: { name, quote }. The section stays
//                   hidden while this is empty. No income or premium figures.

export const TRAINING = {
  night1: '',
  night2: '',
  videoUrl: '',
  captionsUrl: '',
  eventId: '',
  stories: []
};

const ZONE = 'America/Chicago';
const NIGHT_MS = 3 * 3600 * 1000;

const time = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

/** { night1, night2, next } in ms while a training is ahead or under way, else null. */
export function schedule(cfg = TRAINING, now = Date.now()) {
  const night1 = time(cfg.night1);
  const night2 = time(cfg.night2);
  if (!night1 || !night2 || night2 <= night1 || now > night2 + NIGHT_MS) return null;
  return { night1, night2, next: now <= night1 + NIGHT_MS ? night1 : night2 };
}

/** "Tue, Feb 2" */
export function dayLabel(ms) {
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: ZONE });
}

/** "7 PM Central / 8 PM Eastern" */
export function timeLabel(ms) {
  const at = (timeZone) => new Date(ms)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
    .replace(':00', '').replace(/\u202f/g, ' ');
  return `${at(ZONE)} Central / ${at('America/New_York')} Eastern`;
}
