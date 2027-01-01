# Be the One They Call: the agent training page

`/be-the-one` invites life insurance agents to a free, two-night live training, and tells them openly that Aligned Wealth is building a team. The video script is in `docs/agent-training-video-script.md`.

## Turning it on

Everything that changes is in `public/js/agent-training-data.js`.

| To | Set |
|---|---|
| Announce dates | `night1` and `night2`, e.g. `'2027-02-02T19:00:00-06:00'`. Central is `-06:00` in winter and `-05:00` in summer |
| Show the video | `videoUrl`, an .mp4 address. Until then the page shows a photo |
| Add captions | `captionsUrl`, a .vtt file |
| Hand out the Zoom link on sign-up | `eventId`, from an event made in the portal's event manager |
| Show agent stories | `stories`, real people with written permission, no income or premium figures |

With no dates, the page says they are coming and shows no countdown. After night two it goes back to that by itself.

## What happens to a sign-up

| They choose | Tags | Board |
|---|---|---|
| A seat in the room | `Agent Training` | Not on it |
| A seat and a conversation, licensed | Adds `Recruiting`, `Recruit: Life Insurance` | Not sorted yet, at Applied |
| A seat and a conversation, not licensed | Also adds `Aligned Wealth: Recruit` | Financial Team, at Applied |

A licensed agent is left for you to sort because the Financial Team emails explain how to earn a license.

Every sign-up emails you. A request for a conversation says RECRUIT in the subject.

**Nothing emails the agent automatically.** The page promises them the dates and the Zoom link, so send both to everyone tagged `Agent Training`.

## Copy rules

No pay figures, no promised results, no company or carrier names, and the contractor disclosure stays on the page. `tests/agent-training.test.mjs` checks the ones it can.
