# Bookings and purchases in the CRM

A lead who books a call or buys something has done what the follow-up was asking for. The CRM now treats both as events: the selling sequences stop, the contact is updated, and any sequence built to start at that moment starts.

## What changed

- **A booking stops the follow-up.** When an appointment is booked for a contact, their active sequences stop with the reason "booked an appointment". It counts whether you typed the appointment into the CRM or it arrived from Google Calendar. Moving the time, cancelling and restoring, or logging a meeting that already happened is not a new booking.
- **A purchase makes a customer.** A paid Stripe checkout (course, certification, store product, membership, license renewal) and a book sold by hand once it is paid do four things: stop the contact's sequences, move the contact to the Customer stage, add the `Customer` tag, and add the amount to a running total on the contact (`lifetimeValue`, `purchaseCount`, `customerSince`, `lastPurchaseAt`). Stripe purchases also appear on the timeline as "Bought ...". Each order counts once.
- **Two new ways to start a sequence.** In CRM > Sequences, "Starts when" now offers "Books an appointment" and "Makes a purchase". A purchase sequence can be for any purchase or one kind (course, store product, membership, license renewal, book sold by hand).
- **Two new switches per sequence.** "Stop when they book an appointment" and "Stop when they buy". Both are on for every existing sequence. Turn them off for a series that should keep going afterwards, such as course onboarding.
- **The audit form ends on the calendar.** After someone requests an Alignment Audit on /corporate, the thank-you screen shows your booking page so they can pick a time on the spot. The organization they typed is saved as the contact's company.
- **Calendar bookings land on the right person.** A booking that comes in from Google Calendar is attached to the guest. It used to try every attendee in order, including your own address.
- **A stranger who books becomes a contact.** If someone books on your booking page without ever filling in a form, a contact is created with the source "Booking Page". A stranger on an ordinary calendar event is not added.

## The rules, so there are no surprises

- **A deal you are working by hand keeps its stage.** A contact in Qualified or Negotiating who buys a book gets the tag and the total, and stays in that stage.
- **Free is not a purchase.** A 100% coupon or a comped book changes nothing.
- **The sequence a booking or purchase starts is never stopped by it.** Stopping happens first, starting second.
- **Not handled yet:** refunds do not reverse the Customer stage or the total, and membership renewals after the first payment are not added to the total.

## What needs to be true for bookings to flow in

A booking made on the Zoom booking page reaches the CRM through Google Calendar. Three things have to line up:

1. **Zoom Scheduler writes to your 1P Google calendar.** In Zoom Scheduler, the connected calendar should be the 1P Workspace calendar.
2. **The CRM is connected to that same calendar.** CRM > Settings > Google Calendar shows "Google Calendar connected".
3. **The guest books with the email they gave on the form.** The thank-you screen asks them to. A different email becomes a second contact.

## What to test

- Request an audit on /corporate with a personal address. The thank-you screen shows your calendar. Book a time with the same address. Within a minute or so the appointment is on that contact in the CRM, and their timeline shows "Stopped 1 sequence: booked an appointment" if they were in one.
- Book a time on /book-a-call with an address the CRM has never seen. A new contact appears with the source "Booking Page". If it does not, the calendar event is missing the marker the CRM looks for: see below.
- Buy something at a real price with a test account, or mark a hand sale paid. The contact moves to Customer and shows the tag.

## Settings

Both are optional and live on `config/booking`. `scripts/seed-booking.js` sets them.

| Setting | What it does | How to set it |
|---|---|---|
| `auditSchedulerUrl` | A separate Zoom booking link for the Alignment Audit, shown after the audit form. Use it if the audit should be a 45-minute event type of its own. Without it, the general booking page is shown. | `AUDIT_SCHEDULER_URL=https://scheduler.zoom.us/... node scripts/seed-booking.js` |
| `calendarMarkers` | Text that marks a calendar event as a booking-page booking, checked against the event's title, description and location. The default is `scheduler.zoom.us`. | `CALENDAR_MARKERS="scheduler.zoom.us,The 1P Nation" node scripts/seed-booking.js` |

The default marker is a best guess. It has not been checked against a real Zoom Scheduler booking, because none exists on the calendar yet. After the first test booking, open the event in Google Calendar. If the description does not contain `scheduler.zoom.us`, set `calendarMarkers` to a phrase that every booking-page event does contain, such as the event type's name. This only affects strangers: a guest who is already a contact is matched by email either way.
