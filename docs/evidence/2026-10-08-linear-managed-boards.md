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
