# Linear managed boards

Tracker: [Nessie #1160](https://github.com/UnlikeOtherAI/Nessie/issues/1160).

## Provider discovery and existing-source rescue

The adapter discovers every team project and workflow state with independent paginated cursors. Project lifecycle and archive flags let setup offer active projects without creating boards for planned, completed or archived projects. Distinct workflow IDs remain distinct even when names coincide. Missing or repeating cursors fail discovery instead of silently truncating it. Provider project IDs join the normalized issue fingerprint, so project changes are observable independently of status changes.

An existing incremental checkpoint without `openIssuesBackfilled` performs one rescue pass for old open issues. The predicate remains the connected Linear team AND (nonarchived, nonterminal issues OR the existing updated-at window). The archive constraint applies only to the open branch. The marker advances only after every issue page; comments preserve it. Old issue timestamps cannot rewind the terminal history window. Canceled and duplicate issues retain terminal lifecycle semantics.

Minis verification: `pnpm exec turbo run test typecheck lint --filter=@nessie/board-source-linear --filter=@nessie/board-sources --concurrency=1`: 72 tests passed (44 Linear, 28 shared source), zero skips; 16/16 Turbo tasks passed. This checkpoint does not implement or claim the managed setup, routed aggregate view or exact-column moves yet.

## Approved remaining boundary

Each issue retains one canonical task, source identity, history, owning project and home board. Explicit provider-project routes choose its home; an explicit General fallback covers unprojected issues. All is a display projection that intersects live selected-team and canonical-project access before content, counts and pagination. It never grants work or changes task ownership. Source/column metadata must apply the same access boundary.

Managed columns follow exact provider workflow IDs automatically, including renames, reorderings and safe retirement. Linear workflows belong to teams, not projects. Invalid target columns must be disabled for pointer and keyboard moves and refused by the server. Routing changes must share the canonical task-before-project lock order and refuse unsettled publication while preserving ticket IDs/history and ending old work authority. Live configuration remains the orchestrator's responsibility; no customer key or routing classification is stored in this evidence.

Primary API references: [Linear filtering](https://linear.app/developers/filtering), [generated SDK schema](https://github.com/linear/linear/blob/master/packages/sdk/src/_generated_documents.ts).

## Setup and board UI contract

The existing source Settings surface is the doorway. Its source record supplies `projectId` (the original source anchor) and `id`; these identify `GET` and `PUT /api/projects/:projectId/sources/:sourceId/linear-boards` even while a person is looking at a routed or aggregate board in another project. Discovery decrypts the saved connection server-side; setup never needs another key. Both methods require the actual connection owner and live selected-team standing. Discovery returns `LinearBoardSetupRecord`: nullable configuration, every discovered provider project with lifecycle/archive flags, and workflow state names/IDs. Offer only `started` and nonarchived projects for new routes; retain existing inactive routes with their current mapping and explanation.

`PutLinearBoardConfigBody` contains `aggregate`, `fallback` and `projectRoutes`, each choosing a Nessie project, nullable existing board ID and board name. Each route adds the provider project ID. `projectIds: null` keeps whole-team import; a nonempty list selects provider projects and each selected project must have a route. States are automatic and are not an editable setup field. A null board ID reuses the retained managed destination or creates a separate board; native defaults remain available. All must remain distinct from every owning board.

`BoardRecord.managedSourceId` identifies provider-managed boards. Their columns carry `sourceStateRetired` and existing exact `stateBindings`; empty retired generic columns are omitted by the board reader. Manual column creation, editing and deletion return `COLUMN_MANAGED`. A task retains its canonical `projectId` and `boardId` even on All. Its external link carries `validStateIds`; call shared `managedColumnTargetState(task.externalLink, column, board.managedSourceId)` for pointer and keyboard eligibility. A null result disables the target; the same exact rule will guard server movement. `SOURCE_MANAGED_COLUMN_REQUIRED` tells status-only callers to choose an exact managed column.

All readers filter canonical project access before pagination and source counts. Public source records expose only the managed marker, not route configuration. Setup configuration and provider project discovery remain owner-only. Managed source owner display resolves through the existing canonical UOA directory. Existing legacy source/connection/profile storage outside these changed projections remains a separate API-backed migration boundary; this tranche does not claim a full identity-store cleanup or add compatibility profile copies.

## Backend prerequisite verification

Minis tested committed source only, with the isolated `nessie_linear_boards_sol` database and compiler concurrency one. At `01d5c4c74`, Prisma generation and all 502 migrations passed; team-admin build and typecheck passed. `test:linear-managed` passed 8/8, `test:ticket-source-work` passed 45/45, and schema/target tests passed 5/5, without skips. The managed gate exercises actual inbound apply and removal against publication staging barriers, automatic state reconciliation, source-owned projections/counts, canonical destination fields, setup adoption and ownership races, and stored comment actor preservation.

At `3997f8a58`, targeted ESLint, API typecheck and worker build passed. The final route fixture correction at `485a35c5f` passed targeted ESLint and `node --test --test-concurrency=1 --import tsx api/test/linear-board-setup-routes-db.test.ts api/test/board-source-sources-routes.test.ts packages/team-admin/test/board-column-emoji.test.ts`: 11/11, zero skips. Owner-only discovery/configuration, selected-team denial, immediate native revocation, bound-UOA missing-identity refusal, connection reuse, and managed semantic-search membership are covered.

Automatic polling schema refresh, exact-state provider movement, the user-facing setup and disabled move targets, and rendered acceptance are still required before delivery. No managed setup or routing change has been applied in production.

## Polling and lifecycle checkpoint

`18521a2fb` passed targeted lint, build/typecheck and 12 managed database tests on Minis. Default-home materialization preserves live local work; a real ownership change or excluded route ends the old work and restores the valid provider-human assignment. Exact terminal state placements remain readable without granting work.

At `f18a66352`, targeted lint, 16 prerequisite build tasks, team-admin typecheck and 14 managed database tests, 44 provider tests, API typecheck and worker build passed. The polling fixture authentication correction at `749215b30` then passed lint and all five focused worker database tests without skips. Incremental polling refreshes new/renamed/retired exact workflow columns even when no issues changed and refuses provider access after owner revocation. Managed manual-state mapping changes are refused; absent provider project metadata remains unknown rather than becoming an unprojected issue. Canceled/duplicate workflow terminality is distinct from actual provider archival, preserving visible exact terminal columns.

Exact-state effects and rendered setup/move acceptance remain pending; this checkpoint does not claim production configuration.

## Exact-state and canonical activity checkpoint

The existing write-back factory now supplies managed column effects to API and worker callers. Moves retain canonical task/home ownership even through cross-project All. Exact state IDs select the provider mutation independently of lifecycle category, including duplicate names and release states sharing `done`. The canonical task/project/source lock order surrounds live caller, source owner, route and workflow checks. A final connection check refuses a repointed destination, revoked connection or rotated captured credential before the effect. The provider window is bounded below the database transaction timeout; an accepted provider effect followed by local failure requires reconciliation rather than claiming remote rollback or blindly retrying.

Managed mapped title/detail/deadline/label and provider-human assignment edits share that effect path. Field edits retain placement order and local worker ownership; source reconciliation retains existing home/All placements instead of deleting and recreating them. Generic category-only source writes are refused. Inbound comment insertion/edit/removal now locks and validates the current canonical task route and owner, preserves actual Nessie comment authorship, and dispatches work in the canonical project. Worker activity notifications also use the current canonical project rather than the source's original anchor.

At committed `54e9697b7` on Minis, targeted lint and 17 prerequisite build tasks passed; team-admin/API typechecks and worker build passed. These exact commands passed 100 tests with no skips against the isolated database:

- `node --test --test-concurrency=1 --import tsx packages/team-admin/test/linear-managed-move-db.test.ts packages/team-admin/test/source-comment-actor-db.test.ts packages/team-admin/test/board-source-apply-activity.test.ts`: 20/20.
- `pnpm --filter @nessie/board-source-linear test`: 45/45.
- `pnpm --filter @nessie/board-sources test`: 29/29.
- `node --test --test-concurrency=1 --import tsx worker/test/board-source-managed-schema.test.ts worker/test/board-source-sync-activity.test.ts`: 6/6.

Regressions cover every configured workflow state, terminal columns, same-category exact transitions, foreign/retired/archived/readonly targets, unread or changed fresh provider projects, cross-project All access, immediate actor revocation, and connection repoint/revoke/rotation races. The canonical inbound/staging lock barriers remain documented in the prerequisite gate above. No real provider mutation was performed by this validation.

Managed setup UI, disabled pointer/keyboard targets, rendered acceptance and live seven-project configuration remain deferred to the CTO follow-up. This checkpoint does not claim those surfaces or production activation. The existing legacy-source Dev/Main ticket does not require managed routing migration to start private CTO work; activation still requires deployed private-home admission, live grants, a successful fresh assignment and an actual work/run record. No compiler or preview remains running for this slice.

## Unchanged polling and native admission follow-up

Unchanged polling now compares the current exact workflow, retained project names/status, destination ownership and column bindings before discovering any task pool. A source-only transaction repeats those facts and live owner authority; a concurrent owner configuration change is refused. This branch never takes task/project locks or writes task/link/placement/source rows. A changed schema still uses the existing canonical task → project → source configuration transaction; selective reprojection for changed schemas is not claimed.

Managed setup creates separate boards and refuses adoption of a native default, including an empty one. The native default remains available. Shared native creation and column moves refuse managed destinations before effects and repeat the check under the project lock. Managed default promotion, native bulk board moves into managed boards, and managed default replacements are also refused before mutation. Sprint assignment only changes iteration membership and creates no managed placement. REST and built-in creation refusals name the regular-board remedy; saved-connection setup returns a specific 409 for a native default. Existing API move fixtures now model the organization-scoped column lookup and current managed-board metadata.

At exact `275e652d3` on Minis, all 15 changed source/test files passed targeted ESLint, 16 prerequisite build tasks passed, and team-admin/API typechecks plus worker build passed. The following isolated-database suite passed 34/34 with zero skips:

`pnpm exec node --test --test-concurrency=1 --import tsx packages/team-admin/test/linear-native-admission-db.test.ts packages/team-admin/test/linear-route-lifecycle-db.test.ts packages/team-admin/test/linear-managed-columns.test.ts packages/team-admin/test/linear-managed-move-db.test.ts packages/team-admin/test/board-source-publication-lock-db.test.ts packages/team-admin/test/board-lifecycle.test.ts api/test/tasks-move.test.ts api/test/linear-board-setup-routes-db.test.ts`

The scale fixture adds 200 mirrors and proves three identical polls have zero task/link/placement reads, zero task/project row locks and zero writes, then refuses live owner revocation. Captured configuration races, exact provider-state moves and credential fences, real inbound apply/removal versus publication staging, native creation/move admission races, default preservation, saved-connection API refusal, and unchanged native board lifecycle are covered. This validation performs no real provider mutation. Managed UI/rendered/live configuration remains deferred to the CTO follow-up.

No compiler or preview remains running for this follow-up.

## Managed MCP writes and bounded reconciliation locks

Paired MCP update/move tools now forward the authenticated canonical action context to the shared managed path. Stored audit authorship remains the real actor and token/run origin. Source scope, selected team, canonical project/home and exact state checks apply unchanged.

Managed writes commit a narrow task/source attempt claim before provider dispatch. Provider preflight and effects hold only the canonical task and a source `FOR NO KEY UPDATE` fence; unrelated project/order-pool rows remain unlocked, and independent new mirror foreign-key references remain possible. Reconciliation subsequently takes sorted task rows, then sorted projects, then a nonblocking source lock. A busy source rolls that transaction back promptly rather than holding a project while waiting for provider latency. Configuration and comment activity use the same immediate source refusal under their broad locks. Ordinary polling/removal retain task-before-project ordering.

Fresh source roster transport finishes outside broad locks. Its IDs may be reused only within one operation for one second, with fresh owner standing each time. The prepared canonical UOA read is an opaque, nonserializable in-memory receipt bound to organization, subject, selected team, epoch, settings and current product binding. Consumption repeats current local membership, grant, work and route checks. Expired receipts release locks before a bounded refresh; they never fall back to network under broad locks and cannot be wrapped to renew their issuance time. This adds no persisted profiles, roles or global authorization cache.

A durable attempt UUID and exact local link/task snapshot reject an older captured echo after newer outbound or inbound work, including equal provider timestamps and a newer remote success whose response/transaction is lost. Accepted absolute state or metadata is read before a retry, avoiding another mutation when the provider already has the intended value. Outbound echo markers are written only after successful local apply. Ordinary polling therefore remains able to recover a provider success followed by local failure; no remote rollback is claimed.

These changes do not implement managed setup UI, drag/keyboard presentation, production configuration or live CTO activation. No real provider effect was performed by the synthetic verification.

At `ff587b922` on Minis, changed-file ESLint passed. The exact final focused run passed 70/70 tests with zero skips: runtime 8, team-admin 61 and API MCP 1. The MCP fixture exercises a real SDK client/server in-memory transport through update and move, checks the real actor/token audit origin and canonical home, and refuses missing scope or another selected team without another provider effect.

The deterministic database cases cover all ten exact workflow states; direct slow-provider contention; indirect provider A → different-ticket activity B → unrelated native project write C; a new independent mirror during the source fence; response-loss state and metadata retries with one mutation; provider success/local failure/ordinary polling recovery; older echo supersession by newer outbound or inbound changes with equal timestamps; durable supersession when a newer remote success loses its response and rolls back; post-effect credential revocation; and delayed-lock proof expiry followed by a refresh without another effect. Existing real inbound/removal versus publication staging, native polling/writeback, automatic state/setup lifecycle, current roster and stored comment actor tests remain in the same gate.

Commands used the isolated `nessie_linear_boards_sol` database, compiler concurrency one and Git-transferred committed source. `a57aa65a6` completed the normal `pnpm exec turbo run test:linear-managed --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1` prerequisite closure; its only test failure was the synthetic MCP adapter's missing registry authentication declaration. Final changes were that declaration and runtime receipt guards/tests, with identical consumer source and public runtime types. `pnpm exec turbo run build --filter=@nessie/runtime --concurrency=1` rebuilt the changed final runtime leaf (3/3 tasks); the unchanged compiled consumers were then reused in the explicitly serialized `test:linear-managed` run with the same three filters and `--only`. No cached output was manually restored and no uncommitted source was transferred.

The final required `pnpm exec turbo run typecheck --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1` graph passed 36/36 tasks at `ff587b922`, including worker and API consumers. `git diff --check` passed. The evidence-only handoff commit changes no tested source. No compiler, test process or preview remains running for this tranche; the worktrees and isolated database are retained for final integration and delivery.
