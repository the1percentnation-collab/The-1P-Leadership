# Click tracking

Google Analytics is told which button or link a visitor pressed, and on which page. The code is one file, `public/js/click-tracking.js`. Every public page gets it through `public/js/attribution.js`, which they all load, so no page needs a tag of its own.

## What Analytics receives

One event, `button_click`, with:

| Parameter | What it holds | Example |
| --- | --- | --- |
| `button_text` | The label on the button or link | `Book a Call` |
| `button_area` | Where on the page it sits: `nav`, `footer`, `popup`, a section's id, or `main` | `hero` |
| `click_type` | `link`, `button`, `submit`, `email` or `phone` | `link` |
| `link_url` | Where a link leads inside the site | `/book-a-call` |
| `button_id` | The element's id, when it has one | `burger` |

The page the click happened on needs no parameter. Analytics records the page address with every event.

## What is not sent

- **Links that leave the site, and links to files.** Enhanced measurement in Analytics counts those as `click` and `file_download`. Sending them here too would count them twice.
- **Member and admin pages.** The CRM, dashboards, sequences, admin and the other signed-in pages do not load the file, and `PRIVATE_PAGES` in the file is a second lock.
- **Anything a visitor typed.** Only the label the page shows on a button or link is read. A field's value is never read. The signed-in name chip is reported as `Account menu`, and a press inside a chat conversation as `Chat message`, with no label, link or id. An email address or a number of seven digits or more inside a label is blanked. Links keep only the tags that name a thing (`book`, `program`, `course`, `role`, `source`); every other tag is dropped.
- **Visitors who declined cookies** on the consent banner.
- **The cookie banner's own buttons**, and anything inside an element marked `data-click-off`.

## What it cannot see

- **The Zoom scheduler on `/book-a-call`.** It is another site's page inside a frame, so a picked time or a finished booking is not visible to this code. What is counted is every press on a link that leads to `/book-a-call`, and the page view of that page.
- **Pages without the Analytics tag** (`/class`, `/matrix`, `/privacy`, `/terms`): the file loads there, finds no tag, and sends nothing.

## Seeing the names in reports

Analytics counts the event as soon as this is live. To see the label and the area as columns, each parameter has to be registered once in Analytics: Admin, then Custom definitions, then Create custom dimension, scope Event.

| Dimension name | Event parameter |
| --- | --- |
| Button text | `button_text` |
| Button area | `button_area` |
| Click type | `click_type` |
| Button ID | `button_id` |

A dimension shows data from the day it is registered, not for earlier days. `link_url` is a parameter Analytics already has a "Link URL" dimension for; if that column stays empty for `button_click`, register `link_url` the same way.

## Naming a button by hand

- `data-click-name="Hero video play"` on a button or link replaces its label in reports.
- `data-click-area="founder-story"` on any wrapper names the region for everything inside it.
- `data-click-off` on any wrapper keeps everything inside it out of Analytics.

## Trying it without sending anything

Open any public page with `?clicktest=1` on the end of the address. A small panel in the bottom left lists what each click would send, and stays on from page to page in that tab. While the panel is on, nothing reaches Analytics. `?clicktest=0`, or closing the tab, turns it off.

## Tests

`node tests/click-tracking.test.mjs`
