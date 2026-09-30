**Verdict: CHANGES_REQUIRED**

The plan is well-grounded in the current code — nearly every "Current code and authority" claim checks out (verified below). But it has two P1 architectural omissions: it designs a durable import subsystem and a new parser dependency without acknowledging that both already exist in near-exact form, and it misses two DeepCRM contract facts that change the property-creation and idempotency design.

**P1 — Reuse: the durable import machinery already exists**
- `packages/knowledge/src/task-set-sources.ts` already implements the plan's exact execution shape: pinned source bytes, periodic fresh re-authorization during iteration, ordinal-based resume after restart, bounded pages, per-item idempotency keys and a disclosure sink — backed by durable `TaskSet`/`TaskSetItem`/`TaskSetAttempt` tables (`api/prisma/schema.prisma:10873`). `resolveTaskSetDocumentSource` (which the plan cites for the access check) is half of this same subsystem. The plan proposes building a parallel batch/claim/receipt stack without mentioning it — the "reuse, never fork" and "pause, plan a refactor, then reuse" failures Rule zero §4 and Code Quality name.
- Smallest amendment: add a short section deciding between extracting/sharing the task-set source-iteration + durable-ordinal pattern and a separate implementation, naming concrete differences (interactive per-row results, provider writes vs task items). Either answer is acceptable; silence is not.

**P1 — Parser: a third spreadsheet library, undecided**
- The repo already has two bounded parsers: streaming ExcelJS with ZIP-budget/encrypted-entry refusal in `packages/knowledge/src/task-set-workbooks.ts` + `task-set-xlsx.ts` and `task-set-csv.ts` (BOM/delimiter-sniffing CSV), and IronCalc in `packages/spreadsheet`. The plan mandates SheetJS 0.20.3 without weighing these.
- Smallest amendment: make the decision explicit. SheetJS is defensible — `.xls`/`.xlsb`/`.ods` coverage, and it reads cached formula values where IronCalc would *evaluate* formulas (which the plan rightly forbids) — but the plan must say so, state what happens to the existing task-set parsers, and pin the official-distribution tarball by integrity hash with a check that it resolves in the Production Image Docker builds (the partial-context failure AGENTS.md warns about).

**P1 — DeepCRM explicit-tier property creation can stall mid-import**
- `crm_attribute_define` is explicit-tier (`/Volumes/External/Projects/deepcrm.live/docs/mcp-surface.md:100`): it may answer `input_required` (an elicitation the one-shot `callInstanceTool` does not auto-answer — continuation must be supplied, `packages/mcp-manage/src/mcp-instance-call.ts:166`) or `APPROVAL_REQUIRED` needing a *different* admin/owner within 24 h. "Present their creation as part of the final import" can therefore block or be refused after rows are ready.
- Smallest amendment: create new properties at mapping-confirmation time as its own step with named elicitation/approval states (mirroring the existing `approval_required` handling in `api/src/services/comms/deepcrm-customer.ts` merge), and refuse import start until they exist — this is already implied by "property failures must be surfaced before any row writes"; make the approval case explicit.

**P1 — Provider idempotency keys unused**
- Every DeepCRM mutating tool accepts `idempotency_key`, replay-safe 24 h and principal-bound (`deepcrm.live/docs/mcp-surface.md:22`). The plan's "unknown outcome → uncertain, never auto-retry" is correct for HubSpot but weaker than DeepCRM supports; `batchId:rowOrdinal` keys make re-execution after timeout/crash replay-safe and shrink the uncertain class. `crm_record_create` also returns `DUPLICATE_FOUND`/`duplicates` candidates, directly feeding the plan's duplicate reporting.
- Smallest amendment: require per-row idempotency keys where the provider supports them, stored in the durable receipt; keep the uncertain path for HubSpot and for timeouts beyond the replay window.

**P2 — Minor**
- "Destination authority ID/version": `CommsCrmAuthority` has no version column (`api/prisma/schema.prisma:11500`) — bind to `updatedAt` or add one; say which.
- PR 1 adds a Contacts submenu doorway — cite `docs/navigation/overview.md` as required reading, per the navigation rule.
- SheetJS version claim is accurate (npm `xlsx` is stale at 0.18.5); keep the pin, add the integrity/CI-resolution note above.

**Verified as grounded**
- `POST /api/comms/customers` exists with no header doorway (`api/src/routes/comms/customer-read.ts:112`); `useCreateCustomer`/`useCustomerAuthorities` exist (`admin/src/facades/comms-crm/hooks.ts:17`).
- Typed `ScreenHeader.actions`, shared `Dialog`, and the no-CRM admin/ask-an-admin copy all exist (`admin/src/pages/comms/CommsContactsPage.tsx:97`).
- `ContactsTable` already renders `kind:'record'` CRM rows and the record detail route exists (`admin/src/router.tsx:315`), so the CRM-records view and post-create navigation are feasible without forking.
- GET directory across entitled teams with team-scoped cursors matches the plan's pagination rules; DeepCRM delegation, `personal_name`/`{full: value}` and multi-value shapes match the plan's provider claims.
- `sharedModelClient` + `attributionFromActorContext` is the real billed-inference pattern; `test:e2e:comms` harness exists for durable browser cases; the two-PR immediate-merge delivery matches the repo's green-merge workflow.

With the four P1 amendments folded in — each is a plan-section change, not a scope change — this is approvable.