# Be the One They Call: the agent training

`/be-the-one` invites life insurance agents to a two-night live training, free or as a $99 VIP seat, and says openly that Aligned Wealth is building a team. The video script is in `docs/agent-training-video-script.md`. Every email it sends is in `docs/agent-training-emails.md`.

## Running it

Everything is in **CRM > Settings > Agent training**. Nothing on the page is edited by hand.

| Field | What it does |
|---|---|
| Night 1, Night 2 | Central time. With these empty the page says "next dates announced soon" and shows no countdown. After night two the page goes back to that by itself. |
| Zoom link for both nights | In every email about the nights. |
| Zoom link for the VIP hour | A separate meeting, an hour before each night. Only VIP seats are sent it. |
| Video at the top of the page | A YouTube or Vimeo link, or a direct .mp4 link. Until then the page shows a photo. |
| Recordings, after night 2 | Save it once, after the training. Every VIP seat is emailed it within a few minutes. |
| Send the emails | The switch for every email below. Off until you tick it. |
| Sell VIP seats at $99 | Needs the dates, the VIP link and the emails on. Sales close an hour before night one. |

**Email me every message** sends you all eleven emails with sample dates, so you can read them in your own inbox before anything goes to an agent.

### In order

1. Save the dates and both Zoom links, then tick "Send the emails". Anyone who saved a seat while there were no dates is emailed the dates within a few minutes. The card tells you how many before you save.
2. Tick "Sell VIP seats" once you have the VIP meeting set up.
3. After night two, paste the recordings link and save.
4. For the next training, set new dates. People from the last one are never emailed them.

The emails need the automation clock (`docs/crm-clock.md`). The confirmation goes out the moment someone signs up; everything else waits for the clock, which runs every 5 minutes.

## The banner

The red scrolling bar at the top is built from the same settings: the dates, how long until the next night, that VIP closes an hour before night one, and how many agents have a seat (only once that is 20 or more). Nothing in it is typed by hand, so it is never out of date and never claims a seat count or a deadline that is not real. Pressing it opens the sign-up. It stops scrolling for anyone who has asked their device for less motion.

## What a person gets

| | Free seat | VIP seat |
|---|---|---|
| When they sign up | Confirmation with the dates and the Zoom link (or "dates coming" if none are set) | Same, after paying, plus the VIP link |
| Dates set or changed | The new dates | The new dates |
| Day before night 1 | Reminder | Reminder |
| Before night 1 | 1 hour ahead | 2 hours ahead, for the VIP hour |
| Morning of night 2 | Reminder | Reminder |
| Before night 2 | 1 hour ahead | 2 hours ahead |
| Morning after | Next step, and the invitation to talk about the team | Same |
| Recordings | No | When you save the link |

Each email goes once. A reminder that the clock missed is dropped rather than sent after it stopped being true. Someone who unsubscribed gets none of them; if they paid for a VIP seat, you get a task to send them the links yourself.

Changing the dates resets the reminders, so everyone is reminded for the real nights.

## What happens in the CRM

| They choose | Tags | Board |
|---|---|---|
| A free seat | `Agent Training` | Not on it |
| A VIP seat | `Agent Training`, `Agent Training VIP`, `Customer` | Not on it |
| "I would also like to talk", licensed | Adds `Recruiting`, `Recruit: Life Insurance` | Not sorted yet, at Applied |
| "I would also like to talk", not licensed | Also `Aligned Wealth: Recruit` | Financial Team, at Applied |

A licensed agent is left for you to sort because the Financial Team emails explain how to earn a license.

Every sign-up emails you. One who asked to talk says RECRUIT in the subject. A VIP purchase rings the bell like any first purchase.

## Money

The VIP seat is a one-time Stripe payment. No account is needed; the seat is matched to the email on the checkout. A free seat is saved before the payment page opens, so someone who stops there still has a seat.

All sales are final, which the page says twice. A refund given in Stripe turns the VIP seat back into a free seat; the person may still hold the VIP link from an earlier email.

## Copy rules

No pay figures, no promised results, no company or carrier names, and the contractor disclosure stays on the page and in every email that invites someone to the team. `tests/agent-training.test.mjs` checks the ones it can.

Have whoever reviews Aligned Wealth communications read the page and the emails before the emails are switched on.
