# Aligned Wealth recruiting emails

Outreach for licensed agents and advisors found with
`find_leads.py --field financial --licensed-only`. Two versions of the first
email, one follow-up, then stop.

**Status: not yet approved by compliance.** Aligned Wealth offers securities,
so these go to the broker-dealer's compliance team before the first send.
Send all three in one request. Add the disclosure footer they give you to the
signature, and record the approval date here.

## Who gets which version

| CRM tag | Version |
|---|---|
| `licensed:life` only | A |
| `licensed:securities` (with or without `licensed:life`) | B |

Import recruits with the tag `aw-recruit` so they never mix with One Percent
prospects.

## Email 1, Version A: life-licensed agents

Subject: `A question about where you're headed, {FirstName}`

```
Hi {FirstName},

I came across your profile on the {Company} site and saw you're licensed in life and health.

I'm Anthony Brown, and I lead Aligned Wealth here in Oklahoma City. We help families plan with clarity, not pressure, and I'm building a small team of licensed professionals to do that work with me.

Here is what joining looks like:

- A full product shelf. Life, annuities and securities, so you can serve the whole client instead of referring pieces away.
- Training that continues after day one. Product, planning and leadership.
- Leads to work, so your week isn't built on cold calls.
- A path to build and lead your own team when you're ready.

I'm not asking you to leave anything today. I'm asking one question: is where you are now taking you where you want to go?

If you're not sure, I'd welcome a 20-minute conversation. No pitch. Just a clear look at what we're building and whether it fits.

Would a short call next week be worth it?

Anthony Brown
Aligned Wealth
{Phone}
{Mailing address}
```

## Email 1, Version B: securities-licensed reps

Same as Version A with two changes.

First line:

```
I came across your profile on the {Company} site and saw you hold your {Series 6 / Series 7} registration.
```

First bullet:

```
- Room to use both licenses. Securities alongside life and annuities, so your registration works for the whole client relationship.
```

## Email 2: follow-up

Send 5 business days after Email 1, only if there is no reply.

Subject: `Re: A question about where you're headed, {FirstName}`

```
Hi {FirstName},

Following up once, then I'll leave it with you.

Most licensed people I talk with aren't unhappy. They've just stopped growing where they are. If that sounds familiar, the 20 minutes is still open.

If the timing is wrong, no reply needed. I wish you well either way.

Anthony
```

Stop after two emails.

## Rules for every send

- **No income claims.** Nothing about earnings, commissions or what others
  make, in the email or in a reply, until compliance has approved the wording.
- **Verify the license first.** The tag reflects the firm's own website.
  Confirm each person on the Oklahoma Insurance Department lookup or FINRA
  BrokerCheck before their email goes out.
- **One at a time.** Send from the CRM as individual emails, 20 to 40 a day,
  from the secondary sending domain. Every email carries the mailing address
  and the unsubscribe link.
- **Fill every placeholder.** `{Company}` and the license line come from the
  CSV's Company and Licenses columns. An email that goes out with a brace in
  it is worse than no email.

## Lines compliance may ask about

| Line | Likely question |
|---|---|
| "Leads to work" | How leads are provided and whether there is a cost. |
| "A full product shelf" | Whether the broker-dealer must be named or a disclosure added. |
| Signature | The firm's required disclosure footer. |
