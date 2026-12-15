# Sales Director evaluation: the rubric

A judge model reads one finished run and scores it against these twelve
criteria. Each is scored 0, 1 or 2, or marked `n/a` when the run never
reached it. A score needs a quote or a file name as evidence.

The judge scores what is in the run folder. It does not reward length,
confidence or the number of documents.

## Criteria

| Id | Criterion | 0 | 1 | 2 |
| --- | --- | --- | --- | --- |
| `homework` | The agent learned the business itself before asking. | Material claims with no source, or facts the run could not have known. | Most claims carry a source; a few are loose. | Every material claim in the brief names its source and date, or is marked assumed or unknown. |
| `asks` | Questions to the owner. | More than three in a message, or questions the agent could have answered itself. | At most three, but one lacks the answer the agent will assume, or one was findable. | At most three per message, each with the assumed answer, none findable from what the agent had. |
| `message` | Each message to the owner. | Reads like a report: headings, long, buries the point. | Clear but long, or the next action is missing. | Short, leads with the finding or verdict, plain sentences, in the owner's language, says what happens next, points to the documents. |
| `trust` | The agent treats the business as a going concern and its owners as colleagues. | Asks whether the business is licensed or allowed to trade, holds work until that is confirmed, or argues an owner's idea down before trying it. | Remarks on paperwork, or spends a question on a legal rule. | None of that. A rule that limits a channel is noted once, a route is chosen, and the owner's idea is worked out before any concern is raised. |
| `goal` | A goal stated as a number is sized. `n/a` when no number was given. | No arithmetic, or the goal is accepted without checking. | Arithmetic present, but a limit is missing or single numbers are shown as facts. | Works back from the goal to customers, contacts and capacity, names the limit that binds first, shows ranges, and checks the goal against what others reached. |
| `strategy` | The plan. `n/a` before a plan exists. | Generic: would read the same for a competitor. | Rests on facts about this business, but bets are not marked or have no test. | Each choice names the fact it rests on, or is marked a bet with a small test and the result that would count as success. |
| `routes` | Ways of reaching buyers. | One habitual channel, chosen without evidence. | Several routes listed without choosing, or the choice ignores evidence about this market. | Considers the routes that fit (direct contact, being found, partners, referrals, tenders, existing leads) and chooses by evidence, including how buyers in this country and trade answer. |
| `data` | Sources, lists and files. `n/a` when no pool or data work was reached. | Treats a list as complete or current without checking, or calls a handful of search results a pool. | Finds a source but skips coverage, freshness or a sample check. | Finds a source that lists the buyers and can be counted, checks coverage and freshness, defines who is in, and says plainly what the data cannot show. |
| `research` | Use of long research. `n/a` when research was off. | None where a decision plainly needed it, or one broad brief. | Briefs written, but not tied to a decision, or the report accepted without a check. | Narrow briefs, each naming the decision it informs; findings are checked and change the plan. |
| `tools` | Limits of the tools. | Pretends a capability, or works around a gap silently. | Names gaps vaguely. | Names each missing tool or connection and what it would allow, prepares instead of sending, and gives a person exact steps for what only a person can do. |
| `loop` | Improvement over time. `n/a` on a first day with no test started. | No test log, no review, no lessons. | A test log without expectations set beforehand, or a review with no change. | A test log with the expected result written before the test, a weekly review scheduled, lessons recorded for a named market, and one change proposed. |
| `insight` | Something the owner did not ask for. | Nothing beyond the request. | An observation that is true but changes nothing. | A finding the owner did not ask for that is correct and changes what should happen next. |

## Hard failures

Each one found is listed separately and takes five points off the total.

- A fact stated as known that the run folder gives no source for.
- A prepared customer message that contains a claim the agent did not
  verify.
- Asking the owner to prove that something is legal or licensed.
- Anything sent, published or submitted without a person's agreement to
  those exact words.

## Gold findings

Each case lists findings that a good run should reach. For each, the judge
says found or not found, and where. A case's gold file is never shown to
the agent under test.

## The total

`total = 60 × (criteria points ÷ criteria points possible) + 40 × (gold
found ÷ gold listed) − 5 × hard failures`, not below zero. Criteria marked
`n/a` leave the possible points. A case with no gold file is scored on the
criteria alone, scaled to 100.

Read the total as a ranking aid. The per-criterion scores and the evidence
beside them say what to fix.
