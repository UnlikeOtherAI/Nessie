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
| 09, setup/navigation | B/R1 | `36689c6b-f495-4e77-bd17-435ffbbe7e24` | Submitted once before coordinator hold; send receipt uncertain | Original message appeared, alongside a failed optimistic row and safe-retry alert; no retry |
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
remain separate acceptance conditions. Exact refusal details, token usage and
cost await actual receipts.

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
