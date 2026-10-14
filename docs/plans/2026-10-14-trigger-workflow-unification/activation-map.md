# Current activation map

Source baseline and scope are in [the overview](overview.md). Paths and line
anchors below refer to that baseline; later changes require rechecking them.
"Bypass" means bypassing the reusable trigger/workflow path, not necessarily
missing authorization, durability or deduplication.

## New work outside the reusable trigger dispatcher

| Source | Current chain and evidence | Refactor seam |
| --- | --- | --- |
| Human or agent message in a room | [message-agent-wake](../../../api/src/services/message-agent-wake.ts#L8) queues `orchestrate.decide`; [message-delivery](../../../worker/src/run/pa-tools/message-delivery.ts#L300) does likewise for agent-authored sends. [Orchestrate](../../../worker/src/run/orchestrate.ts#L263) applies structural/semantic engagement; [dispatch](../../../worker/src/run/orchestrate-dispatch.ts#L112) claims the thread and creates Run/Task/job. | `conversation.message_committed` → structural eligibility → optional engagement classifier → agent step. Direct-message/explicit-mention semantics remain explicit. |
| To-do Run now | [Route](../../../api/src/routes/agent-todos.ts#L385) → [agent-todo-run](../../../packages/team-admin/src/agent-todo-run.ts#L138), with authorization, slot claim or pending marker. | `agent_todo.run_requested`; scheduled to-dos already use triggers. |
| Executor launch | [executor-run-launch](../../../api/src/services/executor-run-launch.ts#L91) creates message, Run, Task, machine/session bindings and queue job. | `executor.launch_requested`, preserving exact requested operations and machine grants. |
| Product integration handoff | [integration-handoffs](../../../api/src/services/integration-handoffs.ts#L110) directly creates an interactive run. | `integration.handoff_requested`, with the original user and product receipt. |
| Global-agent brief and agent-to-agent delivery | [global-agent-brief](../../../packages/team-admin/src/global-agent-brief.ts#L128) and [agent-conversation-delivery](../../../worker/src/run/pa-tools/agent-conversation-delivery.ts#L87) claim/create runs. | A target-admission action; preserve sender run/tool lineage and any delegated human authority. |
| User Restart | [runs](../../../api/src/services/runs.ts#L353) authorizes a new run from the source message. | Explicit fresh replay request, distinct from Continue. Never make a retry silently create fresh work. |
| Hosted agent inbox response | [Inbound](../../../worker/src/control/agent-email/inbound.ts#L146) writes `EmailMessageProcessing`; [processing](../../../worker/src/control/agent-email/processing.ts#L137) gates/judges; [admitted-wake](../../../worker/src/control/agent-email/admitted-wake.ts#L62) creates the agent run. | A configurable workflow replacing the hardcoded processing procedure. |
| Shared Clients responder | [clients-reply-run](../../../worker/src/control/clients-reply-run.ts#L95) checks endpoint, assignment, pause, grant, routing and caps, folds pending messages and starts the agent. | Reuse these checks as typed admission; configure a workflow on the endpoint's existing responder setup. |

## Existing designed triggers with incomplete workflow coverage

| Source | Current implementation | Consequence |
| --- | --- | --- |
| Manual, schedule, interval, public webhook, open event | [Supported workflow trigger types](../../../packages/team-admin/src/trigger-type-availability.ts#L35); [scheduler](../../../worker/src/control/trigger-scheduler.ts#L246), [event dispatch](../../../worker/src/control/trigger-events.ts#L111), [API fire](../../../api/src/services/trigger-dispatch.ts#L112) select an agent or workflow target. | Keep these sources and deliveries; collapse the final target choice into workflow actions. |
| Ticket changes | [ticket-trigger-dispatch](../../../worker/src/control/ticket-trigger-dispatch.ts#L306) makes a structural decision; [ticket-work-run](../../../worker/src/control/ticket-work-run.ts#L245) owns work and starts an agent. | This is trigger-backed already. Preserve current human-authorized pickup, work ownership, machine/session authority and reminder cancellation. Do not restore retired quiet timers, ticket wake caps or offline-hours gates. |
| Document changes | [document-trigger-dispatch](../../../worker/src/control/document-trigger-dispatch.ts#L151) coalesces and checks access; [document-trigger-run](../../../worker/src/control/document-trigger-run.ts#L86) wakes a review agent or existing ticket work. | Preserve exact version, scope/readability, quiet period and agent-edit loop guard. Workflow support needs a domain adapter, not an allowlist edit. |
| Catalogued internal events | [internal-event-fire](../../../worker/src/control/internal-event-fire.ts#L198) deduplicates, checks scope/limits, folds kickoffs, then calls `startAgentRun`. | Extend target admission to workflows without losing atomic source fact + delivery, subject threads or confinement. |
| Public social comments | Only `social.page_comment` appears in the shipped [internal-event catalogue](../../../packages/schemas/src/internal-events.ts#L22). | Already a designed trigger, but agent-oriented. `finance.research_requested` is a fixture, not a production activation source. |
| Private connected-mail arrival | [comms-arrival-triggers](../../../worker/src/control/comms-arrival-triggers.ts#L42) emits `comms.email.received`; [private-mailbox-arrivals](../../../worker/src/control/private-mailbox-arrivals.ts#L23) uses saved triggers. | Already event-triggered, but workflows are explicitly denied by [arrival access](../../../worker/src/control/comms-arrival-access.ts#L63) and [workflow fire](../../../worker/src/control/workflow-trigger-run.ts#L58). |

## Message sources and email authority domains

### All current Clients inputs, not just email

| Implemented input | Current canonical intake | Trigger/workflow integration |
| --- | --- | --- |
| Shared email over IMAP | [mailbox sync](../../../packages/team-admin/src/comms-mailbox-sync.ts#L301) → new live inbound `CommsMessage` → Clients responder. | Common `clients.message_received` contract with email capability. |
| Facebook Messenger Page messages | [Meta intake](../../../packages/team-admin/src/comms-meta-intake.ts#L267) → deduplicated inbound `CommsMessage` → Clients responder. | Same event contract, preserving provider reply policy and echo/import handling. |
| Instagram professional-account DMs | Same Meta intake, scoped to the installed Instagram endpoint. | Same event contract and source-specific capabilities. |
| Twilio SMS/MMS | [receipt processing](../../../packages/team-admin/src/sms-receipt-processing.ts#L42) → deduplicated inbound message → attachment fetch/responder callback. | Same event contract; retain opt-out, retired allocation and attachment-readiness rules. |
| Public Facebook/Instagram comments | [comment intake](../../../packages/team-admin/src/comms-meta-comment-intake.ts#L207) stores comments and fires `social.page_comment`. | Existing distinct event schema, same trigger/workflow target contract; do not pretend a public comment is a private customer conversation. |

All three conversation intake implementations call `queueClientsReplyRun`.
Manual conversation resume reaches it through `wakeClientsConversation`.
Stored human notes, internal handover notes, outbound replies, provider echoes,
historical imports/backfills and delivery/status callbacks intentionally do
not count as fresh customer-message wakes. They can still reconcile delivery,
attachments or indexing. These distinctions must survive normalization.

At the audited revision, WhatsApp appears in schema vocabulary but is not an
implemented Clients inbound adapter. No Clients web-chat widget or arbitrary
public inbound-message API was found. Ordinary Nessie chat uses the separate
thread-message subsystem; Slack connected messaging, private provider email
and hosted agent email are also separate source domains. The target contract
must accommodate future adapters without claiming they already exist or
moving private data into Clients.

### Hosted Nessie agent mailbox

SES receipt identity and canonical stored messages precede the processing
claim. Malware/authentication/spam and bulk/list-header gates are structural.
The claim worker has bounded leases, attempts and recovery. It rechecks live
mailbox consent and exact source generation before inference and before wake.
Jev receives saved instructions and untrusted mail to choose reply/no-reply;
reply cases can then incur a separate main agent inference. Embedding/indexing
is another cost and continues for admitted no-reply mail.

This is not an ungated inbound agent call. The optimization target is the
fixed multi-stage procedure and the main agent's repetitive tool work.
See [processing](../../../worker/src/control/agent-email/processing.ts#L84),
[recovery](../../../worker/src/control/agent-email/processing-recovery.ts#L7),
and [the consent/generation contract](../../standards/agent-email-processing.md).

### Private connected Google, Microsoft and IMAP mail

Provider push is a synchronization hint, not an agent request. Sync commits
content-free arrival receipts, queue wake and checkpoint atomically; provider
message identity deduplicates arrivals. IMAP uses exact UID/UIDVALIDITY and
bounded folder reconciliation. Imports and pre-grant history do not grant
reply authority. A private IMAP account has no ambient team: the saved watcher
captures the team and live owner entitlement is rechecked.

The event contains identifiers/structural metadata, not subject/body. Current
delivery requires the exact owner's private home. A workflow installation
cannot inherit private authority just because an event mentions an owner.
See [webhook intake](../../../worker/src/control/comms-webhook.ts#L71),
[sync transaction](../../../worker/src/control/comms-sync-page.ts#L11),
[folder arrivals](../../../worker/src/control/mail-folder-arrivals.ts#L34),
[routing recheck](../../../worker/src/control/mail-automation-routing.ts#L7),
and [arrival authorization](../../../worker/src/control/comms-arrival-access.ts#L16).

### Shared Clients email, SMS and Meta conversations

Shared email intake uses [comms-endpoint-sync](../../../worker/src/control/comms-endpoint-sync.ts#L88)
to call the common Clients responder seam in the message transaction. SMS
[subscriptions](../../../worker/src/worker-subscriptions-clients.ts#L57) and
Meta [webhooks](../../../worker/src/control/comms-meta-webhook.ts#L81) use that
same seam. This includes provider readiness, a human assignee/pause, folder
actions, grant baseline, reply caps and source/current routing checks.

Shared mailbox settings do not create the personal routing triggers:
[mail-automation-settings](../../../api/src/services/accounts/mail-automation-settings.ts#L59)
only does that for non-shared accounts. Automatic versus draft reply is a
responder capability/policy, not yet an editable workflow graph. Preserve the
separate customer-visible output boundary and same-team management/grants.

## Continuations and signals, not new root assignments

| Cause | Current receipt/transition | Future treatment |
| --- | --- | --- |
| Card answer | [agent-card-response](../../../api/src/services/agent-card-response.ts#L371) resumes an exact waiting run; without that wait it goes through chat orchestration. | Correlated interaction signal; preserve the one-winner card claim. |
| Approval / tool approval | [approval-resume](../../../api/src/services/approval-resume.ts#L125) uses [run-resume-core](../../../packages/team-admin/src/run-resume-core.ts#L173). | Resume the frozen operation/checkpoint, not a new prompt or broader consent. |
| User Continue | [run-continuation](../../../api/src/services/run-continuation.ts#L92) claims a saved checkpoint. | Same logical assignment and budget; successor physical Run may retain new ID. |
| Goal progression / resume / amended goal | [goal-dispatch](../../../worker/src/run/outcome-jobs/goal-dispatch.ts#L19) and [goal-service](../../../packages/team-admin/src/goal-service.ts#L243) enforce owner/revision/cursor. | Workflow-owned continuation policy. Ordinary chat must not become an autonomous goal. |
| Durable delegation and fan-in | [dispatch](../../../worker/src/run/delegation/dispatch.ts#L180) creates a scoped child; [return](../../../worker/src/run/delegation/return.ts#L152) resumes its parent. | Child step and correlated completion; inherit capability/model/budget limits. |
| Automatic checkpoint continuation | [continuation](../../../worker/src/run/execute/continuation.ts#L115) claims source checkpoint and queues successor; Goal-owned runs use their own owner dispatcher. | Explicit workflow continuation policy, with current depth/capacity limits. |
| Conversation check-back | [agent-reminder-fire](../../../worker/src/control/agent-reminder-fire.ts#L66) claims the due reminder and wakes as agent, with no effective user. | Durable timer signal into the prior authorized workflow; never silently adopt a user identity. |
| Ticket follow events, coding-session outcomes, reminders | [ticket-work contract](../../standards/ticket-work.md) distinguishes human-authorized starts from existing-work continuation. | Keep work ID and rebuild current state; do not replay the original pickup as a new job. |
| DeepWater result | [deepwater-wake](../../../worker/src/control/deepwater-wake.ts#L129) wakes the original request context. | Correlated research completion; no second research request. |
| Held credits, crash, queue redelivery | [held-run-credit-budgets](../../../api/src/services/held-run-credit-budgets.ts#L89), [run-credit-budget](../../../worker/src/control/run-credit-budget.ts#L78), [run-recovery](../../../packages/db/src/run-recovery.ts#L124). | Recover the same admitted work, with existing fences/receipts and current authority. |

## Separate inference lanes that must be included in accounting

Task Sets are a durable structured processor, not another `run.execute`
subscriber. Explicit [start/resume/retry](../../../packages/team-admin/src/task-set-controls.ts#L64)
drives the set. [Item admission](../../../worker/src/task-sets/admission.ts#L23)
creates Run/Task/Attempt; [the processor](../../../worker/src/task-sets/processor.ts#L88)
executes its own inference with pinned inputs and a step journal. Imports and
[sweeps](../../../worker/src/task-sets/state.ts#L18) re-drive the same set, and
delivery retries need not repeat model work. Preserve that engine behind a
typed workflow action before considering any deeper consolidation.

[Inline delegate](../../../worker/src/run/delegate.ts#L288) and
[history lookup](../../../worker/src/run/history-lookup.ts#L190) invoke bounded
helper loops inside a parent tool call, without creating an independent Run
or queue job. They inherit the parent step's activation provenance and costs.
Consolidation, extraction and embeddings can also incur model costs without
being new conversational-agent activations. Notification-only jobs and raw
provider sync are not agent starts.

## Reusable engine and real gaps

- [Shared queue](../../../packages/db/src/queue.ts#L140) already supports
  transactional enqueue, idempotency, credit admission and run/job linkage.
  [Thread serialization](../../../packages/db/src/thread-serialization.ts#L32)
  serializes/folds work; [startAgentRun](../../../worker/src/control/agent-run-start.ts#L81)
  serves some, but not all, callers.
- [Workflow trigger start](../../../worker/src/control/workflow-trigger-run.ts#L34)
  already writes delivery/run, applies overlap and pins the graph.
  [Graph pinning](../../../packages/team-admin/src/workflow-graph-pin.ts#L3)
  prevents live edits changing an in-flight graph. An immutable published
  `WorkflowVersion` table is still absent; an installation version number is
  not that contract.
- The actual graph is ordered `steps[]` with guards and classifier paths,
  not a general DAG. Paths do not rejoin. Implemented step families include
  `tool_call`, `transform`, `message_send`, `environment_launch`, `agent_task`
  (`agent` alias), and `classify`. A tool step is only as deterministic as its
  tool. Inspect [executor](../../../worker/src/control/workflows.ts#L762) and
  [graph contract](../../../api/src/contracts/workflows.ts#L35).
- Explicit reusable wait/approval/human-input nodes, per-step retry policy,
  richer error routes, governed connector calls and nested workflows must
  not be assumed present because the August plan describes them.
- [Classifier attribution](../../../worker/src/control/workflow-classify.ts#L100)
  needs person/team authority. [Trigger starts](../../../worker/src/control/workflow-trigger-run.ts#L88)
  currently use the installation service actor. Existing manual classifier
  success therefore does not prove unattended classifier support.

## Completeness method and limits

The audit traced `run.create`, `startAgentRun`, `claimThreadRunOrPend`,
`enqueueRunExecution`, `orchestrate.decide`, `runAgenticLoop`, Task Set and Goal
dispatch, and raw SQL inserts into `runs`/`queue_jobs` across API, worker and
shared packages, excluding fixtures/tests. Raw queue inserts resolved to the
shared queue primitive. Caller chains and existing standards were inspected;
file naming alone was not treated as evidence of an activation.

This covers source families in the pinned repository. It does not prove which
ones are enabled in a live tenant, their frequency, deployed revision, cost,
or unmerged work in another session. A runtime coverage report and static
creator ratchet are part of the migration, rather than a claim of exhaustive
production measurement now.
