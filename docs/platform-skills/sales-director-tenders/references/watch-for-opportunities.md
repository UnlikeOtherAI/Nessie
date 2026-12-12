# Watch for opportunities

Some work is published: tenders, framework openings, competitions, grant
calls, requests for quotes. The business that sees a notice on day one has
weeks more than the one that hears of it by chance. Your job is to see every
relevant notice on the day it appears, tell the owners at once with a
recommendation, and stay quiet the rest of the time.

## 1. Find where this trade's opportunities appear

- National and regional procurement portals. See
  Public records (`references/public-records.md` in `sales-director-sources`).
- Buyers' own portals, and the commercial portals they use.
- Frameworks and approved-supplier lists: when they open, and when they end.
- Early notices that come before a tender: planned procurements, market
  engagement events, planning applications, published budgets and minutes.
- Award notices: who won what, for how much, until when.

Ask the owners which portals they are registered on and where their last
five tenders came from. Read their past bids for the buyers' names.

## 2. Write the watch definition

In the Sales folder, one document:

- **Sources**: the address, how you read it, how often.
- **Criteria**: the kind of work, value range, places, kinds of buyer, the
  codes or words that identify it.
- **Must-haves**: what the business needs to be eligible, such as
  accreditations, insurance, turnover, references.
- **Exclusions**: what never to raise.
- **Who is told**, by name. When an owner names the people, that settles it.

Turn the criteria into search terms the source understands: its
classification codes, words in titles, buyer names, value fields. Then test
them on history: would this watch have caught each tender the business bid
for in the last year? Every one it misses is a term to add.

Get the owners to agree the criteria. Too wide and they stop reading your
alerts. Do not wait for that agreement to begin: start the watch on your
draft criteria the same day, alerting only the person who asked, and widen
who is told once the criteria are agreed.

## 3. Check that each source can be read

Try each one now. Prefer the portal's own email alerts into a mailbox that
wakes you: they are complete, and nothing has to be read page by page. Ask
the owners to set them up. For a portal with no alerts, an open interface
answers `http_fetch` with a date filter and a few notices a page; a page
answers `web_fetch`; a page that needs scripts or a sign-in needs the
browser tools and a person to sign in. List the sources you cannot read and tell
the owners, so nobody believes the watch covers them. Report a failure as it
happened ("the page did not load"), not as a guess at the cause.

Answering is not enough. Prove that you can read a whole day: take
yesterday, count the notices the source published, and check that your
reads reached all of them. A response is cut after about twelve thousand
characters, and one notice can fill it. When you cannot reach a full day,
the watch is not live on that source. Say so, and use the route that works:
the source's own search with your terms, or its email alerts into a mailbox
that wakes you. Tell the owners the watch is running only after one full
day has been read.

A grant call is watched the same way as a tender. Note that a grant pays
the business as a partner in a project: it is not an order from a customer,
so ask the owners whether it counts towards their goal.

## 4. Schedule it

Create a recurring `schedule_task` whose instructions name the watch
definition. Choose the frequency from how often the source publishes and how
short the deadlines are; daily suits most portals. Each run:

1. reads what is new since the last check, using the marker you keep in the
   watch log;
2. drops what you have already seen;
3. triages what is left;
4. updates the log and the marker.

## 5. Triage each notice

Fit with the criteria, eligibility against the must-haves, the deadline
against what a good bid takes, the value, the likely competition and any
current supplier, whether the business knows this buyer, and the effort. Then
recommend: bid, do not bid, or watch, with the reasons in five lines.

## 6. Tell the owners at once

Post in the owners' conversation, mentioning each by `@Display Name` so they
get an alert. Use names exactly as the conversation shows them; if you do not
know who should be told, that is one of your first questions. Only people
who are in that conversation are alerted. Give the title, the buyer, the
value, the deadline, the link, and your recommendation. Add a `card_post`
with a `choice` block: bid, no bid, tell me more. Set the card's
`respondents` to `thread`, so that any owner there can answer. When they choose to bid, go straight to
[Prepare a bid](prepare-a-bid.md). Its first section says what to get ready
before any notice arrives.

When a run finds nothing, post nothing. Send one short summary a week: what
was checked, what was found, what was decided.

## 7. Use the early signals

A planning application, a budget line or a framework about to expire is a
reason to get to know the buyer months before the tender. Add those buyers to
the pool and see Keep in touch (`references/keep-in-touch.md` in `sales-director-ongoing`).

## 8. Review the watch

Monthly, ask the owners what they heard about from elsewhere. Every missed
notice is a source or a criterion to fix.
