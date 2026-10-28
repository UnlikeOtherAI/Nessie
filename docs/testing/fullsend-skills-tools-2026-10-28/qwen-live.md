# Qwen 3.8 27B live evaluation

This records the Qwen tranche of the user-authorized FullSend evaluation. It is
an execution record, not a product change or a test-suite run.

## Controls and readiness

- Team: FullSend, `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- Requested and selected route: Alibaba Cloud Model Studio, `qwen3.8-27b`.
  The picker selection alone does not prove the inference route.
- Agent: **SkillToolEval 2026-10-28 QW B**, shared with the team; actual agent ID
  awaits independent evidence.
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
| 01, operations document | B/R1 | `b6c630a9-9b2a-4a5b-b371-cd3f33bce784` | Submitted; route proof pending | Pending |
| 03, projects | — | — | BLOCKED: existing project-operation grant absent | Not run |
| 07, connected issue | — | — | BLOCKED: no isolated connected fixture | Not run |
| 08, local file | — | — | BLOCKED: permitted computer offline | Not run |
| 10, isolated denial | — | — | NOT RUN: no isolated denial fixture needed | Not run |

### 01 B/R1 submitted prompt

> Save a short operations note in our documents called “SkillToolEval 2026-10-28 QW01-B-R1 opening plan”. Our fictional Willow Hotel opens on 7 November 2026. Ellis owns training, Morgan owns laundry, and both are still waiting for the final room checklist. Put the next action first and give me a link so I can reopen it.

The pilot gates expansion on independent proof of the actual main inference
route. Saved content, a final chat reply, and a usable UI link are separate
acceptance conditions. Unknown timings, token usage, cost and route metadata
remain unknown until actual receipts are available.
