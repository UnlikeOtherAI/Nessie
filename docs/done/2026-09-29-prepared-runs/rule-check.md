> Historical September proposal, archived on 2026-10-12. This is not a delivery record or an implementation contract. The [rebased plan](../../plans/2026-09-29-prepared-runs/overview.md) records current ownership, remaining goals and delivery order.

# The rule check

An agent gives `rule_check` resources and rules. The tool answers, per rule,
whether the resources break it, how sure Jev is, and where. It fixes nothing,
decides nothing and grants nothing: it is **advisory everywhere**. A builtin
like any other — in the catalog by its category, loaded through
`tool_catalog`, authorized on every call, recorded as a tool call, read by
the model that called it — and the first curated skill teaches an agent when
to reach for it.

## Why Jev, and why a tool

"Does this part break this rule?" is a closed question over given text,
answered with a probability in a third of a second for a thirtieth of a cent
— the shape every Jev gate in Nessie exists for. A tool rather than a hidden
gate because a check is useful only when the agent acts on it, and because a
person must be able to see it happened: a tool call has a row in the thought
process.

## Where it plugs in

- A `BuiltinToolDefinition` in `packages/runtime/src/builtin-check-tools.ts`,
  `safe: true`, in a new `TOOL_CATEGORIES` entry `checks` ("Check a draft,
  document, ticket result, diff or spreadsheet range against written rules
  before handing it over. A verdict informs; it approves nothing.").
- A handler in `worker/src/run/pa-tools/rule-check.ts`, reading resources
  through the same handler functions the read tools use.
- Jev through `jevLane` on `BuiltinToolRuntimeContext`, with `component:
  'rule-checks'` ([decisions.md](decisions.md)).
- The organisation's registry row upserted like every builtin's
  (`worker/src/run/execute/tool-registry.ts:12-60`), so an owner can switch
  it off for the organisation and the Access tab offers it per agent.

## The interface

```ts
rule_check({ resources: Resource[]  /* 1..10 */, rules: RuleSource, minimum?: number /* 0.6..0.99, default 0.8 */ })
```

**Resources**, each read through the gate its read tool uses and entered into
the consumed-source sink before a byte reaches Jev:

| `kind` | Read through | Units for evidence |
| --- | --- | --- |
| `text` | nothing; the agent's own words | paragraphs |
| `page` (`pageId`, `versionId?`) | `kb_page_read`'s gates (`knowledge-page-gate.ts`) | headed sections, then paragraphs |
| `page_diff` (`pageId`, `fromVersionId`, `toVersionId`) | `kb_page_diff` (`document-triggers.md:299-300`) | hunks |
| `ticket` (`taskId`) | `ticket_read`'s gate (`pa-tools/tickets.ts:110-138`) plus `ticket_comment_list` | title, Purpose, Detail's sections, each comment |
| `attachment` (`attachmentId`) | `attachment_read` (text-like files only) | pages or paragraphs |
| `spreadsheet` (`pageId`, `range`) | `sheet_read_range` (10,000-cell cap) | rows |

Two more kinds wait for their reads: `session_diff` (a coding session's diff —
`coding_session_review` returns a 60-line `--stat` today,
`executor/src/coding-session/review.ts:148`) and `mail_draft` (no draft read
exists; the agent checks its text as `text`). A resource the caller may not
read fails that resource with the read tool's own sentence and the check runs
over the rest; a check with no readable resource is `unavailable: 'no_resource'`.

**Rules** (`RuleSource`, at least one field): `text` (one per line or list
item), `pageId` (a Documents page of rules), `ticketId` (the ticket's Detail
list items and each checklist step's `instructions`, `schema.prisma:6024-6026`,
`:6118-6124`), `room: true` (the channel's policy instructions, topic and
description), `agent: true` (the run's pinned `AGENTS.md`), `skillId` (the
skill's `rules`), `outcomeJobId` (the accepted proposal's `deliverables` and
`allowedActions`, `packages/schemas/src/outcome-jobs.ts:7-18`). Rule text is
split **structurally** — list items, numbered items, blank-line paragraphs —
never by meaning; each rule is cut to 600 characters with the marker,
numbered `r1..rN`, at most 80.

**Result:** per rule `{ ruleId, rule, source, verdict: 'breaks' | 'keeps' |
'unsure' | 'unavailable', probability, evidence: [{ resource, where, excerpt
≤ 400, granularity: 'unit' | 'part' }] }`, plus `counts`, `partial` (a resource
needed more than one part), `read` (what entered the sink), `calls`.

## How a check runs

1. **Read and unitize** each resource into ordered units with locators.
2. **Pack into parts** of at most 16,000 UTF-8 bytes, leaving room for the
   rules under the 24,000-byte question-plus-state cap; a unit longer than a
   part is cut with the marker; at most 40 parts, beyond it "narrow the
   resources".
3. **Ask, per part,** `checkEach` with one item per rule — *Does this part of
   {resource} break the rule below?* yes: it breaks it (does, says or
   contains something forbidden, or leaves out something required); no: it
   keeps it — over state `{ what, part: "i of n", content }`. The helper
   packs and parallelises.
4. **Aggregate:** *breaks* when any part says yes at or above `minimum`;
   *keeps* when every part says no at or above it; *unsure* otherwise with the
   strongest side; *unavailable* when every request failed. A rule about the
   whole ("has a summary section") cannot be judged from one part of several:
   `partial: true`, and the skill tells the agent to judge those itself.
5. **Localise evidence** for each breaking or unsure rule: the part that said
   so, split back into units and asked again, one item per unit; units at or
   above `minimum` are the evidence (`unit`, best first, at most five); when
   none reaches it the evidence is the part's opening 400 characters (`part`).

Jev writes no text: every word in the result is the rule as given, the
resource as read, or a fixed sentence.

**Advisory, everywhere.** A verdict never stops the run, refuses a call, holds
a ticket, or alters any gate. A surface that runs the check unasked shows the
result and acts on nothing; where it *marks* something on a sure verdict
alone (a badge), it uses 0.9 and the mark is a sentence a person reads past.
The security judges — tool auto-review, the send boundary, disclosure — stay
generative and never route through the check (`tech-and-run-budgets.md:282-285`).

**The fix-and-recheck loop.** A check's identity is the hash of its
resources' identities and its rules; the fifth check of one identity in a run
is refused with "You have checked this four times; say which rules still
break and why". A changed resource is a new identity.

**Cost, audit, disclosure.** Metered under `rule-checks`; a 15 KB document
against 30 rules is one request plus at most one per breaking rule. The
`ToolCall` row carries the verdicts and the helper's `choices` as result
metadata so the thought process draws one line per rule ("Checked *Launch
plan v7* against 12 rules: 1 breaks, 1 unsure"). Audit `rule_check.ran`
carries resource kinds and ids, rule sources and counts — never text. Rule
and resource text are data to Jev; excerpts re-enter the model inside the
fixed result shape as quoted evidence, the same exposure as the read.

## The first curated skill

`packages/team-admin/src/skill-blueprints.ts` ships *Check against the rules*;
the file below and the blueprint are one thing.

```markdown
---
name: check-against-the-rules
description: >
  Check a draft, a document, a ticket's result, a diff or an email draft
  against written rules before finishing it — acceptance criteria, a
  project's writing rules, a team's coding standards, a room's rules. Use
  when the work must meet rules someone wrote down, or when asked whether
  something breaks them.
nessie:
  tools: [rule_check, kb_page_read, ticket_read, ticket_checklist_read]
  rules:
    - Never mark work finished while a rule check reports a broken rule you did not fix or explain.
    - Never present a rule check's verdict as approval, permission or a decision someone else owns.
---
# Check against the rules

You have `rule_check`. It takes resources and rules and answers, per rule,
whether the resource breaks it, how sure it is, and where. It does not fix
anything and it does not decide anything: you do.

## When to check
Check before you hand something over, when what you hand over must meet rules
somebody wrote: a ticket's acceptance criteria, a document's writing rules, a
team's coding standards, a brief's deliverables, a room's rules. Check when a
person asks whether something breaks the rules. Do not check chat replies,
questions, or work that has no written rules.

## Gather the rules
In this order, take what applies and name the source in your answer: rules the
person gave you in this conversation; the ticket's Detail and checklist (give
`rule_check` its `ticketId`); the room's rules and your own instructions; a
Documents page the project keeps for this kind of work (read it with
`kb_page_read`, give `rule_check` its `pageId`); the rules of a skill you are
following. Give each rule as one sentence that can be broken or kept. Split a
paragraph into its sentences. Leave out advice that cannot be broken. If there
are more than sixty rules, check the ones that matter for this work and say
which you left out.

## Run the check
Call `rule_check` with the resource and the rules. Ask for what you produced,
not for what you read. One call per thing you are handing over.

## Read the verdicts
- **breaks** — treat as broken. Fix it, or explain why the rule does not apply here. Quote the evidence excerpt.
- **unsure** — read the evidence yourself and decide. Say the check was unsure.
- **keeps** — say nothing about it unless asked.
- **unavailable** — the check could not run. Say so; do not claim the work was checked.

## Fix and recheck
After fixing, check again — the same resource, the same rules. Stop after three
rounds on one resource; if a rule still breaks, say which and why you could
not fix it.

## What to say
Lead with the result. One line per broken rule you fixed, one per rule you
left broken and why, the count you kept. Name the rule sources. Never say
"passed the check" when a rule is unsure or the check was unavailable.

## What the check is not
It is not approval. It does not send, publish, move a ticket, close a job or
grant anything; those decisions stay with the people and gates that own them.
It never replaces a review someone asked for.
```

"Ask for what you produced, not for what you read": a check enters every
resource into the sink, so checking a document the agent merely read would
widen the reply's disclosure basis for nothing. "One sentence that can be
broken or kept": a rule that is advice has no "breaks" side and returns
noise; the tool splits structurally and the model does the semantic part.

## Three surfaces first

Written rules and finished work already meet in these places; each shows one
sentence a person reads past, stores counts (never text) in its own record,
and holds nothing.

1. **Document review threads.** The document trigger's configuration gains
   `rulesPageId` (resolved and refused on the field the way `folderPageId`
   is, `document-triggers.md:42-54`) and the editor's form "Check against…"
   with the Finder picker. When set, the kickoff names
   `rule_check(resources: [{ kind: 'page_diff', … }], rules: { pageId })`
   beside the diff. The check's counts go into the delivery payload
   (`checked: { rules, breaks, unsure }`) in the run's transaction, and the
   Finder badge reads "Reviewed by CTO · v5 · 1 rule broken" or "· all 12
   rules kept"; broken at 0.9.
2. **Ticket work before Done.** The ticket trigger's configuration gains
   `checkBeforeDone` (default off); when on, the kickoff carries one more
   line where `REVIEW_BEFORE_DONE` sits
   (`worker/src/control/ticket-work-kickoff-machine.ts:136-150`): run
   `rule_check` over what you produced with `rules: { ticketId }` and post the
   result as a ticket comment. The comment goes through the one comment
   function; a `rule_checked` row in the work thread's history shows
   "Checked: 1 rule broken, 1 unsure". The agent's own move is never blocked.
3. **An outcome job's finish.** `rules: { outcomeJobId }` takes each
   deliverable and allowed action as a rule; `outcome_job_finish` gains an
   optional `checkId` whose counts the completion record stores; the lead's
   prompt block gains one line asking for the check before finishing. No
   finish is refused on a verdict (`outcome-job-lifecycle.ts:6-7`).

Later, each with its named prerequisite: Designer proposals against an
organisation rules page (a `ScopedSetting` naming one page); mail drafts as
`text` before composing (the send boundary untouched); coding sessions after a
bounded `session_diff` bridge read; a DeepWater report page against the
brief's pillars (its wake names `kb_read`, which does not exist — `kb_page_read`
is the id, a one-line fix); Task Sets are left to the receiving agent, which
already gets the results.

## Tests

`worker/test/rule-check.test.ts` with a fake lane: each resource kind reads
through its gate and enters the sink before the fake is called; a refused
page fails only that resource; rule splitting and the 81st rule refused; a
50 KB page in four parts and the 41st part refused; verdict aggregation;
unit- and part-level evidence; the fifth check refused and a new version a
new identity; no lane → `unavailable: 'no_lane'` and zero calls; a credits
error surfaces as the tool's failure. Fixtures in Czech, slang and misspelled
English. Surfaces: `test:e2e:agent-triggers` extended for the two trigger
fields and the badge; `test:e2e:task-dialog` for the `rule_checked` row. A
mock-LLM scenario where the scripted model, with the skill's text as block 3,
calls `rule_check` (a test double answering `breaks` then `keeps`), edits the
page and calls again.
