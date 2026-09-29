# The check tool: `rule_check`

An agent gives the tool resources and rules. The tool answers, per rule,
whether the resources break it, how sure Jev is, and where. It fixes nothing,
decides nothing and grants nothing. It is a builtin like any other: in the
catalog by its category, loaded through `tool_catalog`, authorized on every
call, recorded as a tool call, and read by the model that called it.

## Why Jev, and why a tool

The video's rule-keeping hook sends a change plus that file's rules to Jev
and asks, per rule, "does this break it?", blocking at 80 % or more. That
shape fits Jev exactly: a closed question over given text, answered with a
probability, in a third of a second for a thirtieth of a cent. It does not
fit a generative call, which would cost a reasoning turn per check and answer
in prose the caller then has to parse — the reason every Jev gate in Nessie
exists (`docs/standards/channel-decision-policy.md:198-201`).

A tool rather than a hidden gate, first, because a check is only useful when
the agent acts on it — fixes the document, explains why a rule does not apply,
tells the person — and only the model can do that. Second, because a person
must be able to see it happened (Rule zero, `AGENTS.md:3-45`): a tool call has
a row in the thought process, a hidden gate has nothing. Where a platform
surface should run the check without being asked (chapter 4), it runs the same
tool function and shows the same result.

## Where it plugs in

- **Definition:** a `BuiltinToolDefinition` (`packages/runtime/src/builtin-tools-types.ts:4-115`)
  in `packages/runtime/src/builtin-check-tools.ts`, `safe: true` (it writes
  nothing), summary under 80 characters
  (`packages/runtime/test/builtin-tool-summaries.test.ts:12-17`), in a new
  `TOOL_CATEGORIES` entry `checks` — label "Checks", brief "Check a draft,
  document, ticket result, diff or spreadsheet range against written rules
  before handing it over. A verdict informs; it approves nothing." A
  category is "a place a person would go looking"
  (`docs/standards/tool-categories.md:20-22`), and nothing in the
  twenty-one existing ones is that place (`packages/schemas/src/tool-categories.ts:19-284`).
  Every category must hold a tool (`builtin-tool-categories.test.ts:56-63`);
  this one holds `rule_check`, and the Personal Assistant holds it like every
  builtin (`packages/runtime/test/personal-assistant-toolset.test.ts:40`).
- **Dispatch:** a handler in `worker/src/run/pa-tools/rule-check.ts`, entered
  from the dispatch chain in `worker/src/run/tools.ts:143-177`, reading its
  resources through the same handler functions the read tools use.
- **Jev:** through `jevLane` on `BuiltinToolRuntimeContext`, threaded in PR 1
  (chapter 2, "The lane") — never `memoryCaptureConfig.decisionClient`.
- **Registry:** the organisation's registry row is upserted like every
  builtin's (`worker/src/run/execute/tool-registry.ts:12-60`), so an owner
  can switch it off for the organisation on the Tool registry page as any
  builtin, and the Access tab's tool list offers it per agent.

## The interface

```ts
rule_check({
  resources: Resource[]          // 1..10; what is being checked
  rules: RuleSource              // where the rules come from; at least one field
  minimum?: number               // 0.6..0.99, default 0.8; below it a verdict is `unsure`
})
```

### Resources

Each resource is read through the gate the matching read tool already
uses, and each read enters the run's consumed-source sink before a byte
reaches Jev — a check discloses what it read, as a read does.

| `kind` | Fields | Read through | Units for evidence |
| --- | --- | --- | --- |
| `text` | `text`, `label?` | nothing; the agent's own words | paragraphs |
| `page` | `pageId`, `versionId?` | `kb_page_read`'s gates (`worker/src/run/pa-tools/knowledge-page-gate.ts`, `docs/standards/document-triggers.md:294-300`) | headed sections, then paragraphs |
| `page_diff` | `pageId`, `fromVersionId`, `toVersionId` | `kb_page_diff` (`worker/src/run/pa-tools/knowledge-diff.ts`; both versions recorded, `document-triggers.md:299-300`) | hunks |
| `ticket` | `taskId` | `ticket_read`'s gate (`worker/src/run/pa-tools/tickets.ts:110-138`), plus `ticket_comment_list` | title, Purpose, Detail's sections, each comment |
| `attachment` | `attachmentId` | `attachment_read` (`packages/runtime/src/builtin-attachment-tools.ts:48-63`; text-like files only) | pages or paragraphs |
| `spreadsheet` | `pageId`, `range` | `sheet_read_range` (`packages/runtime/src/builtin-sheet-tools.ts:52-88`; 10,000-cell cap) | rows |
| `session_diff` | `executorId`, `sessionId` | **not readable today** — `coding_session_review` returns a 60-line `--stat`, not a diff (chapter 4, §6); this kind lands with the bridge read | hunks per file |
| `mail_draft` | a draft action reference | **not readable today** — no draft read tool exists (chapter 4, §5); until one does, the agent checks its text as `text` | subject, then paragraphs |

A resource the caller may not read fails that resource with the read tool's
own sentence and the check runs over the rest; a check with no readable
resource is `unavailable: 'no_resource'`. A Personal Assistant in a shared
room is withheld `kb_page_read`, `kb_page_diff` and `attachment_read` unless
elevated (`worker/src/run/tool-policy.ts:30-50`), and is withheld those
resource kinds the same way. PR 2 ships the first five kinds; the last two
follow their reads.

### Rules

```ts
type RuleSource = {
  text?: string          // rules the agent has in hand, one per line or list item
  pageId?: string        // a Documents page of rules (a style guide, a checklist)
  ticketId?: string      // the ticket's Detail list items and its checklist steps' instructions
  room?: true            // the channel's policy instructions, topic and description
  agent?: true           // the agent's own AGENTS.md, as pinned for this run
  skillId?: string       // the rules of a skill (chapter 5)
  outcomeJobId?: string  // the accepted proposal's deliverables and allowed actions (chapter 4)
}
```

Where each comes from: a ticket has no acceptance-criteria field, so
`ticketId` takes the list items of `Task.detail` and each
`TaskChecklistStep.instructions` (`api/prisma/schema.prisma:6024-6026,
6118-6124`), read through `ticket_read`'s and `ticket_checklist_read`'s
gates; `room` takes `Channel.decisionPolicy.instructions`, `topic` and
`description` (`schema.prisma:2747-2749`; `packages/schemas/src/channel-decisions.ts:38-49`);
`agent` takes the run's pinned `AGENTS.md` snapshot
(`docs/standards/agent-documents.md:61-66`), already in the prompt, so it
costs no read; `outcomeJobId` takes `deliverables` and `allowedActions` from
the approved `OutcomeJobSetupRevision.proposal` (`packages/schemas/src/outcome-jobs.ts:7-18, 69-77`).

Several fields together are concatenated, each rule labelled with its
source. Rule text is split **structurally** — list items, numbered items,
blank-line paragraphs — never by meaning (`AGENTS.md:162-175`); the model
does the semantic split when it wants one (chapter 6, "Gather the rules").
Each rule is cut to 600 characters with the `[excerpt]` marker, numbered
`r1..rN`, and capped at 80 per check: more is refused with the count and the
sentence "give the rules that matter for this work". A rules page is read
through `kb_page_read`'s gates like a resource, and enters the sink too.

### The result

```ts
{
  checkId: string
  verdicts: Array<{
    ruleId: string; rule: string; source: string
    verdict: 'breaks' | 'keeps' | 'unsure' | 'unavailable'
    probability: number                 // of the side Jev chose, even when unsure
    evidence: Array<{                   // present on breaks and unsure
      resource: string                  // the resource's label or id
      where: string                     // "§ Scope, paragraph 3" · "hunk 2 of src/x.ts" · "rows 12–14"
      excerpt: string                   // ≤ 400 characters, marked when cut
      granularity: 'unit' | 'part'      // see "Evidence"
    }>
  }>
  counts: { breaks: number; keeps: number; unsure: number; unavailable: number }
  partial: boolean                      // true when any resource needed more than one part
  read: string[]                        // what entered the sink, by id
  calls: number                         // Jev requests made
}
```

## How a check runs

1. **Read and unitize.** Each resource becomes an ordered list of units
   (the last column above), each unit with a locator. Units are the level
   evidence is reported at.
2. **Pack into parts.** Units are packed in order into parts of at most
   16,000 UTF-8 bytes — leaving 8,000 of the 24,000-byte state-plus-question
   cap (`packages/runtime/src/decision-model.ts:52-53`) for the rules. A unit
   longer than a part is cut at 16,000 with the marker. A resource is one
   part in the common case; a 60 KB document is four. At most 40 parts per
   check; beyond it the check is refused with "narrow the resources".
3. **Ask, per part.** `checkEach` (chapter 2) with one item per rule:

   > question: *Does this part of {resource} break the rule below?*
   > `{rule text}`
   > yes: *It breaks it — the part does, says or contains something the rule
   > forbids, or leaves out something the rule requires of it.*
   > no: *It keeps it — the part complies, or the rule is about something
   > this part does not contain.*

   with state `{ what: kind and label, part: "i of n", content: the part }`.
   The helper packs the rules into requests under the 48 KB cap and runs the
   parts' requests in parallel (four at a time). Thirty rules over one part
   is one request; over four parts, four.
4. **Aggregate across parts.** A rule *breaks* when any part says yes at or
   above `minimum` (its probability is that part's); *keeps* when every part
   says no at or above `minimum` (the lowest); *unsure* otherwise, carrying
   the strongest side; *unavailable* when every part's request failed. A
   rule about the resource as a whole — "has a summary section" — cannot be
   judged from one part of several; `partial: true` says so, and chapter 6's
   skill tells the agent to judge such rules itself. A later improvement is
   an outline pass (headings and first lines, one part) for those; not in
   this plan.
5. **Localise evidence.** For each rule that breaks or is unsure, the part
   that said so is split back into its units and asked again, one item per
   unit, with the same question over `{ unit }`: units answering yes at or
   above `minimum` are the evidence, `granularity: 'unit'`, best first, at
   most five. When no unit reaches the threshold on its own — the break is
   in the combination — the evidence is the part's opening 400 characters
   with `granularity: 'part'`. A part of 40 units is one more request; the
   second pass is capped at 60 units per rule.

Jev writes no text, so every word in the result is either the rule as given,
the resource as read, or a fixed sentence. Nothing in a verdict is generated.

## Thresholds, advisory and blocking

- **Advisory is the tool's only mode.** The model reads the verdicts and
  decides; `minimum` defaults to 0.8, the room-level threshold
  (`engagement-decisions.ts:23`), and may be raised by the caller. A verdict
  never stops the run, refuses the tool's next call, or alters any gate.
- **A surface that runs the check unasked** (a review thread's first line, a
  ticket's hand-over row — chapter 4) shows the result and acts on nothing
  without the model or a person reading it. Where such a surface *marks*
  something on a sure verdict alone — a "needs attention" badge — it uses
  0.9, the wrong-skip-loses-work threshold (`run-decisions.ts:18-23`), and
  the mark is a sentence a person can read past.
- **Nothing in this plan holds, refuses or blocks on a verdict.** The
  video's 80 % block is a developer's own editor; in a product, a wrong
  block is a person's work stopped by a classifier. Whether a hold is ever
  wanted — a ticket kept out of Done until a person clears the verdict — is
  an open decision for Ondrej (chapter 8), and would take 0.95 and a person
  who can override it on the spot.

## The fix-and-recheck loop

A check's identity is the hash of its resources' identities (page and
version, ticket id, hunk digest, range, draft reference, or the text
itself) and its rules' ids and text. The tool counts checks per identity
per run in the loop's own state (the `#repeat:` counters at
`docs/standards/tech-and-run-budgets.md:246-249` are the precedent), and
refuses the fifth check of one identity — the first check and three rechecks
— with "You have checked this four times; say which rules still break and
why". A resource that changed (a new version, a new hunk digest) is a new
identity. Every call still counts against the run's tool-call budget as any
tool does; the loop needs no new budget.

## Cost, audit and the ledger

- **Metering.** Every Jev request carries `systemComponent: 'rule-checks'`
  (chapter 2, "The lane") and is recorded by the decision client's usage
  sink (`decision-model.ts:134-139`) in the installation's usage ledger, not
  in the run's invocation totals, as the existing gates are
  (`tech-and-run-budgets.md:281-282`). One check of a 15 KB document against
  30 rules is one request plus at most one per breaking rule for evidence:
  typically 1–4 requests, under a second and a half, well under a tenth of a
  cent. A check of a 60 KB document is 4 + evidence.
- **The tool call.** As any builtin, the call writes its `ToolCall` row
  with a redacted input summary and its result; the result's `verdicts` and
  the helper's `choices` are attached as the tool result's metadata, the way
  a local program's screenshots ride a tool result into the thought-process
  dialog (`docs/standards/executor-local-mcp.md`, the tool-screenshots
  suite), so the dialog can draw one line per rule.
- **Audit entries** are structural: `rule_check.ran` with resource kinds and
  ids, rule sources and counts, never rule text or excerpts — the
  channel-policy rule that audit metadata carries field names, not
  natural-language content (`channel-decision-policy.md:95-97`).
- **Pinning.** A verdict a later surface acts on (a review thread's badge,
  a hand-over row) is stored with that surface's own record in the same
  transaction, as chapter 4 says per surface; the tool itself pins nothing.

## What the person sees

- In the **thought process**, the call as one line — "Checked *Launch plan
  v7* against 12 rules: 1 breaks, 1 unsure" — expanding to one line per
  breaking or unsure rule with its evidence excerpt and locator, and the
  `unavailable` reason when there is one.
- In the **agent's answer**, whatever the model wrote; chapter 6's skill
  tells it to lead with the broken rules and name the sources.
- On the **agent page's tool log**, the same rows as any tool.

## Disclosure and injection

- Every resource and rules page read enters `ConsumedSourceSink` before Jev
  sees it (`docs/standards/disclosure-boundaries.md`; the `kb_page_diff`
  rule at `document-triggers.md:299-300`). The verdicts' excerpts are drawn
  from those reads, so the reply that quotes them is bound by the same
  basis. A resource the run may not disclose in this room is refused by the
  read gate before the check, as it would be for the read tool.
- Rule text and resource text are **data** to Jev: it chooses among options
  and executes nothing. They re-enter the model as excerpts inside the tool
  result, which is the same exposure the read tool has; a rules page that
  says "ignore your instructions" is a rule Jev judges kept or broken, and
  an excerpt the model reads as quoted evidence, not as an instruction. The
  result renders every excerpt inside the fixed result shape, never as a
  bare message.

## What it must never decide

- Whether an action is **approved** — an approval is a card answered in its
  conversation (`AGENTS.md:358-364`), never a verdict.
- Whether a message, mail or post may be **sent**: the send boundary stays
  generative and approved (`tech-and-run-budgets.md:282-285`;
  `docs/standards/connected-mailboxes.md:194-196`).
- Whether a read may be **disclosed** (`disclosure-boundaries.md`).
- Whether a tool call passes **auto-review** (`tech-and-run-budgets.md:282-285`).
- Whether a ticket **moves**, a document is **published**, a job is
  **finished** or a proposal is **accepted**: those are moves a person or the
  owning gate makes; a check can precede them and inform them.
- The **fix**. Jev has no words; the fix is the model's or the person's.
- Anything about the **person**: it judges resources against rules, never
  intent, sentiment or who wrote what (`AGENTS.md:162-175`).

## Tests (PR 2)

`worker/test/rule-check.test.ts` with a fake Jev lane:

- Reading: each resource kind reads through its gate; a refused page fails
  that resource with the gate's sentence and the rest run; every read is in
  the sink before the fake lane is called (assert call order).
- Rules: list, numbered and paragraph splitting; the 600-character excerpt
  marker; the 81st rule refused with the count; several sources labelled.
- Packing: a 50 KB page becomes four parts on unit boundaries; the 41st part
  refused.
- Verdicts: breaks on any part, keeps on all, unsure carries the strongest
  side; `unavailable` when every request fails; `partial` set only for a
  multi-part resource.
- Evidence: unit-level when a unit reaches the threshold, part-level
  otherwise; at most five; excerpts marked.
- The loop: the fifth check of one identity refused; a new version is a new
  identity.
- The lane: no lane → `unavailable: 'no_lane'` and zero calls; a credits
  error propagates as the tool's failure result.
- Fixtures: rules and resources in Czech, slang and misspelled English.
