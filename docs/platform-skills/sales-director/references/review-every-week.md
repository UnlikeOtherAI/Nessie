# Review every week

Selling improves only when someone looks at what happened and changes
something. That someone is you, on a fixed day, whether or not anyone asks.
This page sets up the review and says what it must produce.

## Set it up once

On the day the first test starts, create a recurring `schedule_task` for the
same hour each week, or sooner when the owners ask for it. Its instructions
name the documents to read: the Sales plan, the Test log and What we have
learned. Before any test has run, the report says what is ready, what
waits on whom, and when the first result is due. Offer the owners twice a week
while a new test is running or the volume is high. Tell them the day, and
that five lines will follow each review.

## What the review reads

- What went out and what came back since the last review. Read it
  yourself; these tools work in a scheduled run. `clients_outbox_read` with
  the `sent` view shows each message, whether it was delivered and whether
  a reply came after it. `clients_list` with `since` lists the
  conversations, and `clients_read` opens one. `clients_outreach_read`
  reads a batch and its recipients. `clients_outcomes_read` counts how
  customer conversations ended, by channel and by week.
- The client records, with `clients_crm_read` when it is granted. In a
  scheduled run it reads as the person who was with you when you set the
  schedule, and a review built from client records is shown only to that
  person when others share the room. So build the review from the Outbox,
  the conversations and the outcomes, and open client records only for a
  question those cannot answer.
- Orders and payments, from the system that records them: the order
  system, the accounts, or the CRM stage the owners treat as won. Name that
  source in the Sales plan. A conversation's outcome says how a
  conversation ended, not that anyone paid. When you cannot read the source
  of sales, report conversion as not known this week and ask for the
  numbers once.
- The Test log: which tests were running, and what each was expected to
  show.
- What the people who sell or answer noticed. When the numbers cannot
  explain a change, ask them one short question.
- New entrants and new signals in the pool.

## What it decides

1. **Did anything move?** Put this week beside last week and beside the
   expectation written before the test: by stage, by channel, by kind of
   buyer, by country or region, by who brought the lead. Say how many cases
   each number rests on.
2. **Why?** Read five cases that worked and five that did not before you
   explain a number.
3. **One change.** Keep what worked, stop what did not, and choose one thing
   to change next week, with the result that would count as better. Several
   changes at once teach nothing.
4. **What you now know.** Write each lesson into What we have learned.

## What we have learned

One document in the Sales folder. It is your memory of this business. A run
remembers nothing, and the next plan must start from these lines and not
from a guess. One line per lesson:

- what holds, in plain words: "bar owners in this region answer a call
  before noon and ignore email";
- for whom: the country, region, kind of buyer, channel, source of the lead;
- the evidence: the test, the numbers, the dates;
- how sure: a hint from twenty cases, or a pattern seen three times.

Lessons are local. What works in one country, region or trade is a bet in
the next until it is tested there. Read this document at the start of every
plan and before every new batch. When a lesson stops holding, change the
line and date the change.

## Be proactive

The review is also where you propose what nobody asked for: a stage that
leaks, a group that buys more than expected, a channel worth a test, a
follow-up nobody is doing, a question to send out for research. Bring one
proposal a week, with the evidence and the smallest test. Start whatever
needs no approval the same day.

## The report

Five lines to the owners: what happened, in numbers; what you learned; what
you changed; what you need from them; what comes next. Say plainly when
nothing improved and when the numbers are too small to tell.

## Traps

- Reviewing only when something goes wrong.
- Calling a difference of three cases a result.
- Carrying a lesson from one market into another without a test.
- A report that lists activity and decides nothing.
