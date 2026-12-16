# Required instruction restore and same-run recovery

The owning surface is **Agents → an agent → Instructions**. Its existing
Agent sections selector remains available when required instructions cannot
be read, so Activity, Settings and the other sections still work. Only the
instruction editor and its Design Assistant are fenced.

A retained archived `AGENTS.md` or `personality.md` has an explicit **Restore
required file** action. It restores the exact mapped page at its expected
published version. It does not restore soft-deleted pages, create a replacement
page, rewrite a version, or change an admitted run's snapshot. The subsequent
ordinary read can repair a provably empty missing attachment.

## Server gate

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the test encryption
ring described in [the testing standard](../standards/testing.md). Run through
Turbo:

```sh
pnpm exec turbo run test:core-run-recovery test:agent-document-home \
  --filter=@nessie/worker --filter=@nessie/knowledge --filter=@nessie/api --concurrency=2
```

The real PostgreSQL restore cases cover no-write/no-byte-open archived reads,
exact-version disclosure, stale page/version/role references, concurrent
idempotent restore, retained immutable versions and snapshots, soft-delete
refusal, membership revocation before admission and while waiting for the
canonical source lock. The pipeline case keeps the original dead execution
job, holds recovery while either the source page or its home is unavailable
(including a helper's parent source), readmits the original run once, rechecks
current authority and fails missing nonempty instructions visibly before any
provider call. A real row-lock barrier verifies that Stop wins a waiting
recovery. The same fixture carries a mismatched ambient project and an original
credit cap beside a later tighter agent default: readmission normalizes only the
execution project, keeps the original job and cap, and skips an invalid retained
agent without blocking the valid request.

## Pending drafts on About

Use an exclusive, migrated scratch database. Set `AGENT_CORE_DRAFTS_EVIDENCE_DIR`
outside the checkout and choose unused `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`
values. Run `node --import tsx admin/e2e/agent-core-drafts/run.mjs` once to warm
the server, then with `AGENT_CORE_DRAFTS_WIDTH` set to 1280 and 390. Give each
pass its own evidence directory.

The journey uses the default organisation policies and real page, history,
download, autosave and reconciliation handlers. A member who owns the agent
publishes a draft, keeps a version and resolves one of two pending files
while the other retains a rejected edit. A newer upload cannot change the
version opened from About. After keeping private v9, a reader without access
to it cannot open v11. An editor with full history access can publish v11.
Only the shell and directory use fixtures. No live agent runs.

## Headless browser journey

Set `AGENT_CORE_RESTORE_EVIDENCE_DIR` to a durable directory outside any
checkout. Select this worktree's fixed, unused API/admin port pair through
`NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`, then run:

```sh
pnpm --filter @nessie/admin test:e2e:agent-core-restore
```

The journey runs the actual Agent Documents/restore routes against PostgreSQL,
a native knowledge provider and `FileService`. Only unrelated shell data and
explicit transient transport failures are fixtures. It starts its own source
Vite server, checks `@vite/client`, launches Chromium headless, and verifies the
same page at 1280 × 900 and 390 × 900. It also proves that a Settings save while
Instructions is unavailable sends no instruction or version-seal fields, and
that an instruction edit after restore reaches the canonical source. A local
intercept of the existing avatar action proves the reachable header sends no
unreadable retired instruction text; no provider is called or avatar saved.

For matching Before captures, run the same journey entry point against a
separate checkout of base `483a1cd044577d389ae346e5b4d22aa60f5e7cab`, with its own
prepared dependencies and unused port pair. Set `AGENT_CORE_RESTORE_REPO_ROOT`
to that checkout and `AGENT_CORE_RESTORE_BASELINE=1`. The evidence manifest
records the actual source revision, viewport and every capture.

Capture coverage in journey order:

- Both revisions: initial loading, unavailable archived required file, all
  nine other sections (About, Memories, Skills, Access, To-dos, Sub-agents,
  Schedule, Activity and Settings). The base also captures its original
  restore-unavailable state.
- After: a reader who cannot restore, transient read failure and its Retry,
  inline restore failure, pending restore, restored canonical fields, and a
  saved canonical edit.

The base has no restore action, so its archived-file error is the Before
counterpart for the new reader, failure, pending and restored states; there is
no prior restore form to capture. Embed every affected screen/state for both
viewports in the PR, and label that absence explicitly.

Same-run recovery retains the original request. If its human intent has been
withdrawn, use the normal Stop action before enabling recovery; editing new
instructions is not cancellation of an earlier request. No production queue,
run or database editing is part of this evaluation.
