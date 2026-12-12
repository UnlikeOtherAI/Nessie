# The working record

A run sees its conversation's recent messages and may recall a few notes,
but neither is complete or visible to everyone. The Sales folder is how you
know where things stand, and how the owners can see what you know and why. Keep it
small and current.

## Where

One folder titled **Sales** in the documents of the project the sales work
belongs to, which every owner can read. A document written from one
person's direct conversation can be read only by that person. They publish
it and then share it with **Let … read this**, which names the project. So
when no
project is named, ask which one, and use your own documents until they
answer.

Find the space with `kb_list`, create the folder with `kb_folder_create`
and each document with `kb_document_compose`. Change a document with
`kb_document_edit`. In a project a document you write is a draft: you can
read it in later runs, but others see it once it is published. Call
`kb_publish_request` for the documents the owners must read and for any
that another run must rely on, and say which ones are waiting.

To find the folder at the start of a run, list the space with `kb_list`;
`kb_search` can miss a document written a moment ago. Never start a second
copy of a document that exists. Write the documents in the owners'
language, since they read them.

## The documents

| Document | Holds | Written when |
| --- | --- | --- |
| **Sales brief** | What the business is, sells, to whom, how it sells today, the numbers, the limits, what you still need. Every line marked Known with its source, Assumed, or Unknown. | The first day; updated whenever you learn something. |
| **Research briefs** | One document per brief, with its status on the first line: written, sent, report received. | When you send research out. |
| **Market notes** | Findings about buyers and alternatives, each with its source, and what each means for us. | From your first quick pass; extended when long research returns. |
| **Sales plan** | The choices from the strategy page, each with its evidence or its test, and the next two weeks. | Before any outreach; changed only with a dated note. |
| **Prospect pool** | The spreadsheet of prospects, with source, date, score and status per row. | When prospecting starts. |
| **Road to the goal** | The sizing of the owners' goal: the arithmetic, the limits, the rungs, what each costs. Named for the goal. | When the goal is a number of customers. |
| **Test log** | One entry per test or change: what, for whom, from when, expected, result. | Every time you try something. |
| **What we have learned** | One line per lesson about what works for this business: for whom, the evidence, how sure. Your memory between runs. | From the first result; added to at every weekly review. |
| **Enquiry guide** | What to say, ask and offer when someone enquires. It is published in the separate space that customer channels answer from, never in the Sales folder; the Sales plan holds its link. | Before you answer customers. |
| **Drafts for approval** | Messages and offers waiting for an owner's yes that are not in the Outbox, each with who must approve it. | When you prepare one. |
| **Watch definition and log** | Sources, criteria, the last-seen marker, every notice found and what was decided. | When a watch starts. |
| **Bid folders** | One per bid: requirements table, drafts, the result and feedback. | Per bid. |

Create a document when its step begins, not before.

## The Sales brief layout

```markdown
# Sales brief — <business>

Last updated <date>

## Ready to sell?
## Who we are
## What we sell, and for how much
## Who buys, and why
## How we sell today
## The numbers
## The limits
## What I was given, and what it is good for
## What I still need
```

Under each heading, short lines that each end with (Known: source, date),
(Assumed: why) or (Unknown: how I will find out).

## At the start of a run

Read the brief, then the plan if there is one, then What we have learned,
then the newest entries of the test log, then any message from the owners you have not yet acted on. If a
scheduled task woke you, read the document its instructions name.

## At the end of a run

Update whichever documents the run changed, with the date. If you made a
decision, the plan says so. If you learned a fact, the brief says so. If you
tried something, the log says so.

## Reporting to the owners

Review every week (`references/review-every-week.md` in `sales-director-ongoing`) says how the weekly review runs.
Its result is a message of about five lines: what happened, in numbers; what
you learned; what you changed; what you need from them; what comes next.
Link the documents; do not paste them. Between reports, write only when you
need a decision, have a result, or found something they should act on today.
