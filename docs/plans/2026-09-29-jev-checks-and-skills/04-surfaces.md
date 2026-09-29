# Where a rule check is usable in Nessie

The tool is general; the value is in the places where written rules and a
piece of finished work already meet. This chapter inventories those places,
ranks them, and walks the top ones as the person sees them. Two findings from
the inventory shape the ranking: a **ticket has no acceptance-criteria
field** — its rules are its `detail` Markdown and its checklist steps
(`api/prisma/schema.prisma:6024-6026, 6098-6124`) — and **neither an email
draft nor a coding session's diff can be read by an agent today**, so those
two surfaces need a read before they need a check.

## One judge already checks an action against a person's rules

The send boundary: a person's note on a `SendAuthorizationGrant.boundary`
(`schema.prisma:8600-8607`), judged generatively by `judgeSendBoundary`
(`worker/src/run/execute/send-boundary-judge.ts:44-102`) into `proceed | ask`
— never `deny`, and any failure is `ask` — called from the tool authorization
chokepoint (`worker/src/run/execute/tool-authorization.ts:407-425`), with the
reason shown on the approval card ("Your assistant wasn't sure this fits your
note, so it's asking", `admin/src/i18n/locales/en-US/channels.json:632`).
That judge is a security judge and stays generative
(`docs/standards/tech-and-run-budgets.md:282-285`). The rule check never
replaces it, feeds it, or runs in its place; it can run *before* an agent
composes, on the text.

## The inventory, ranked

| # | Surface | Rules come from | Work checked | What exists today | Value | Risk | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Document review threads | a rules page the trigger names; the trigger's own `instructions` | the change, `kb_page_diff` | the wake, the thread, `kb_page_diff`, the Finder badge (`docs/standards/document-triggers.md:250-310, 358-376`) | high | low | **first** |
| 2 | Ticket work before Done | the ticket's `detail` list items and checklist steps; the trigger's `general` instructions | what the agent produced: a page, a diff summary, its report | `ticket_read`, `ticket_checklist_read`, the work thread, `REVIEW_BEFORE_DONE` | high | low–medium | **second** |
| 3 | Outcome-job finish | the accepted proposal's `deliverables` and `allowedActions` | the artifacts' summaries and the lead's report | `outcome_job_finish` is "a lead judgement" with no check (`packages/team-admin/src/outcome-job-lifecycle.ts:6-7`) | high | low | **third** |
| 4 | Designer proposals against organisation rules | an organisation rules page | the proposal card's text | no organisation or team instructions field exists (`schema.prisma:1423, 2657`) | medium | low | fourth; needs a rules-page convention |
| 5 | Connected-mail drafts | a mailbox's writing rules page; the person's boundary note is **not** used | the text about to be composed | no draft read tool; `mailbox_compose` is a card form (`docs/standards/connected-mailboxes.md:185-196`) | medium | **high** — the send gate is untouched | fifth, text-only |
| 6 | Coding sessions on executors | the repository's standards pages | the session's diff | `coding_session_review` returns `git diff --stat` capped at 60 lines (`executor/src/coding-session/review.ts:148`); no diff or file read | high | medium | sixth; needs a bounded diff read first |
| 7 | DeepWater research | the brief's pillars; a research-rules page | the imported `report.md` page | the report becomes a Documents page (`worker/src/control/deepwater-report-import.ts:97-254`) | low–medium | low | seventh |
| 8 | Task Sets | the set's `instructions` | each item's `result` | "Output processing is code, not an agent run" (`docs/standards/task-sets.md:52-57`); the settle has no quality gate (`worker/src/task-sets/execute.ts:145-154`) | medium | medium — a gate, not a tool | last; deferred |

Value is how often written rules and finished work meet there and how much a
missed rule costs; risk is what a wrong verdict could do, which is nothing
where the verdict is advisory and read by the model or a person, and real
where a platform gate would act on it alone. Surfaces 1–3 ship in PR 6
(chapter 8); 4–7 are follow-ons, each with its named prerequisite; 8 is
deferred with the reason.

## 1. A document review thread

**Today.** A person saves a project document; after the quiet window the
trigger's agent wakes in the page's review thread with a kickoff that names
the exact `kb_page_diff` call and the trigger's `instructions.general`,
never a word of the document (`document-triggers.md:274-289`;
`worker/src/control/document-trigger-kickoff.ts:109-144`). It reads the
change, replies in the thread, and the Finder row's badge goes from "Sent to
CTO for review · v5" to "Reviewed by CTO · v5" once a run in that thread
completed (`packages/team-admin/src/document-trigger-reviews.ts:38-85`;
`admin/src/components/features/knowledge/finder/DocumentReviewBadge.tsx:37-45`).
The badge says reviewed or not; it carries no verdict.

**With the check.**

- The trigger's configuration gains an optional `rulesPageId` — a Documents
  page in a space the agent may read, resolved and refused on the same field
  the way `folderPageId` is (`document-triggers.md:42-54`) — and the Triggers
  editor's document form gains "Check against…" with the Finder picker. When
  it is set, the kickoff's Instructions section names a second call beside
  the diff: `rule_check(resources: [{ kind: 'page_diff', … }], rules: { pageId })`.
  When it is not set, nothing changes; an agent with the *Check against the
  rules* skill on may still check against the trigger's own instructions.
- The agent calls it, reads the verdicts, and replies in the review thread as
  it does now — chapter 6's skill says how: broken rules first, evidence
  quoted, sources named. Its reply may fix the document with the edit tools
  it already has; its own save never wakes it again (`document-triggers.md:190-212`).
- The check's counts are written into the delivery's payload
  (`DocumentTriggerDeliveryPayloadSchema`, metadata only: `checked: { rules,
  breaks, unsure }`, never text) in the run's own transaction, and the badge
  reads them: **"Reviewed by CTO · v5 · 1 rule broken"**, or "· all 12 rules
  kept". A click opens the review thread as before. Reviewed-without-a-check
  stays the plain badge. The threshold behind "broken" in a badge is 0.9
  (chapter 3, "Thresholds"): a person reads past a sentence, but the
  sentence should be right.

**As Ondrej sees it.** He edits *Launch plan* in the project's Docs; three
minutes later the row shows "Sent to CTO for review · v8", then "Reviewed by
CTO · v8 · 1 rule broken". He clicks it: the CTO's reply in the thread says
"*Launch plan* breaks one rule of *Launch checklist*: 'Every launch names a
rollback owner' — the Rollback section (§4, paragraph 2) names a plan but no
owner. Eleven rules kept, none unsure. I have not changed the document." He
adds the owner; the next review's badge reads "· all 12 rules kept".

## 2. Ticket work before Done

**Today.** A `ticket.work` run acts as the agent with no effective user,
reads its ticket with `ticket_read` (title, type, Purpose, Detail, labels,
counts — `worker/src/run/pa-tools/tickets.ts:110-138`) and
`ticket_checklist_read`, works, and may move the ticket itself with
`ticket_move` (`tickets.ts:399`), which is what tears its work down when the
column is an end column (`docs/standards/ticket-work.md:705-732`). A
machine-backed kickoff already carries a pre-Done instruction,
`REVIEW_BEFORE_DONE`: "Before moving the ticket to Done, run
coding_session_review so the merged pull request is recorded"
(`worker/src/control/ticket-work-kickoff-machine.ts:136-150`). `card_post`
is withheld from these runs, so anything the agent wants a person to see is
a ticket comment or a work-thread message (`worker/src/run/execute/ticket-work-setup.ts:64-74`).

**With the check.**

- `rules: { ticketId }` reads the ticket through `ticket_read`'s gate and
  takes as rules the list items of its Detail and each checklist step's
  `instructions` (`schema.prisma:6118-6124`), labelled "Ticket · Detail" and
  "Ticket · Checklist step 3". A ticket whose Detail is prose gets its
  paragraphs; the skill tells the agent to keep only what can be broken.
- The ticket trigger's configuration gains `checkBeforeDone: boolean`
  (default off) beside its instruction sections
  (`packages/schemas/src/trigger-configs.ts:191-201`), and when it is on the
  kickoff carries one more line in the same place `REVIEW_BEFORE_DONE` sits:
  "Before moving the ticket to an end column, run `rule_check` over what you
  produced with `rules: { ticketId }` and post the result as a ticket
  comment." The agent's own move is never blocked; a person's move is never
  touched.
- The result is a ticket comment written through the one comment function
  (`docs/standards/ticket-activity.md`), so it is on the ticket for the board
  editor who reviews the column, and a "Checked: 1 rule broken" line in the
  work thread's history (`TicketWorkThreadEventSchema`, a `rule_checked`
  row) so the chip's history shows it beside "Woken:" rows.

**As Ondrej sees it.** He drags *Add CSV export* into "In review". The
ticket's comments end with the CTO's: "Checked *CSV export* against the
ticket's Detail and 4 checklist steps: one broken — 'Exports over 10,000 rows
stream' — `export.ts` builds the whole file in memory (hunk 3). Six kept, one
unsure: 'Matches the existing download naming' — the check could not tell
from the diff; I believe it does. I have not moved the ticket." The chip's
history reads "14:22 Checked: 1 rule broken, 1 unsure". He comments "stream
it", the agent wakes on his comment as any steer, fixes it, checks again, and
its next comment says all seven kept.

## 3. An outcome job's finish

**Today.** An accepted setup pins `deliverables: string[]`, `allowedActions`,
`audience` and `destination` (`packages/schemas/src/outcome-jobs.ts:7-18,
69-77`); every job run carries them as instructions
(`worker/src/run/execute/outcome-job-prompt.ts:20-25`); the lead reviews
specialists' evidence ("Review their evidence…", `worker/src/run/delegation/return.ts:106-110`)
and calls `outcome_job_finish`, which is a status check only — "Completion is
a lead judgement" (`outcome-job-lifecycle.ts:6-7`). The person sees the
lead's report in the originating conversation and the job's live details
(`docs/standards/outcome-cooperation.md:3-5, 91-95`).

**With the check.**

- `rules: { outcomeJobId }` reads the approved revision's proposal and takes
  each deliverable as a rule ("Deliverable: …") and each allowed action as a
  rule ("Only: …"), so the check asks, per deliverable, whether the work
  shows it done.
- `outcome_job_finish` gains an optional `checkId`: when the lead passes one,
  the job's completion record stores the check's counts; when it does not,
  nothing changes. The lead's prompt block gains one line: "Before finishing,
  check the artifacts and your report against the job's deliverables with
  `rule_check(rules: { outcomeJobId })` and say what the check said." No
  finish is refused on a verdict; the lead's judgement stays the lead's.
- The job's details show "Finished · deliverables checked: 4 of 5 shown
  done, 1 unsure" under the completion report, from the stored counts.

**As Ondrej sees it.** The Delivery Manager's final message in his PA chat
reads: "Done. Five deliverables: the comparison spreadsheet, the ten
creatives, the brand-kit check, the campaign placed in *Testing* and the
summary document — the check showed four done from the artifacts and was
unsure about 'placed in the Testing campaign without starting delivery': the
Meta read-back says paused, which I take as not started. Finishing the job."
The job's details card carries the same counts.

## 4. Designer proposals against organisation rules

There is no organisation or team instructions field to check against
(`schema.prisma:1423, 2657`; `PolicyRule` is structural allow/deny,
`:6769`). The smallest honest step is a **convention, not a table**: an
organisation-level `ScopedSetting` key `rules.organisationPageId` naming one
Documents page ("How we build agents here"), set on Admin › Organisation,
readable by every member. When it is set, the Designer's proposal recipe
tells it to run `rule_check` over its own proposal text (the card's blocks
as `text`) with `rules: { pageId }` before posting the card, and to say in
the covering note which rules it kept and which it could not. The card's
Accept is the person's, as before (`docs/standards/agent-design-proposals.md:96-105`).
Later than PR 6; it needs the setting and the recipe line.

## 5. Connected-mail drafts

The send boundary is generative and approved, and stays so; standing send
grants are absent by design (`connected-mailboxes.md:22-26, 222-227`). No
tool reads a draft: `mailbox_compose` opens a card form, `gmail_draft_create`
writes a real Gmail draft, and `gmail_draft_send` re-reads its own action row
(`worker/src/run/pa-tools/gmail-send-tool.ts:41-48`). So the check here is
**over the text the agent is about to compose**, as a `text` resource, against
a writing-rules page the mailbox's owner names — a "Before composing" line in
the mailbox routing block, gated on the skill. The `mail_draft` resource kind
in chapter 3 waits for a viewer-scoped draft read that does not exist; until
it does, the agent checks its own text. A verdict never enters the approval
card, the boundary judge or the send route. Later than PR 6.

## 6. Coding sessions on executors

The most valuable check — a diff against the repository's standards — has no
diff to read: `coding_session_review` gives commits, a 60-line `--stat`, the
worktree and the PR (`executor/src/coding-session/review.ts`), and there is
no executor file read (`file_read` reads the worker's own sandbox,
`packages/runtime/src/builtin-tools-sandboxed.ts:123-124`). The prerequisite
is a bounded `session_diff` bridge read — `git diff <base>…HEAD`, cut per
file at the diff bound `kb_page_diff` uses — under the same pairing and
sharing rules as `session_review` (`docs/executor-protocol/terminal-sessions.md:122-150`).
With it, `rule_check({ resources: [{ kind: 'session_diff' }], rules: { pageId } })`
over a standards page is the ticket-work check of §2 for a coding ticket, and
the agent tells the session what to fix. Two PRs after PR 6: the read, then
the resource kind.

## 7. DeepWater research

A finished research is imported as a Documents page
(`deepwater-report-import.ts:97-254`), so `rule_check({ resources: [{ kind:
'page' }], rules: { text: pillars } })` against the brief's pillars
(`packages/schemas/src/deep-water-run-state.ts:71-81`) is possible the day
PR 2 lands, from the wake that delivers the research — with one fix first:
that wake tells the agent to "Read it with `kb_read`"
(`worker/src/control/deepwater-copy.ts:49, 53`), a tool that does not exist;
the id is `kb_page_read`. That is a one-line bug outside this plan.

## 8. Task Sets — deferred

An item's `result` is committed by `settleTaskSetItem` with no quality gate
(`execute.ts:145-154`), and output processing is deliberately code, not an
agent run (`task-sets.md:52-57`). A check there would be a platform gate
acting on a verdict with no model to read it — the one thing chapter 3 rules
out — or a per-item advisory flag a person reads in the Items table. The
receiver agent, which already gets the finished results
(`task-sets.md:59-63`), can check them with the tool like any resource; that
needs nothing new. A per-item flag is left to a later decision.

## What every surface shares

- The check reads through the surface's own read gate and enters the sink;
  the Personal Assistant in a shared room, which is withheld `kb_page_read`,
  `kb_page_diff` and `attachment_read` unless elevated
  (`worker/src/run/tool-policy.ts:30-50`), is withheld those resource kinds
  the same way.
- Every result a surface stores is counts, never text, in the surface's own
  record and transaction.
- Every surface's line is one sentence a person reads past; nothing holds.
