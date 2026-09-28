# Outcome cooperation verification

Use the [testing standard](../standards/testing.md): migrate dedicated disposable
Postgres databases, export `DATABASE_URL`, and invoke tests through Turbo. The
worker database must be exclusive because the integration scenario drives the
real global delegation sweep. No production account or provider credential is
needed for scripted execution coverage.

## Automated contracts

- `api/test/inference-profile-revisions.test.ts`: owner API publication,
  concurrent approval, stable historical pins, guidance edits, route reapproval,
  zero/cleared cost estimates and tenant boundaries.
- `api/test/outcome-job-routes.test.ts`: original requester visibility, typed
  reads, no caller-supplied authority flags and chat-only completion.
- `api/test/outcome-job-access.test.ts`: exact current MCP descriptor/grant,
  checkpoint consumption once, replay refusal and recovery to planning before
  any setup has been approved.
- `packages/team-admin/test/outcome-jobs-db.test.ts`: setup proof, job-scoped
  configuration, live profile restrictions and lifecycle/service boundaries.
- `packages/team-admin/test/outcome-job-save-team-db.test.ts`: concurrent save
  creates one private ordinary coordinator, retains historical accountability,
  copies no job brief into reusable instructions and starts no run or trigger.
- `packages/team-admin/test/outcome-job-presenter-db.test.ts`: live source
  revocation, proposal/graph disclosure and agreement between Save's visibility
  and the ordinary agent edit authority enforced by its service.
- `worker/test/db/outcome-budget.test.ts`: approved budget across attached roots.
- `worker/test/db/outcome-cooperation.test.ts`: real queue/tool/return pipeline
  from the original conversation through Manager and Designer to one setup card,
  acceptance, specialist, temporary worker, nested return and final delivery.
  A Czech request and approval exercise the same path without intent keywords.

The full-pipeline fixture seeds the persisted human card response so it can
exercise prepared-action execution. Existing HTTP card-response suites own
the actual button-press claim and races. The fixture asserts that ordinary
agents do not exist before acceptance, the proposal contains a diagram,
approval survives a new root, temporary workers keep the job identity, and
ordinary assignments create no additional team approval.

## User surfaces

Run the existing admin `test:e2e:specialist-teams` suite headlessly with this
worktree's resolved ports. Its fixtures cover Models profile editing, the
proposal/job card, the shared diagram in chat and Sub-agents, responsive layout,
access Resume and lifecycle actions. Visually inspect screenshots rather than
treating the presence of a button as proof of a usable surface. Keep retained
screenshots and reports outside the disposable worktree.

## Acceptance limits

Scripted inference proves execution, authority, persistence and recovery; it
does not prove a live model chooses a useful team or that a remote business
operation happened. Before claiming a connected-provider workflow, verify the
actual connector/browser grant, supported operation, returned remote object and
its read-back state. Evaluate research, existing-board work and structured or
visual output separately. Existing Jev evaluation and configured abstention
semantics are unchanged by cooperation.
