# Issue 1160: private work, publication and pairing audit

Audit baseline: `158cf610f` (2026-10-13), against the issue body and all four
comments visible at the start of this review. The issue contains a defect
checklist rather than separate linked GitHub subissues. The following server
repairs already exist in the baseline. No new residual defect was established
in these paths; the production workflow acceptance described in the issue
remains distinct from implemented safeguards.

The tests below were inspected as regression evidence. They have **not been
rerun by this audit** unless explicitly recorded in the validation paragraph.

| Checklist item | Current implementation | Existing regression evidence | Remaining acceptance |
| --- | --- | --- | --- |
| Agent assignment fails | `packages/team-admin/src/project-task-assignment.ts` separates `Task.assigneeAgentId`/`localAgentAssignment` from provider person mappings. `ticket-worker-source-owner.ts` hands the provider issue to an already linked private worker owner through ordinary writeback; refusals leave local assignment unchanged. | `packages/team-admin/test/board-source-local-worker.test.ts`, `board-source-worker-owner.test.ts`, `board-source-identity.test.ts` | The real ticket's intended local worker, provider assignee and synchronization must be read independently. |
| Private agent ticket admission and delegated attribution | `worker/src/control/private-ticket-work-admission.ts` and `packages/runtime/src/private-ticket-work-authority.ts` require the exact private owner home, selected team, explicit live board and persisted `Run.ticketWorkId` lineage. `packages/team-admin/src/ticket-actor-display.ts` and `ticket-work-view.ts` project the canonical owner and finite status to other readers without private agent/work/thread IDs. | `worker/test/db/private-ticket-work.test.ts`, `packages/runtime/test/private-ticket-work-authority-db.test.ts`, `packages/team-admin/test/ticket-actor-display.test.ts`, `api/test/ticket-actor-routes.test.ts` | Concrete owner/project/computer authority and an actual admitted `AgentTicketWork` run remain live acceptance, not proof from a displayed assignee. |
| Assignment lifecycle and synchronization races | `packages/runtime/src/agent-access.ts` excludes deleted agents for administrators too. `project-task-assignment.ts` repeats project/team/archive/assignment/provider-snapshot guards under the ticket lock. `worker/src/control/ticket-work.ts` refuses stale assignment events; `board-source-webhook.ts` reconciles explicit removal with a fresh provider read. | `packages/team-admin/test/board-source-local-worker.test.ts` (archive, project move, team move, deleted historical agent, rollback and provider handoff), `worker/test/db/board-source-worker-lifecycle.test.ts`, `worker/test/db/ticket-work-races.test.ts`, `api/test/private-agent-lifecycle.test.ts` | Production revocation and real provider event handling require acceptance against the intended work record. |
| Private worker read scope | `worker/src/run/pa-tools/private-ticket-authority.ts`, `ticket-context.ts`, `tickets.ts` and `ticket-labels.ts` restrict reads to the assigned ticket and its granted board. `ticket-hierarchy-lines.ts` removes parent/child details; `worker/src/run/execute/run-tool-admission.ts` withholds explicit unrelated conversation and memory reads. | `worker/test/db/private-ticket-work.test.ts` (unrelated ticket, epic, sibling board, label and counts), `worker/test/private-ticket-memory-admission.test.ts` | Run the real private work with the same confined tools; ordinary private chat is a different authority context. |
| Private worker move scope | `worker/src/run/pa-tools/private-ticket-authority.ts` checks a destination before move handling. `packages/team-admin/src/project-task-move.ts` repeats exact-board authority before provider or hierarchy work; `linear-managed-move-authority.ts` applies the durable private-work predicate to managed destinations. | `worker/test/db/private-ticket-work.test.ts` asserts sibling move refusal, zero provider writes and a successful assigned-board move. | Real managed-board movement remains part of the requested workflow acceptance. |
| Revoked work-thread metadata | `packages/team-admin/src/ticket-work-thread-read.ts` authorizes the private owner against the selected team, live disclosure and both historical/current ticket projects before `ticket-work-view.ts` returns the header. | `api/test/ticket-work-private-thread-routes.test.ts` covers ended history, revoked access, accessible rehome, inaccessible rehome and non-owner refusal. | Check the deployed owner read after actual project authority changes without reopening revoked content. |
| Inbound synchronization lock order | `packages/team-admin/src/ticket-publication-stage.ts` uses task then project. `board-source-apply.ts` and `board-source-remove.ts` take ticket rows before sorted project locks. | `packages/team-admin/test/board-source-publication-lock-db.test.ts` contends real publication staging with both ordinary inbound apply and explicit removal. | No live operation or production lock contention was induced by this audit. |
| Screenshot publication | `packages/board-source-linear/src/upload.ts` requests private provider-hosted assets (`makePublic: false`), validates destination hosts and rechecks authority before upload. `packages/team-admin/src/ticket-publication-approval.ts`, `ticket-publication-receipt.ts`, `ticket-publication-publish.ts` and `ticket-publication-authority.ts` bind an exact owner approval, actual continuation and destination before each external effect. | `packages/board-source-linear/test/upload.test.ts`; team-admin `ticket-publication-stage-db.test.ts`, `ticket-publication-binding-db.test.ts`, `ticket-publication-receipt-db.test.ts`, `ticket-publication-publish-db.test.ts`; `api/test/ticket-publication-preview-db.test.ts` | The issue explicitly leaves owner-approved upload and independent Linear image rendering unverified. No upload, comment, approval, grant or CTO restart was performed by this audit. |
| Publication and route races | `ticket-publication-stage.ts` serializes admission with ownership changes. `ticket-publication-cleanup.ts` claims cleanup before reading the final copy inventory. `ticket-publication-authority.ts` pins source/connection/route; `ticket-publication-route-fence.ts` lets expired unknown attempts cease blocking routes while `ticket-publication-effects.ts` retains late receipts without linking private copies or replaying the post. | Team-admin `ticket-publication-races-db.test.ts`, `ticket-publication-binding-db.test.ts`, `ticket-publication-settlement-db.test.ts` cover both lock winners, concurrent inventory, route changes, source removal, equivalent Markdown echo and late confirmed delivery. | Real publication remains an owner-approved acceptance item. An ambiguous provider outcome must be independently inspected, never blindly retried. |

## Confirmed pairing residual and repair

The baseline `executor/src/pairing-code.ts` returned `pairingCodeStatus` whenever
any pending record existed; an `expired` poll left that record intact. Repeating
the documented login therefore returned expiry indefinitely. Existing tests
cancelled explicitly before restarting and did not exercise that retry.

`89795753c` changes an explicit start to retire only a server-confirmed expired
attempt and prepare a fresh key/request. Waiting and claimed attempts, failed
polls, lost start responses and acknowledged replacement retirement are retained.
Three new retry regressions fail against the original implementation and pass
with the repair. On Maxis, the focused Turbo gate passed 16 tests with one
pre-existing Windows packaged-helper compatibility skip; all 16 executor and
dependency build/lint/typecheck/test tasks passed. No database tests or native
installer checks are implied by that checkpoint.

Inspection also found that the server's bounded 24-hour receipt sweep makes an
older pending poll fail before it can recover a successful claim. The follow-up
adds the original public key to the existing signed poll and recovers only its
canonical key-bound executor after serialization with mint/claim. Recovery
performs no activation, key change or permission mutation. No executor and no
live same-key attempt yields typed expiry; wrong proofs, revoked authority and
unrelated live attempts cannot disclose or restore a connection.

Follow-up validation ran on Maxis against the exclusively scheduled migrated
test database on Minis through the existing local tunnel. The focused Turbo
`test:executor-pairing` gate passed all 12 server tests (11 database cases and
one unit case), with no server skips. These include the actual retention sweep,
both missing-row outcomes, unrelated registrations, invalid proofs, revoked
connections, retained-client compatibility, canonical-key inconsistency and
actual concurrent minting under the same and different attempt IDs. The
executor gate again passed 16 tests with the same pre-existing Windows native
helper skip. All six focused test/dependency tasks passed; the four dependency
builds were cache hits. The extended executor/executor-manage build, lint and
typecheck closure also passed all 18 tasks at concurrency one. No production
identity or permission data, native installer or live publication was changed
or validated by these checks.
