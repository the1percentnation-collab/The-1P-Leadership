// Be the One They Call (/be-the-one): small helpers for the page.
//
// The dates, the video, the Zoom links and the VIP switch are NOT here. They
// are set in CRM > Settings > Agent training, so the page and the emails read
// the same thing (docs/agent-training.md).

// Real results from real agents on the team, with their written permission:
// { name, quote }. The section stays hidden while this is empty. No income or
// premium figures.
export const STORIES = [];

const ZONE = 'America/Chicago';
const NIGHT_MS = 3 * 3600 * 1000;

/** { night1, night2, next } while a training is ahead or under way, else null. */
export function schedule({ night1, night2 } = {}, now = Date.now()) {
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

// The banner shows how many agents have a seat once it is a number worth
// saying. Below this it says nothing about the count.
const SEATS_WORTH_SAYING = 20;

/**
 * The lines in the scrolling banner at the top. Every one is a fact the page
 * can stand behind: the dates, how long until night one, when VIP closes,
 * and how many have a seat.
 */
export function tickerLines({ night1, night2, vipOpen, seats } = {}, now = Date.now()) {
  const s = schedule({ night1, night2 }, now);
  const count = Number(seats) >= SEATS_WORTH_SAYING ? `${Number(seats)} agents already have a seat` : '';
  if (!s) {
    return ['Next dates are being set', 'Save a free seat now and you are the first to hear them', count, 'VIP seats open when the dates are set'].filter(Boolean);
  }
  const left = s.next - now;
  const hours = Math.ceil(left / 3600000);
  const which = s.next === s.night1 ? 'one' : 'two';
  const soon = left <= 0 ? 'We are live right now'
    : hours <= 1 ? `Night ${which} starts within the hour`
      : hours < 24 ? `Night ${which} starts in ${hours} hours`
        : `Night ${which} starts in ${Math.ceil(left / 86400000)} days`;
  return [
    `Live on Zoom: ${dayLabel(s.night1)} + ${dayLabel(s.night2)}, ${timeLabel(s.night1).replace(' / ', ', ')}`,
    soon,
    vipOpen ? 'VIP seats close one hour before night one' : '',
    vipOpen ? 'Recordings come only with the VIP seat' : '',
    count,
    'Free seat: both nights, no card needed'
  ].filter(Boolean);
}

/** How to show a video link: { type: 'iframe' | 'file', src }, or null. */
export function videoEmbed(link) {
  let u;
  try { u = new URL(String(link || '')); } catch (e) { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be' || host === 'youtube.com') {
    const id = host === 'youtu.be' ? path[0] : (u.searchParams.get('v') || path[1]);
    return /^[\w-]{6,20}$/.test(id || '') ? { type: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1` } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const at = path.findIndex((p) => /^\d+$/.test(p));
    if (at < 0) return null;
    // An unlisted Vimeo video carries a second code, in the path or as ?h=.
    const hash = u.searchParams.get('h') || path[at + 1];
    return { type: 'iframe', src: `https://player.vimeo.com/video/${path[at]}${/^\w+$/.test(hash || '') ? `?h=${hash}` : ''}` };
  }
  return /\.(mp4|webm)$/i.test(u.pathname) ? { type: 'file', src: u.href } : null;
}
