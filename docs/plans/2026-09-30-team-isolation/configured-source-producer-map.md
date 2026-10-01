# Configured source producers still required for cutover

This bounded source audit covers the seventeen kinds accepted by AUTH204 and
`captureConfiguredSourceAuthority` on API checkpoint `c61ee8a25`. It includes
Prisma mutations, literal SQL INSERTs and the shared functions reached from
API routes and Personal Assistant tools. It is a work map, not evidence that
these production producers are wired. No production caller of the runtime
capture function is present in this checkpoint.

The fixed contract is
`captureConfiguredSourceAuthority(kind, sourceId, sourceGeneration)`.
It independently refreshes the original admitted human source and asks AUTH204
to bind that exact persisted source generation. Returned `id` and `fence` are
original grant comparisons, not a new caller-selected identity. Source fields
remain captured by the native fixed operation; serving code must not write
`sourceAuthorityRef` or `sourceAuthorityFence` itself.

## Mutation and publication boundary

The normal resource entitlement check and actual source mutation come first.
The DB derives generation one on INSERT and increments generation for the exact
configuration/lifecycle fields registered by migrations1014,1017 and1019.
Capture must use the resulting persisted generation, not a guessed increment
or a supplied actor/owner tuple. AUTH uses a separate restricted pool: it cannot
see an uncommitted source inserted in the serving transaction. The connected
producer must therefore commit the authorized mutation, capture under the same
retained original admission, and only then publish work. A source whose capture
fails stays unclaimable; it must not enqueue or enter provider work through a
fallback source.

Explicit configuration changes, approval/resume and reauthorization must
refresh the original source before and after their awaits, and capture the
new committed generation when it is active. Pause/disable/terminal changes
retire old authority rather than replacing it with a current owner. Ordinary
progress writes cannot mint a new human grant. The existing generation guard
also invalidates selected pause/resume and terminal-resurrection transitions;
the connected tests must exercise those exact registered fields rather than
assuming every status update is bookkeeping.

## Source families and connected entry points

Paths in the table are production producer/edit seams to change, rather than
every scheduler or presentation reader. Root owns the shared capture tranche;
API owns its route/service continuations. Worker-only originating mutations
require their genuine retained execution lineage and coordination with root.

| Kind / source table | Production create and edit seams | Capture boundary and ownership |
| --- | --- | --- |
| `agent_trigger` / `agent_triggers` | `packages/team-admin/src/trigger-create.ts`, `workflow-trigger-create.ts`, `trigger-internal-event-write.ts`, `trigger-lifecycle.ts`; API `routes/triggers.ts`, `routes/workflows/installations.ts`, `services/trigger-reauthorize.ts` | Shared create/edit and explicit API reauthorization before trigger publication. Agent owner or installation author attribution is only the native entitlement comparison; it never selects a newer SID. Root/shared plus API reauthorization. |
| `workflow_installation` / `workflow_installations` | `packages/team-admin/src/workflow-authoring.ts:installWorkflowTemplateForActor`; API `services/workflow-templates.ts:updateWorkflowInstallation`; PA `worker/src/run/pa-tools/workflow-authoring.ts` | Commit active installation and actual pinned graph/bindings, capture, then make its work reachable. Template creation alone is not a configured installation. Root/shared plus API edit. |
| `outcome_job` / `outcome_jobs` | `packages/team-admin/src/outcome-job-authority.ts:createOutcomeJob`, `outcome-job-setup.ts`, `outcome-job-lifecycle.ts` | Original requester and approved setup revision; setup approval and lifecycle resurrection cannot reuse an old generation. Root/shared. |
| `task_set` / `task_sets` | `packages/team-admin/src/task-set-write.ts`, `task-set-controls.ts`, `task-set-items.ts`; API `routes/task-sets.ts` | Source/output/processor/disclosure configuration and explicit resume, before `enqueueTaskSet`. Item progress is not an authorizer. Root/shared with API caller continuity. |
| `agent_todo` / `agent_todos` | `packages/team-admin/src/agent-todo-instances.ts:createAgentTodoFromTemplate`, `createStandaloneAgentTodo`, `materializeScheduledAgentTodosForRun`; API `routes/agent-todos.ts` | Actual creator, template version and trigger/thread pins. Materialization must retain the original scheduled source rather than borrowing the current person. Root/shared. |
| `agent_reminder` / `agent_reminders` | `packages/team-admin/src/agent-reminders.ts:setAgentReminder`; PA `worker/src/run/pa-tools/check-back-in.ts` | Native actor comparison follows the original `createdByRunId` effective human principal. Existing autonomous/null-human reminder branches have no approved human-capture substitute; resolve a fixed original non-human source contract or refuse them. Root/shared plus worker producer. |
| `ticket_work` / `agent_ticket_work` | `worker/src/control/ticket-work.ts`; `packages/team-admin/src/ticket-work-teardown.ts`; `packages/executor-manage/src/executor-standing-policy-lifecycle.ts` and `ticket-work-machine-return.ts` | Actual original start-work authorizer, trigger/policy and thread. Automatic standing-policy creation must retain its original configured grant. No current board owner adoption. Root/shared plus worker originating INSERT. |
| `gmail_action` / `gmail_draft_actions` | `packages/team-admin/src/gmail-drafts.ts`, `gmail-draft-dispatch.ts`, `gmail-draft-discard.ts` | Capture actual credential owner and exact draft revision before delayed send publication/provider effects. A provider draft-ID or revision change advances configured generation; send claim bookkeeping cannot invent a new owner. Root/shared. |
| `dashboard_source` / `dashboard_data_sources` | `packages/dashboard/src/services/dashboard-sources.ts`, `dashboard-static-source-storage.ts`; API `routes/dashboards.ts` | Original source authority and exact credential/transform/refresh configuration before refresh scheduling; retained attachment work rechecks the same source. Root/shared dashboard module plus API routes. |
| `board_source` / `board_sources` | `packages/team-admin/src/board-source-structure.ts:createBoardSource`, `updateBoardSource`, `putBoardSourceMappings`; API `routes/board-sources/sources.ts` | Actual creator and admitted connection/container/mappings before scheduling or webhook activation. Worker health/sync/webhook progress and at-rest rotation do not acquire a human grant. Root/shared plus API external-provider continuation. |
| `comms_connection` / `comms_connections` | API `routes/comms/persist.ts`; `packages/team-admin/src/comms-credential-coordinator.ts` | Real original OAuth owner and committed status/scopes/capabilities before the connection history job is publishable. The existing transaction seeds a history job, so publication must be reorganized around successful fixed capture. API persist plus root/shared credential lifecycle. |
| `comms_endpoint` / `comms_endpoints` | API `routes/customer-comms-endpoints.ts`; `packages/team-admin/src/comms-meta-connect.ts`, `comms-meta-connections.ts`, `comms-endpoint-room.ts` | Monitor/sender activation and actual room/provider/credential relations; sender/monitor attribution is not admission. Capture each resulting active endpoint separately. Root/shared plus API customer endpoint. |
| `comms_meta_page` / `comms_meta_page_connections` | `packages/team-admin/src/comms-meta-connect.ts:completeCommsMetaConnect`, `comms-meta-connections.ts`, `comms-meta-health.ts` | Original connecting person retained across provider discovery/consent and committed page/Instagram/scopes/tasks. Worker verification and health changes must not choose a replacement person. Root/shared plus API OAuth doorway. |
| `product_integration_run` / `product_integration_runs` | Literal SQL `packages/runtime/src/integration-runs.ts:createDeepWaterResearchRun`, `deepwater-brief-run-insert.ts:insertDeepWaterBriefRun`; API/worker DeepWater callers and `deepwater-brief-actions.ts` | Exact requester or original human execution, source scopes/disclosure and action input, before the product job is published. Idempotent origin-key replay proves no new authorizer. Autonomous agent origins cannot be converted to a human through JSON. Root/shared runtime producer plus API/worker callers. |
| `product_team_enablement` / `product_team_enablements` | Literal SQL API `services/integrations.ts:setProductTeamEnablement`, `services/deepwater-activation.ts`, `services/deepcrm-activation.ts`; `packages/mcp-manage/src/deepcrm-projection.ts`, `deepcrm-sync-state.ts`; API `routes/integrations/products.ts` | Fresh original administrator and exact real Team/configuration after enablement commit. Existing protected `IntegratedProduct`/retired Team-project SQL requires API correction too. DeepCRM permitted health-only metadata exclusions are exact native fields, not a blanket metadata waiver. API transition plus root/shared projection. |
| `ticket_policy` / `executor_standing_policies` | `packages/team-admin/src/standing-policy-prepare.ts`, `standing-policy-confirm.ts`, `standing-policy-trigger-edit.ts`; `packages/executor-manage/src/executor-standing-policy-lifecycle.ts` | Preparing is inactive and cannot capture. Actual human confirmation creates `live` authority, captures the committed generation, then permits queued work; current confirmation queues inside its transaction and needs a coherent publication change. Root/shared and executor module. |
| `mailbox_send_action` / `mailbox_send_actions` | `packages/team-admin/src/mailbox-send-actions.ts` | Actual original owner/connection/idempotent content fingerprint before dispatch or SMTP bytes. Existing stream-claim checks remain additional fences, never human admission. Root/shared. |

## Required proof and remaining delivery boundary

For every changed family, demonstrate an actual restricted positive under its
normal human/PA doorway, same-Team source visibility and one genuine grant.
Hold native locks to prove original SID/generation or configured grant
retirement prevents publication and provider effects. Exercise changed
configuration, pause/resume, duplicate retries and actor/Team mismatch without
old-grant reuse. Families with provider/OAuth awaits additionally retain their
original source/credential use through those awaits. Queued work may capture
only through its existing genuine original job/sweep metadata branch, never a
free run ID, launch-origin JSON, latest session or membership lookup.

Historical rows require deliberate reauthorization under their normal resource
rules or remain sealed. This map adds no automatic backfill, no local UOA
membership writes, no scheduler fallback, and no claim that DISPATCH311 is
production functional before these producers are connected and proved.
