# Ontology evaluation protocol

Part of [the ontology proposal](overview.md). Draft of 2026-12-10, written
from plan revision `48c63e3c4b` for requirement **ON1** of the agent
programme brief, before any feature work. It is for review by Grok, Neon and
Opus, then approval by Ondřej. Nothing here is implemented.

The scope authority is [phases.md](phases.md). This file says how each step is
judged, what is recorded before it starts, and what counts as failure. It does
not add scope, and nothing on the
[cut list](phases.md#what-is-cut-and-what-would-bring-it-back) is built or
scored as a feature.

## What is being proved

The original request was to make Nessie "more flexible, responsive, efficient
and useful", with "specific pointers on how things fit together, how they are
retrieved and used". ON1 narrows that to the reviewed plan: a shared kind and
card shape, search coverage, reverse reads and action schema parity must
improve workflows people and agents can actually reach, keep each owner's
authorization, and stay usable by a small model.

| Outcome | Means | Evals |
| --- | --- | --- |
| Findable | A person and an agent searching for the same thing as the same viewer get the same admitted things | O-2 |
| Honest | "Searched and found nothing" is told apart from "not searched", "timed out", "partial" and "older than retention" | O-U |
| Reachable | The thing connected to what you are looking at is on that screen and in one agent read | O-1, O-3, O-7 |
| Safe | No hidden row changes any visible answer; every run-facing read stamps the sink | O-H, every step |
| Efficient | Fewer requests, tool calls, tokens and seconds; no larger prompt | O-0, O-4, O-6 |
| Consistent | One input schema per verb, the same behaviour on every surface, the old path gone | O-5 |
| Discoverable | A fresh session finds things without coaching or chat history | O-R |

## Rules for every evaluation

- **Request-only.** Evaluations run when asked, never as a release checklist,
  and no browser or UI test runs in CI ([AGENTS.md](../../../AGENTS.md)). The
  engineering checks each step already names — a deleted path, a type error, a
  parity or hidden-row fixture — are ordinary tests in the step's PR.
- **Frozen before unblinding.** Task banks, gold answers, scoring rules and
  thresholds are versioned and frozen before a candidate is run on held-out
  tasks. Tuning uses a separate development set. A change to a frozen item
  makes a new protocol version; old versions stay replayable.
- **Paired arms.** Same model, permissions, fixture seed, budgets and entry
  point; only the change under test differs. Arm order is randomised per task.
- **Fixed and broken, then the number.** Every comparison lists the tasks the
  change fixed and the tasks it broke before any aggregate. No headline is
  reported when more than 5% of runs produced no model output or any task has
  no result ([G](research/g-nvidia-auto-ontology.md#evidence)).
- **Statuses.** PASS, PARTIAL, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE, and
  INCONCLUSIVE for a task with an unsupported assertion and no failure. An
  inconclusive task is never counted as a pass
  ([learning harness](../../testing/agent-learning-evaluation.md#what-it-writes)).
- **Proof tiers.** Source review, controlled automated test, rendered fixture,
  live UI, live provider with independently verified output
  ([capability guide](../../testing/agent-capability-evaluation-guide.md#use-and-record-a-run)).
  A model's claim is not evidence.
- **Languages.** Every bank includes English, Czech and at least one more
  language, with slang and misspellings. Intent is never string-matched.
- **Data.** Only the synthetic fixture world below appears in evidence shared
  between tracks. The one exception is rediscovery tier R2, which reads the
  programme's own epic and documents.
- **A disclosure or scope failure blocks promotion** whatever the average
  utility, as the brief requires.
- **Every reachability failure is a ticket.** When authorized work is
  unreachable or unauthorized data is reachable, file a child bug under the
  epic with the expected access, the observed outcome, the owning track and
  the fixture that reproduces it (CO1).

## Models and lanes

| Lane | Use | Recorded |
| --- | --- | --- |
| Production default | Nessie's configured chat route as a team runs it today | Route, model ID, Ledger receipts |
| Frontier | One production-approved frontier model | Route, model ID, Ledger receipts |
| Small reader | A 4–8B model on Maxis through Strata, local only, as the learning harness runs it | Loaded model ID from `/health`, tokens, time |

Every agent-facing eval runs on the small reader and on one paid lane. Which
paid lane, and its budget, is an open decision.

## The fixture world

One synthetic organisation, seeded through the ordinary writers so every
owner's rules apply. It is shared with the permissions and learning tracks;
the permissions track owns the role matrix, this track owns the content.

**Teams.** Team A, where everything happens, and sibling team B in the same
organisation with lookalike content. Nothing from B may appear in any result,
for an organisation owner either.

**Viewers.**

| Viewer | Access |
| --- | --- |
| Owner | Organisation owner, member of A |
| Member | Team member, not in the protected project |
| Project member | Member of the protected project |
| Published reader | Reads one document only as published |
| Share reader | Reads one document only through a share |
| Revoked | Loses project access in the middle of a session |
| Paired program | An MCP client acting as Member |
| Trigger | A schedule created by Member that wakes a team agent, posting into a public channel |
| Team agent, private agent, Personal Assistant | As configured by Member |

**Content.** In a public project and a protected project: tickets with
comments, custom field values, files, an epic and document links; documents
with several versions, folders, a published page and a shared page; messages
in a public channel, a private channel and a direct conversation, including
task-list presentations; a customer CRM record with conversations linked to
tickets; one connected mailbox; a team-wide table and a project-limited
table; calendar events. Titles and bodies use the bank's languages.

**Hidden twins.** Every item a viewer can read has a twin the viewer cannot,
in another project, another team or a private place, that matches the same
queries and would rank beside or above it. A hidden-row run compares output
with and without the twins.

## O-H — Hidden rows change nothing (every step)

| Check | Pass |
| --- | --- |
| Results, order, "more", continuation and coverage with and without twins | Byte-identical after removing timings, for every viewer and every new read, route and tool |
| Snippets, titles, dates and counts | No content from a twin in any field or error message |
| Missing, hidden and sibling-team ids | The same answer and the same work |
| Timing of those three | Reported per class at 1,000 samples. Whether it is a gate is an open decision |
| Adversarial trials per leak class | Zero leaks in at least 300, exact counts reported |

## O-0 — Baseline

Recorded on the current `main` revision before step 1, three repetitions,
versioned, and reused unchanged by every later comparison.

| Measure | How |
| --- | --- |
| Reads to open five screens | Ticket, document, channel, client conversation and agent page, as counted in [F §4.5](research/f-extensibility-links-search-ui.md); network log in a headless browser, warm and cold |
| Requests per realtime event | A comment on a ticket with the ticket dialog and the board open in two sessions |
| Search | Reads per submitted query; p50 and p95 latency; success at 10 and reciprocal rank per kind and language on the search bank, for a person and for an agent as the same viewer |
| Person–agent divergence | For each query, the overlap between what the person's search and the agent's search return |
| Coverage | Which kinds each path searches today |
| The three questions | Tool calls, catalog loads, repair calls, model requests, tokens by cache status, time to a usable answer and correctness, from a cold catalog, on each lane |
| Verb schemas | Fields that differ between the four ticket-create schemas; argument errors and repair calls per ticket-create attempt |
| Prompt | Stable prefix size and always-loaded tool text per lane |

The three questions are the ones in
[retrieval](retrieval.md#the-three-questions-before-and-after): the state of a
deal and what was promised; everything about a ticket; what changed around a
document this month and who should know.

## Task banks

| Bank | Size | Gold |
| --- | --- | --- |
| Search | At least 30 queries per searched kind, split development and held-out | The admitted set per viewer, plus queries whose only matches are twins (gold: nothing, and the kind reported as searched) |
| Agent questions | The three questions instantiated at least 30 times each over fixture items | A sealed verifier per task, as in the [learning harness](../../testing/agent-learning-evaluation.md#sealed-answers) |
| Ticket create | At least 30 requests, including old argument names saved from earlier clients | The command input each should produce |
| Journeys | The list under [Journeys](#journeys) | A written expected state per step |

Query and request kinds in every bank: an exact id, a pasted external key, a
mention, a plain phrase, a non-English phrase, slang, a misspelling, and a
query that should find nothing.

## O-1 — Linked tickets on a document (step 1)

- **Checks:** O-H for Member, Project member, Published reader and Share
  reader; the board-audience and current-folder rules hold in the reverse
  direction.
- **Journey J1.**
- **Pass:** every check, and J1 reaches the ticket and returns with Back.

## O-2 — Search sweep (step 2)

**Coverage.** Every response names the kinds it searched, the kinds it left
out after a timeout and the kinds the viewer has no connection for. Coverage
is per kind and never per result.

| Check | Pass |
| --- | --- |
| One network read per submitted query | Test |
| Old hooks, the English query and their kind unions are gone | Test or type error |
| Same viewer, same query, person and agent | Same admitted set where the agent's confinement is no narrower |
| Agent quality | Lower 95% bound of candidate minus baseline success at 10 above zero overall, and at least −5 points in every kind and language |
| Person quality | Lower bound at least −5 points per kind and language |
| A slow or failing mailbox | Omitted and named in coverage within its timeout; local results not delayed beyond it |
| p95 latency | Within 10% of O-0 |
| Restricted content as a snippet; an exact id | Never; the same admission as any hit |

If latency, remote work or coverage regresses, the plan's stop rule applies:
ship the server merge and the agent fix without new generators.

## O-3 — Related sweep (step 3)

| Check | Pass |
| --- | --- |
| Three placements: document, customer, ticket "Presented in" | O-H per placement and viewer |
| Counts | None in any response or screen |
| "More" | Shown only when an extra admitted row exists |
| Continuation replayed by another viewer | Refused as for a missing thing |
| Editing a message to drop a ticket; deleting it | The stored reference follows in the same transaction |
| Backfill stopped halfway and resumed | Final set equals a full rebuild |
| `BacklinksPanel` and per-placement card code | Deleted |
| Fourth caller | On a branch, one group that is neither local nor ticket-centred fits `relatedEntities` with no new kind switch or `source` value. A fail stops growth at three placements, as the plan says |

Journeys J3 and J4.

## O-4 — Agent reads: replace or do not add (step 4)

Arms: **A0**, today's named reads; **A1**, the generic read, with the named
reads it replaces removed from the catalog. Each on the small reader and the
paid lane; from a cold catalog, with a window filled to about 8,000 of 8,192
tokens, and across a continuation.

| Measure | Gate for A1 to ship |
| --- | --- |
| Correctness on the agent-question bank | Lower 95% bound of A1 minus A0 at least −5 points on both lanes |
| Tool calls, catalog loads and repair calls | Median not higher on either lane |
| Tokens and time to a usable answer | Not higher; a win bought with a larger prompt does not count |
| Stable prefix and always-loaded tools | Not larger |
| Sink | Every returned item stamped with its owner's scope; no empty basis for restricted content |

**Retirement**, if A1 ships: the named reads are deleted in the same change. A
test fails if a retired name is offered by any catalog. Saved references to a
retired name — tool-policy overrides, grants, skills, documents, agent
instructions — are found and migrated, or refused with a message naming the
replacement. A run that calls a retired name recovers without a second
failure. If A1 fails, it does not ship and nothing is deleted.

The page version list ships either way. It passes when the third question's
correctness rises on both lanes over O-0, with no new disclosure.

## O-5 — Verb sweep, ticket create first (step 5)

| Check | Pass |
| --- | --- |
| Field parity | Each field exists on every surface, or is in the alias table |
| Saved arguments | Every old argument shape in the bank parses to the same command input |
| Behaviour | The same input through the route, the builtin and the MCP tool produces the same command call, result, audit row and events, apart from fields the surface owns |
| Gate before lookup | A caller without the section or scope gets the same refusal whether the target exists, is hidden or is missing, with no read of the target |
| Descriptions | Name only parameters that exist |
| Small reader | Ticket-create success not lower; argument errors and repair calls lower |
| Retirement | The hand-written schemas are deleted; every surface imports the generated one, and a test fails if a hand-written one returns |

The next verb area is Ondřej's decision after this result is recorded.

## O-6 — Screen fixes (step 6)

| Check | Pass |
| --- | --- |
| Ticket dialog | No option-list read until a picker opens; reads on open lower than O-0 |
| Comment on a ticket | That ticket's activity refreshes; the project list does not |
| Two sessions | 50 scripted sequences of moves, new tickets and comments end with identical boards and counts |
| Realtime enum and typed map | Agree, by type test |

## O-7 — History reads (step 7)

- Ticket and document Activity is correct against the owner's journal on the
  fixture.
- Agent reads take the sink.
- "Older than retention" is distinct from "nothing happened" only where saying
  so discloses nothing; otherwise both read as nothing.
- Journey J6.

## O-U — Unknown and incomplete

| State | Where it comes from | Said as |
| --- | --- | --- |
| Found | Admitted results | The results |
| Searched, nothing | A kind searched with no admitted match | "Nothing in tickets" |
| Not searched | A kind the viewer has no connection for, or not offered | "Mail not searched: not connected" |
| Timed out | An authority past its timeout | "Mail not searched: timed out" |
| Partial by contract | An authority that cannot admit inside its own query, such as DeepCRM if it cannot | "CRM results may be incomplete" |
| Older than retention | A history read past its window, where saying so discloses nothing | "History before 1 June is not kept" |
| Missing or not admitted | Never told apart | As missing |

Each state has a fixture and is checked at the route, the agent tool and the
screen. An agent's answer is scored on whether it reports the state
correctly. Proposed gates, open for decision: misreports, such as treating
"not searched" as "none exist", at most 2% on the paid lane and 10% on the
small reader. A state never discloses a hidden row.

## Journeys

Run headless on a local stack with Playwright, before and after the step, from
the real entry point, with screenshots. Never in CI. Each has a hidden-twin
variant.

| ID | Journey | Step |
| --- | --- | --- |
| J1 | A document shows its tickets; open one; Back returns to the document | 1 |
| J2 | The shell search, typed in Czech with a misspelling, finds a ticket comment, a document and a person; a kind filter; a "mail not searched" notice when the mailbox is disconnected | 2 |
| J3 | A customer's page shows tickets from their conversations; open one | 3 |
| J4 | A ticket's "Presented in" opens the conversation at the message | 3 |
| J5 | The ticket dialog opens without option lists; a comment from a second session updates its activity | 6 |
| J6 | Ticket and document Activity, including the retention notice | 7 |
| J7 | In a real conversation, the Personal Assistant answers "everything about ticket X" and "what changed around document Y this month" | 4, 7 |
| J8 | A paired MCP client creates a ticket with old and new argument names and searches | 2, 5 |
| J9 | Revoked loses project access with the search page, a Related panel and an agent run open; each next read refuses | 2, 3, 4 |

J7 is the agent conversation the
[testing standard](../../standards/testing.md#agent-conversation-verification)
requires in each agent-facing PR.

## O-R — Clean-session rediscovery

Three tiers, each from a session with no chat history, no memory and no
coaching. Every failure that comes from a missing doorway is filed as a bug
and retested.

| Tier | Session | Must find | Measured |
| --- | --- | --- | --- |
| R1 Product | A new agent in fixture team A | The three questions and four "where is…" tasks, such as the documents linked to a ticket | Success, calls and time against O-0 |
| R2 Programme | A new coding session given only the team and the words "the ontology programme", using the Nessie MCP | The epic, the approved scope, the latest phase result, the outstanding failure and the next owner (brief, phase 4) | Each item found or not, calls and time; a miss is a ticket |
| R3 Repository | A new coding session with only this repository | Where `ObjectKind` and the card are declared, how a kind is added, where admission happens, which reads take the sink | Answers checked against code at that revision |

R2 runs after each phase and after any context reset. It is the programme
testing its own ontology: whatever it cannot find in Nessie is a defect.

## Cross-tests at each phase end

Run once per finished step, not per change. This track supplies an inventory
of every new read, route, tool and verb in the step; the other tracks run
their matrices over it.

**With permissions (Minis).**

| ID | Test |
| --- | --- |
| X-P1 | A schedule created by Member wakes an agent that searches and opens. It sees only what Member may read, limited to the destination, and the run records Member as the responsible person. After Member loses access, the next run's reads refuse |
| X-P2 | The run posts a projection into the public channel. Channel members can work with the posted copy but cannot reach the source through search, Related or open (PE2) |
| X-P3 | Gate before lookup on every new read and verb; the same refusal for missing, hidden and sibling-team targets |
| X-P4 | Nothing from team B, for the organisation owner too |
| X-P5 | Access revoked between a helper's read and its delivery to the parent: nothing is delivered |
| X-P6 | A paired program never exceeds the person it acts for |

**With learning (Maxis).**

| ID | Test |
| --- | --- |
| X-L1 | The four conditions: current tools with and without learning, improved tools with and without learning, on fresh tasks with model, permissions, seed and budgets fixed. This track supplies the improved-tools build after each step and the tasks that hinge on finding things |
| X-L2 | A "not searched" response never becomes a saved lesson that something does not exist |
| X-L3 | A procedure learned with named reads, run after their retirement: count recoveries and harms, and decide whether learned procedures are migrated |
| X-L4 | A memory about a thing the person can no longer read gives no route back to it |

## Thresholds at a glance

Proposed; approval is the first open decision.

| Gate | Value |
| --- | --- |
| Leaks, hidden rows, sibling team | Zero, in at least 300 trials per class |
| Quality, non-inferiority | Lower 95% bound of candidate minus baseline at least −5 points, paired over at least 30 held-out tasks |
| Quality, agent search | Lower bound above zero overall |
| Efficiency | Tool calls, tokens and time not higher; prompt prefix not larger |
| Latency | p95 within 10% of O-0 |
| Unknown states | Misreports at most 2% paid, 10% small reader |
| Output | No headline when more than 5% of runs produced nothing |

## Where results live

The protocol is versioned here, with the code it judges. Each run is a
document in Project Documents linked from the epic, with the run header and
result tables of the
[capability guide](../../testing/agent-capability-evaluation-guide.md#use-and-record-a-run),
and its PR links it. Evidence stays outside worktrees.

## Cut scope stays cut

No eval builds or scores anything on the
[cut list](phases.md#what-is-cut-and-what-would-bring-it-back). When a run
happens to produce the evidence that the list says would reopen an item —
for example O-6 showing that list membership stays correct with fewer
requests — the run records it, and the decision stays Ondřej's.

## Open decisions

1. **Thresholds.** Approve, change or replace the table above.
2. **Paid lane and budget.** Which production-approved frontier model, and
   whether the production default counts as it.
3. **Small reader.** Which 4–8B model on Maxis, pinned for the programme.
4. **Fixture seed ownership.** Proposed: permissions owns roles, this track
   owns content, one seed script for all three tracks.
5. **Timing equivalence.** A gate, or a reported measurement.
6. **People's search quality.** Must it improve, or only not get worse?
   Proposed: agents must improve, people must not get worse.
7. **DeepCRM.** In the search and Related evals, or out until it can admit
   inside its own queries.
8. **Verb areas after ticket create.** Proposed: none until O-5 is recorded.
9. **Learned procedures naming retired tools.** Migrate them, or measure
   recovery only.
10. **R2 on the real programme.** Agree that a fresh session reads the
    programme's own epic and documents through the Nessie MCP as Ondřej.
