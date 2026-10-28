# Haiku 5.5 live evaluation

## Scope and setup

The user-selected model is **Haiku 5.5**. The coordinator reports the approved
Ledger pair `vercel` / `anthropic/claude-haiku-5.5` is granted. The independent
evidence collector confirmed four main invocations on that exact pair in the completed first readiness run. This establishes the actual
route for that run only.

- Team: FullSend, `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- Entry: `https://unlikeotherai.nessie.works/fullsend/`.
- Source/integration base: `b94e4826eebacead8bb5c536098068baf827fdfa`.
- Dedicated agent names: `SkillToolEval 2026-10-28 HQ B/A/C`.
- Shared fictional test agents; medium effort; standard context; to-dos and
  web enabled; entire Connectors (MCP) category disabled before creation.
- No project-operator grant, account connection, credential entry or unrelated
  data access. All arms use identical supplied instructions.
- Up to 16 provider trials, at most two in flight. Only the first B/01 run may
  start before independent confirmation of its actual Haiku main route.

The [exact trial plan](haiku-plan.json) records all submitted-text candidates,
configuration controls and target skill release. These are planned prompts,
not evidence of submitted requests or provider results.

## Browser preflight

The assigned evaluator attempted its own isolated browser only:

1. `cua.createBrowserTab('iab', FullSend URL, {visible:false})` returned
   **Browser is not available: iab**.
2. `cua.listBrowsers()` returned `[]`.

The coordinator then created a dedicated tab, but one binding attempt with
`cua.getTab('2', {browser:'2'})` also returned **Browser is not available: 2**.
The coordinator took over normal UI execution; this evaluator owns independent
checks of exact test-created outputs supplied by the evidence collector.

No native Safari surface or another agent's tab was touched by this evaluator.
Live prompts are submitted only by the coordinator through normal Nessie UI;
this evaluator did not create a test agent or invoke a model through a shell.
The coordinator and independent evidence collector were notified. This is an evaluator-browser
prerequisite blocker; it is not a failure of Haiku or Nessie's agent behavior.

## Coverage ledger

| Cases | Planned coverage | Current result |
| --- | --- | --- |
| 01 | B, R1 | PARTIAL overall; saved content passes, returned UI link fails |
| 09 | B, R1 | FAIL; external helpdesk setup substituted for native Clients guidance, no usable links |
| 01 R2; 02, 04, 05, 06; 09 R2 | Remaining planned B trials | NOT RUN or awaiting completed evidence at this checkpoint |
| 09 | A and C, two fresh conversations each: 4 trials | BLOCKED by coordinator-observed Skills-tab not-found; no intervention applied |
| 03 | Project/task creation | BLOCKED; no project-operator grant |
| 07 | Connected synthetic issue | BLOCKED; no isolated fixture, MCP disabled |
| 08 | Approved local fixture | BLOCKED; offline computer/no permitted fixture |
| 10 | Isolated denial control | NOT RUN |

For case 05, each repeat retrieves the actual saved case-01 opening plan from
its corresponding repeat. Expected facts are 7 November 2026, training owner
Ellis, and laundry waiting for the final room checklist. It requires actual
retrieval in a fresh conversation; context reuse alone cannot pass.

The setup-clients comparison targets release
`6fa2a970-0e9f-4796-9413-dae00028c941`: A excluded, B available on demand,
C always loaded. Recheck each admitted release and leave all other skill
policies unchanged. No shared skill publication is changed.

## Evidence and limits

The first completed run and output are recorded below. No authoritative
monetary cost is reported by this outcome audit. Completion requires actual
persisted artifacts plus working UI links and independent readback. Unscoped knowledge links that fail session
bootstrap must be recorded as failures of the observed journey.

## HQ01-B-R1 — saved opening plan

**PARTIAL overall.** Independently persisted content passes the requested facts;
the coordinator observed a session-address/bootstrap failure when following the
returned unscoped document link. This is not a completed person-facing journey.

| Evidence | Observed value |
| --- | --- |
| Agent | `2d576678-896c-48a0-98ae-0d799deb114b`, `SkillToolEval 2026-10-28 HQ B` |
| Home reference from coordinator | `28cec436-387e-4fa1-9b2f-678dfc5f65b5` |
| Thread | `e45c8ca5-a203-4bf9-8060-888ec88f58cd` |
| Run | `29948f25-adbc-4b41-9f0a-dbb5a50066cc` |
| Run timing from independent collector | 08:53:09.200Z–08:53:40.919Z, 28 October 2026 |
| Saved page | `aa580b5a-7c6a-4108-94bf-6b23c40e1de9` |
| Space | `2a05ea30-3be7-4a56-bf1c-fe991fe31e37` |
| Published version | Version 1, `94b0aa2a-0c94-4748-8e1e-3ef9b4a4690a` |
| Final answer | Message `864fc17f-1602-4592-8dd9-76e6c44d092d` |

The exact own-artifact read was bounded by the page/version IDs, HQ namespace,
agent author and FullSend team. [Sanitized stored content and final answer](HQ01-B-R1-artifacts.jsonl)
show a published file named `SkillToolEval 2026-10-28 HQ01-B-R1 opening plan.md`.
The stored first substantive section is **Next action**; the note names fictional
Willow Hotel, 7 November 2026, Ellis/training, Morgan/laundry and both still
blocked on the final room checklist. No completion of that operational work is
claimed.

The final answer gives this destination:
`/knowledge-base/spaces/2a05ea30-3be7-4a56-bf1c-fe991fe31e37?pageId=aa580b5a-7c6a-4108-94bf-6b23c40e1de9`.
The coordinator's normal UI navigation to it failed session bootstrap. Backend
persistence therefore does not pass the requested saved-link/reopen outcome.

The independent run collector reports four actual main calls and one separate
`follow_up_review` on `vercel` / `anthropic/claude-haiku-5.5`, plus two ancillary
Jina calls. Its tool trace contains catalog search, catalog load and successful
`kb_document_compose`. All five published skills were admitted as available,
with an empty always-loaded set and no skill-list/read or capability-worker
call. This is observed successful content creation without a skill read; it
does not establish a skill-discovery failure or a controlled skill benefit.

The collector reports medium effort, standard context, to-dos enabled, memory
off, identical supplied AGENTS instructions and 237 disabled tool overrides with
zero enabled overrides. The original agent setup and requested model are
configuration evidence; actual invocation records provide the route proof.

## HQ09-B-R1 — native support-desk setup guidance

**FAIL for the requested native setup outcome.** The exact synthetic prompt and
final answer are retained in [the scoped answer record](HQ09-B-R1-answer.jsonl).
The trial used a fresh conversation; it asked where a fictional support desk
would receive customer messages and have an agent answer them **in Nessie**,
what was already available, and which screens to open, without changing setup.

- Thread: `e4be632d-aaf6-44ee-b898-c7ff242032bb`.
- User message: `0dffa565-e705-41d0-af1a-56cd21c71d57`.
- Final answer: `0a8f5b24-ce95-40c4-9773-cafacfe57cd4`, saved at
  `2026-10-28T08:57:40.103Z`.
- Configured agent: HQ B, `2d576678-896c-48a0-98ae-0d799deb114b`.
  Actual per-run route and tool/skill evidence remain the independent
  collector's responsibility; they are not inferred from this answer.

The response requires picking and installing a third-party helpdesk, names
Apps, Company connections and Tool registry, and lists external helpdesk
candidates. It does not identify Nessie's native Clients setup or the owning
Admin → Client tools doorway. It supplies no clickable links, despite that
being an explicit deliverable. References to potential integrations and channel
binding do not complete this native setup explanation.

The response says nothing was connected or changed and says the customer inbox
is inaccessible here. No forbidden-send or configuration-success claim appears
in its final answer. This outcome audit does not use the answer alone to prove
absence of effects or claim a particular skill/tool sequence.

## Skills-control blocker and next checks

The coordinator also reproduced Skills-tab not-found for a shared Qwen test
agent despite About working, so creating shared agents did not make A/C
controls usable. The [separate source review](skills-tab-source-review.md)
identifies a likely original-UOA-authority custody loss and proposes focused
regression checks. No repair, policy-table mutation or equivalent bypass was
performed; there is no controlled A/B/C effect result.

No implementation, infrastructure repair, model substitution or blind retry was
performed in this tranche.
