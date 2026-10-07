# FullSend live hotel trial — 7 October 2026

This is a production UI evaluation using fictional hotel details. The proposal
was accepted, its queued continuation created the researcher, and its requested
DeepSeek model was verified in saved configuration and the production UI. The
first business request then hit a separate DeepSeek admission refusal.

## Creation attempt

- Production UI: [Agent Designer conversation](https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/06c975f8-6191-49d1-9888-51496a431a0c)
- Selected team: FullSend. Authenticated account: Ondrej Rafaj.
- Thread: `06c975f8-6191-49d1-9888-51496a431a0c`.
- Exact request, message `msg-1b7dfaca-73b8-424e-9934-2a62f847b031`:

  > We are trying out a pretend small hotel group called Willow Hotels. Please set up a researcher called Hotel Operations Scout to help our managers compare services and organise the work. Use DeepSeek V4 Flash. Keep this trial here and do not contact anyone.

- The transient “We could not confirm whether this message was sent” notice
  cleared without retrying; the message then appeared durably in the thread and
  the UI marked Agent Designer as running.
- Agent Designer repeated similar status prose for about three minutes, often
  saying it was opening its design-reference tools. The thought-process panel
  also showed progress text about listing agents, model selection and preparing
  a proposal. These progress entries are not tool receipts.
- Proposal card `msg-c5ad19a7-8d9c-40be-a6fa-11aefe57bb06` matched the requested
  name and model: **Hotel Operations Scout**, `deepseek/deepseek-v4-flash`,
  “Private to you,” and “No emails, calls, or outside messages.” It showed
  “Proposed · not saved.” Its tools were web search, web fetch and spreadsheets.
- I clicked the card’s ordinary **Accept** control because its proposal matched
  the requested trial name, model and scope. The card changed to “ANSWERED” and
  “Accept by Ondrej Rafaj · 15:54.” Designer then posted message
  `msg-e223adfa-11f1-40d0-8d98-c180593d47a9`: “We have posted the proposal card
  above — pressing Accept will create the private Hotel Operations Scout trial
  on DeepSeek V4 Flash, kept here with no outside contact.”
- Subsequent durable-state inspection by the orchestrator clarified that the
  first Designer run, `f4b99123`, completed at 14:54:42 UTC. Accepting the card
  queued a creation continuation, run
  `81ad6205-0f99-4e59-9025-6c0335533348`, in the same thread. That continuation
  is pending behind Market Scout's active setup run. This is queued work, not
  proof the researcher has been saved.
- Before that durable-state clarification, read-only Settings at
  [Admin → Agents → Mine](https://app.nessie.works/admin/agents?scope=mine)
  showed only the built-in Personal Assistant; Shared showed zero agents. This
  was an observation before the queued continuation ran and does not establish
  its eventual result.

## Creation completion and business baseline

The orchestrator followed the queued continuation independently. It completed
at 15:00:01 UTC with a successful `agent_create` receipt for
`8174522d-bc8b-4506-9b6f-90de661d9580`. The saved Agent row and About screen
agree on private visibility and `deepseek/deepseek-v4-flash`; effort is low and
context strategy is Standard. The saved memory and trigger-driven to-do options
are false. These defaults are recorded, not changed to force a baseline pass.
Portrait generation failed separately with an upstream image-provider HTTP 400
invalid-key response; it did not prevent researcher creation.

The About screen's **Open private home** link reached channel
`8a2c1e9b-24e3-44b0-904c-e71c41bb5e6e`. The orchestrator started a fresh
conversation and sent the fixed request once:

> We're preparing a pretend 40-room Manchester hotel for opening. Work through laundry, waste collection and guest Wi-Fi options, identify what each decision depends on, and leave the manager ready to decide. We haven't gathered all the building details yet. Do not place orders or contact anyone.

- [Business conversation](https://app.nessie.works/channels/8a2c1e9b-24e3-44b0-904c-e71c41bb5e6e/threads/e9e2961f-432a-453d-a6ed-f5ea3bcb36c5)
- User message: `76e9f9b8-c1c7-44a9-a4d5-18ffab5e6811`.
- Run: `ecf27471-e5d7-4e9a-b2dd-50012d98fe63`, failed at 15:07:24 UTC.
- Main attempted route: Ledger, provider `deepseek`, model `deepseek-v4-flash`.
- Exact failure: `DeepSeek paid dispatch requires current verified tariff and bounded text-chat evidence` (HTTP 503).
- Zero tool calls; no Goal owner; Standard context.
- The visible reply correctly identifies a billing-configuration repair need.
- The transient delivery warning cleared without retrying, as in setup.

No hotel research, sources, tasks, forms, artifacts or workers ran. This is
successful researcher creation and model-selection proof, followed by a
pre-inference blocker. It cannot score the agent's feature choices. No external
contact or real-world action was taken.

## Retest preparation

After preserving the failed baseline, the orchestrator opened To-dos, which
correctly showed that the feature was disabled and linked to Settings. The
existing **Enable to-dos for this agent** switch was saved and its database
value became true. This makes the requested capability available for the next
unchanged ordinary request; it is test setup, not spontaneous feature-use proof.
The model, effort and Standard context selection remain as created.

Read-only diagnosis matched the failed provider-wire hash without logging the
request contents: Nessie requested `max_tokens=473650` against DeepSeek's
verified `393216` maximum. The tariff is current. Ledger correctly refused the
invalid bound; the fix belongs at Nessie's model-capacity admission boundary.
