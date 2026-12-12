# Other procedures that should participate in workflows

The user's scope includes business procedures outside the workflow system,
not only code that creates agent runs. This inventory complements
[the activation map](activation-map.md). Findings refer to the pinned source
revision in [the overview](overview.md), not deployed frequency or cost.

The distinction is between a configurable procedure, the reusable actions it
calls, and the protected runtime that executes it. Making every queue job an
editable graph would replace working state owners and weaken guarantees.

## Procedures to bring into the common workflow model

| Procedure today | Source and current durable owner | Proposed workflow and priority |
| --- | --- | --- |
| Clients responder eligibility, reading, composing, approval, sending | [clients-reply-run](../../../worker/src/control/clients-reply-run.ts#L95), [reply claims](../../../packages/team-admin/src/comms-reply-admission.ts#L125), [send gate](../../../worker/src/run/execute/clients-send-gate.ts#L12). Conversation revisions, stream/reply claims and send fences own correctness. | **First delivery:** incoming-message trigger → protected eligibility → selected actions/model → draft review/wait → authorized effect. Current full-agent loop becomes one selectable procedure. |
| Clients attachments followed by response | [attachment queue](../../../packages/team-admin/src/comms-attachment-queue.ts#L11), [SMS/MMS receipt](../../../packages/team-admin/src/sms-receipt-processing.ts#L54). Downloads are asynchronous; message arrival/wake does not guarantee bytes are ready. | Explicit wait/continue/failure choice on typed attachment-ready signals. Join attachment completion with other required inputs, including an exact human approval. Never block provider acknowledgement on download. |
| Clients handover and human routing | [automation pause](../../../packages/team-admin/src/comms-automation-pause.ts#L117) hardcodes pause, note and alert; [claim/assignment](../../../api/src/routes/customer-comms-conversations.ts#L333) is human-authorized. | Pause → record reason → notify an authorized person → wait for human resolution. Route/escalation policy is configurable only where granted. No automatic assignee or customer re-engagement workflow was found; those are potential new capabilities, not existing bypasses. |
| Public-comment processing | [intake](../../../packages/team-admin/src/comms-meta-comment-intake.ts#L207), [event admission](../../../worker/src/control/social-page-comment-event.ts#L82), [public send](../../../packages/team-admin/src/comms-meta-comment-reply.ts#L220). | Existing social trigger → classify/draft/suggest/authorized send. Keep separate public-reply scopes, caps and unknown-send receipts. Use the common runner while preserving comment storage. |
| Hosted agent inbox processing | [processing](../../../worker/src/control/agent-email/processing.ts#L35) owns leased indexing and reply-admission progress. | Arrival → source eligibility → optional index/semantic decision → bounded composition or agent → approval/delivery. Preserve current required indexing and source-generation revocation until explicit product policy changes them. |
| Contact enrichment and match suggestion | [Meta profile fetch](../../../worker/src/control/comms-meta-webhook.ts#L90), [contact judge](../../../worker/src/control/comms-contact-judge.ts#L30). Provider metadata and match suggestions are separate from message response. | Typed enrichment → optional semantic matching → human review. Never auto-merge contacts or confuse contact metadata with UOA human identity. Lower priority than responder unification. |
| Research lifecycle and delivery | [DeepWater worker](../../../worker/src/control/deepwater-worker.ts#L137), [report import](../../../worker/src/control/deepwater-report-import.ts#L243). Brief/report revisions and provider receipts remain authoritative. | Launch research → wait for result → review/approval where required → import → deliver. Reuse external research and report services; make retries/delivery deterministic and inference explicit. Next after core message flows. |
| Agent Store preparation | [subscriptions](../../../worker/src/worker-subscriptions-agent-store.ts#L7), [prepare](../../../worker/src/control/agent-store-prepare.ts#L82). Version claims and preparation findings own progress. | Prepare-version trigger → rewrite → structural/privacy checks → semantic review → settle/publish decision. Represent as a platform-owned workflow whose mandatory checks cannot be removed by an ordinary workflow editor. |
| Task Sets | [execute](../../../worker/src/task-sets/execute.ts#L107), [import](../../../worker/src/task-sets/import.ts#L16), [state](../../../worker/src/task-sets/state.ts#L11). Existing set/item/attempt/journal already forms a durable workflow. | Expose as a typed batch action with root provenance and completion signals. Reuse its processor first; no second batch loop. Optional model work belongs to the configured item processor. |
| Document ingestion and enrichment | [extract](../../../worker/src/control/knowledge-extract.ts#L147), [content subscriptions](../../../worker/src/worker-subscriptions-content-indexing.ts#L184). Immutable document versions/chunks and embedding state own progress. | Upload/publish → parse → chunk/embed → optional enrich/review → publish-ready notification. First expose required domain actions; configurable review/enrichment is a later workflow extension. Do not break baseline document readiness. |
| Post-run policy and optional memory extraction | [completion](../../../worker/src/run/execute/completion.ts#L224), [memory consolidation](../../../worker/src/run/memory-consolidation.ts#L76). Terminal/run-followup receipts remain authoritative. | Run-completed event → optional notify/learn/consolidate steps. Mandatory parent/goal settlement remains protected and executes even if optional follow-up policy fails. Memory extraction is an explicit paid step, not a hidden free task. |
| Catalog content review | [catalog-content-review](../../../worker/src/control/catalog-content-review.ts#L16). Snapshot digest, authority and lease bind findings to reviewed content. | Platform publication/check trigger → protected structural checks → bounded semantic review → review outcome. Preserve super-admin authority and scanner/rubric identity. Lower priority; not ordinary member-editable trust policy. |

## Domain actions to expose, without moving their state ownership

- **Synchronization/import:** board, CRM and provider sync handlers in
  [integration subscriptions](../../../worker/src/worker-subscriptions-integrations.ts#L155).
  Workflows can schedule an allowed refresh or react to committed changes and
  compose review/assignment steps. Credentials, provider cursors, import
  baselines, canonical object writes and reconciliation remain inside the
  domain adapter. A sync tick is not itself an instruction for an agent.
- **Dashboard data refresh:** [dashboard-refresh](../../../worker/src/control/dashboard-refresh.ts#L2)
  already reuses one cache/fetch path and needs no agent. Expose an authorized
  refresh/result action where useful; do not add an LLM around it.
- **Notifications:** attention, push and existing budget/announcement delivery
  handlers in [core subscriptions](../../../worker/src/worker-subscriptions-core.ts#L248).
  Compose business notices without an agent, while retaining provider send
  claims, target permissions and privacy-safe copy/data.
- **Provider send/delivery:** use existing mail/Clients reply admission,
  settlement and recovery rather than duplicating SMTP/Meta/Twilio dispatch
  in a workflow action. Receipt facts may signal workflow waits.
- **Explicit disposition:** human no-reply/undo disposition and automation
  resume ([dispositions](../../../api/src/routes/customer-comms-dispositions.ts#L16),
  [resume](../../../api/src/routes/customer-comms-automation.ts#L20)) can be
  represented as governed human steps. Do not silently grant their authority
  to a background workflow. The same applies to provider seen/typing signals.
- **Read/filing:** provider capabilities differ. No shared Clients mailbox
  move/label action was found; do not repurpose private-mailbox operations to
  fill that gap. SMS outbound attachments are currently unsupported. A graph
  offers only actions the configured channel and its grants actually support.

## Mechanics that remain protected infrastructure

The [worker sweeps](../../../worker/src/worker-sweeps.ts) include schedule
polling, queue/run recovery, lease renewal, dead-job reconciliation, send
claims, source/provider maintenance and session reclamation. They keep the
platform working when no user workflow is running. They must not depend on a
user-editable workflow, nor disappear when an automation is paused.

Keep database transactions, authorization and UOA membership revalidation,
credential rotation, budgets, quota/rate enforcement, identity provisioning,
provider authentication and mandatory legal/provider channel rules outside
editable business policy. A workflow may request an authorized domain action;
it cannot skip that action's required guards. In particular, this proposal
does not turn UOA-owned membership/profiles into workflow-owned local data.

Also retain queue/step fences, idempotency ledgers, checkpoint recovery,
retention/purge, vector/index maintenance, spreadsheet compaction and schema
migration as domain/runtime internals. A scheduled business follow-up moves
to the schedule-trigger system; a worker heartbeat or lease-expiry scan does
not. Recovery re-drives an admitted operation, not a new logical assignment.

## Model-cost opportunities and ordering

Identity, structural routing, fetching, joining, timestamps, waiting,
deduplicating, approval delivery, authorized sending and retry control should
not need inference. Semantic decisions such as “does this require a reply?”,
contact-match suggestions, content review and writing a response remain
explicit model actions. Embeddings still cost money even when the surrounding
workflow is deterministic.

Prioritize common Clients intake and the draft-only pilot, shared timers and
joins, other email paths, and direct starts. Then integrate research, Task
Sets and Agent Store preparation. Follow with optional document enrichment,
post-run learning and catalog review when they need configurable composition
or evidence shows repeated orchestration cost. Do not block the first useful
delivery on converting every background service.

The final mapping must account for every procedure above as migrated,
delegated to a domain action, or deliberately internal, with an explicit
owner and reason. A zero count of unknown direct Run creators alone does not
complete business-workflow unification.
