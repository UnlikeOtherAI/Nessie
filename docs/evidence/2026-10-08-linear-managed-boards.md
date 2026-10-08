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

`PutLinearBoardConfigBody` contains `aggregate`, `fallback` and `projectRoutes`, each choosing a Nessie project, nullable existing board ID and board name. Each route adds the provider project ID. `projectIds: null` keeps whole-team import; a nonempty list selects provider projects and each selected project must have a route. States are automatic and are not an editable setup field. A null board ID reuses an eligible empty default board or creates the destination. All must remain distinct from every owning board.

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
