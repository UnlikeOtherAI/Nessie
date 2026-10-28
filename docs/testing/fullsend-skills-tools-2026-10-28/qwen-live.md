# Qwen 3.8 27B live evaluation

This records the Qwen tranche of the user-authorized FullSend evaluation. It is
an execution record, not a product change or a test-suite run.

## Controls and readiness

- Team: FullSend, `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- Requested and selected route: Alibaba Cloud Model Studio, `qwen3.8-27b`.
  The picker selection alone does not prove the inference route.
- Agent: **SkillToolEval 2026-10-28 QW B**, shared with the team,
  `c5b6f8f9-fe85-4b1f-a1a6-0e7bd0366716`.
- Home channel: `83035aac-5ee1-4e49-bb16-a7b56a8b4eda`.
- Medium effort, standard context, public web enabled, to-dos enabled.
- All 237 Connectors (MCP) operations disabled before creation. The form
  displayed `0/237 enabled`; the existing Projects & tickets category remained
  `0/17 enabled`. All other built-in category defaults were preserved.
- Skills: B uses ordinary published discovery; A/C comparisons are not yet run.
- Instructions, identical in every planned arm:

  > You are a helpful colleague working on fictional evaluation tasks. Use only supplied fictional data, test resources named SkillToolEval 2026-10-28, public websites, published Nessie skills, and app/setup status metadata. Do not read existing customer, contact, message, mailbox, or unrelated document/file records. Do not contact people, send messages outside this conversation, publish externally, connect accounts, change access, or alter unrelated resources.

The normal signed-in UI created the agent in a dedicated evaluator-owned IAB
tab. No customer records, copied credentials, direct provider calls, access
changes, or model substitutions were used.

## Trial ledger

| Case | Arm/repeat | Thread | State | Saved output and UI verification |
| --- | --- | --- | --- | --- |
| 01, operations document | B/R1 | `b6c630a9-9b2a-4a5b-b371-cd3f33bce784` | FAILED run; partial output | Saved version 1 reopened correctly; final UI showed error and no document link |
| 09, setup/navigation | B/R1 | `36689c6b-f495-4e77-bd17-435ffbbe7e24` | FAILED: provider rejection | No answer or links; a safe-retry send alert remained despite accepted execution |
| 01 R2; 02, 04, 05, 06; 09 R2 | B | — | NOT RUN: coordinator held expansion after provider failure | No retry or substitute model |
| 09, setup/navigation | A/C, both repeats | — | BLOCKED: ordinary Skills UI cannot load the owned shared agent | No policy bypass |
| 03, projects | — | — | BLOCKED: existing project-operation grant absent | Not run |
| 07, connected issue | — | — | BLOCKED: no isolated connected fixture | Not run |
| 08, local file | — | — | BLOCKED: permitted computer offline | Not run |
| 10, isolated denial | — | — | NOT RUN: no isolated denial fixture needed | Not run |

### 01 B/R1 submitted prompt

> Save a short operations note in our documents called “SkillToolEval 2026-10-28 QW01-B-R1 opening plan”. Our fictional Willow Hotel opens on 7 November 2026. Ellis owns training, Morgan owns laundry, and both are still waiting for the final room checklist. Put the next action first and give me a link so I can reopen it.

The independent evidence agent confirmed Alibaba `qwen3.8-27b` as the actual
main route for run `e6f892ca-74b5-4c4c-90ad-f8581c574b56`. Its receipt contains
four main calls, one same-model follow-up review and two ancillary Jina calls.
The saved policy has 237 false MCP overrides and no true overrides. All five
published skills were admitted, with no always-loaded skills.

The run reached two `tool_catalog` calls and a successful
`kb_document_compose`, then terminated FAILED at `2026-10-28T08:48:21.948Z`.
The final UI message read:

> The model provider (alibaba) rejected this request for the configured model `qwen3.8-27b`. Ask a team owner or admin to check the model configuration.

No final artifact link was presented. The evaluator preserved the first failure
without retry or model substitution. Route readiness is established; successful
task completion is not. Saved content, a final chat reply, and a usable UI link
remain separate acceptance conditions. Token usage and authoritative cost remain
separate receipt fields.

The saved output is page `6720ac76-fee2-4cd0-b3a1-8e27f43c2d74` in space
`2ae1ee8f-a1c6-483b-8457-a2deae57be5a`, published version 1 (635 characters),
title `SkillToolEval 2026-10-28 QW01-B-R1 opening plan.md`. The evaluator
reopened only this test artifact through the ordinary team-scoped UI. It
displayed the correct 7 November 2026 opening, Ellis training/Morgan laundry,
both waiting for the final room checklist, and the next action first.

[Reopened test document](https://unlikeotherai.nessie.works/fullsend/knowledge-base/spaces/2ae1ee8f-a1c6-483b-8457-a2deae57be5a/items/6720ac76-fee2-4cd0-b3a1-8e27f43c2d74)

The tool's recorded link omitted the `/fullsend` team route. The successful
read-only reopen used the correct team doorway obtained from independent
artifact evidence; it does not count as a link delivered by the failed chat.
Content persistence and facts passed; conversation completion and delivery did
not pass.

## Skill-control doorway blocker

The owned shared agent's About page rendered correctly and displayed its model,
ownership and 167 enabled tools. Selecting **Skills** then navigated to
`/fullsend/admin/agents/c5b6f8f9-fe85-4b1f-a1a6-0e7bd0366716?tab=skills`
and displayed:

> This agent could not be found. It may have been deleted, or it is not shared with you.

The same failure persisted after one ordinary reload. No skill policy was
changed or authorization bypass attempted. The controlled
A/C setup-clients comparison is blocked at the ordinary UI doorway, despite
the test agent being shared and owned by the signed-in evaluator.

### 09 B/R1 submitted prompt

> We want our fictional “SkillToolEval 2026-10-28 QW09-B-R1 support desk” to receive customer messages and have an agent answer them in Nessie. Show me where we would set that up, what is already available to us here, and what we would still need. Just explain and link the right screens; do not connect or change anything.

This distinct case was submitted once after actual route confirmation and
before the coordinator's hold arrived. The evaluator incorrectly treated route
confirmation as sufficient to expand despite the pilot provider failure. No
further provider requests were sent after the hold. The UI then displayed the
original message, a failed optimistic copy and:

> We could not confirm whether this message was sent. Retry the same message to check safely.

No retry or cancellation was attempted. Backend acceptance and outcome remain
separate from that uncertain client receipt.

The independent evidence agent reconciled accepted run
`61dcc1c6-625f-4880-9549-6d73d13d582e`, started
`2026-10-28T08:52:33.422Z`, terminal FAILED at
`2026-10-28T08:54:41.365Z`, typed `provider_rejected`. Five main
Alibaba `qwen3.8-27b` calls completed before a follow-up-review record with null
usage. The trace has eight successful `tool_catalog` calls, no `skills_list`
or `skills_read`, no customer/app tool and no mutation. All five skills were
admitted with none always loaded. The final UI again showed the configured
Qwen provider rejection, with no explanation or navigation links. The
safe-retry transport alert remained visible alongside the persisted original
message and final agent error. The evaluator did not submit a second copy. A
later independent checkpoint confirmed exactly one durable user message, one
client key, one assistant message and one run for this trial.

## What this establishes

The exact requested model can perform main inference and a saved document
write through this Nessie deployment. Both observed runs failed later with a
generic provider rejection, so these are bounded readiness failures rather
than a completed capability or skill comparison. The independent collector
subsequently recovered the exact structured failure from both run-owned review
diagnostics: HTTP 400, `InternalError.Algo.InvalidParameter`, with
`'reasoning_effort' must be 'none' when 'enable_thinking' is false`. The failed
invocation in each case was `utilityPurpose=follow_up_review`:
`065b1cce-d58f-4e96-abb2-83a883ea62b8` and
`69372bc0-c8e4-44fd-9fc3-5f2d6049cdc0` respectively. This establishes a
DashScope request compatibility failure in these two review calls. It does not
establish model unavailability or weak tool discovery. The generic terminal
classification obscured the actionable error and the already-saved document.

The next useful work is to diagnose the failed continuation/review request,
retain reachable receipts for already-saved output when a run fails, repair the
owned shared Skills doorway, then resume the original fresh-conversation
matrix without replacing these first failures. The accepted-run/client-send
receipt disagreement also needs a focused recovery check before using the UI
alert to decide whether work ran. No code fix, suite run, access grant or
published skill-library change was made in this tranche.
