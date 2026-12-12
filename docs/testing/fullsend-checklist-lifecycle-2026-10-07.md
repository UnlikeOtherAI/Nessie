# FullSend checklist lifecycle evidence — 2026-10-07

This is controlled PostgreSQL/service evidence on Minis, not live model behavior.
Base: `e1d6fbb173ce142b1e294cebb4b67b9e7300e65c`.

The old completion query selected an unordered checklist by `activeRunId` alone.
Completing one instance leaves that run link until terminal follow-up, while the
run can immediately start another. The stored final reply could therefore
reference old completed work. The query also omitted the normal selected-team
and requester-private scope predicates.

At baseline `57fed87b4d2b8a02c52dce0de896d336d719d336`, the focused gate passed
36/41 checks, failed five assertions and skipped none. Failures covered shared
and private completed→new checklist association, the latest finished result,
a mismatched-team run correlation and another principal's valid private-home
row correlated with this run. For the shared sequential case, the reply stored
`3dbb6a29-b35a-42ea-8175-c226982e7888` instead of current instance
`78c1bf5a-c2c0-4040-b73c-0657c87817bb`.

The fix reuses existing scope predicates, prefers open/running work, then sorts
terminal results by `completedAt DESC NULLS LAST`, update time and id. Explicit
timestamp tests cover later edits of old work and cancellation-only fallback.
An instance containing failed/skipped terminal steps retains those step states
under the existing completed-list rollup; that behavior was not changed.

Verification:

| Check | Exact tested revision | Result |
| --- | --- | --- |
| `turbo run test:todo-lifecycle --filter=@nessie/worker --concurrency=2` with exported isolated `DATABASE_URL` | `5ff5f59ef1436a7d74e3eb492320e8661aefd535` | 43/43, zero skips; 32/32 Turbo tasks, 31 prerequisites reused |
| `turbo run build lint typecheck --filter=@nessie/worker --concurrency=2` | `974b3492a9551b5099b075ed95b2bdd507dfcca6` | 96/96 tasks; 93 reused, worker build/lint/typecheck freshly passed |
| Explicit new-file ESLint and TypeScript check (worker's regular tsconfig excludes `test/db`) | `5ff5f59ef1436a7d74e3eb492320e8661aefd535` | Passed |

The production completion source is identical at both tested revisions (Git blob
`709f8a6b13ebf57470698e5a6e000188db56f037`). The later revision validates fixture
IDs with the existing branded parsers and reflows documentation only.

The service continuation case passed both before and after: terminal cleanup
releases unfinished work to open, a new continuation cannot update it until it
claims that exact instance, then stored steps and reply reference use the new
run. It does not exercise checkpoint admission or automatic model adoption.
Ordinary completion cases retain empty Goal ownership and create no OutcomeJob.

One active checklist per run and the lack of agent step-text editing remain
intentional. No prompts, tool descriptions, production data or UI components
were changed. No browser suite was rerun for this metadata-only correction.
Spontaneous discovery, truthful progress prose and uncoached continuation still
require live provider conversations; this fixture does not establish them.

Local sanitized logs are `tmp/evidence/{baseline,focused,check,test-check}.log`
with commands, exit codes and hashes in `tmp/evidence/manifest.json`; the root
agent archives them outside the disposable worktree before cleanup. The
[focused guide](agent-todo-lifecycle.md) documents the reusable gate and scope.
