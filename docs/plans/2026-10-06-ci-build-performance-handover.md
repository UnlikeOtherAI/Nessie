# CI build performance — handover

Branch: `claude/ci-build-performance-ld941b`. Written 2026-10-06 from a cloud
session that could read CI but could not install the full workspace (the
sandbox blocks `cdn.sheetjs.com` and has no Deep.Agent token). Pick it up
locally.

## What CI spends its time on

Measured on main run
[#10202](https://github.com/UnlikeOtherAI/Nessie/actions/runs/37520387382)
(61 min wall clock; recent main runs take 37–67 min). Jobs run in parallel, so
the slowest one sets the time.

| Job | Minutes | Where the time goes |
|---|---|---|
| Test other packages | 61.4 | ~18 building its closure, then 42 of tests — **31 of them the admin suite** |
| Test api 3/3 | 36.6 | The API database suite's third shard; shards 1 and 2 take 24–26, so the split is uneven |
| Production Image app | 33.2 | Docker build: Prisma generate, lint, `tsc` for api and worker |
| Build | 30.9 | `pnpm build`: 42 Turbo tasks, 6 cached, `TURBO_CONCURRENCY=2` |
| Type Check | 29.6 | 43 Turbo tasks, 6 cached, `TURBO_CONCURRENCY=2` |
| Mock-LLM Smoke | 23.7 | 22 min building `@nessie/worker...` before a short smoke |
| Worker legs, admin image, lint, upgrade path | ≤ 11 | Fine |

## The admin suite: what was wrong

`@nessie/admin#test` ran all 480 files in one process
(`--experimental-test-isolation=none`). In the part of the CI log we could
read, 673 test bodies summed to 2.5 seconds, yet the process ran 31 minutes.
The time is in the **152 files that render React** (82 build a jsdom document,
86 render through `react-dom/server`, some do both). Rendering a component pulls
in its whole import graph through `tsx`, and with no isolation all of it runs
serially on a 2-core runner.

Local measurement in the sandbox (4 cores):

- 328 render-free files, 2,279 tests: **≈10 seconds**.
- 152 rendering files: see "UI suite timing" below.

## What this branch changes

- `admin/scripts/run-tests.mjs` expands the globs it is given and splits the
  files: one that imports `jsdom`, `react-dom/server` or `react-dom/client`, or
  loads `test/support/phone-navigation-viewport-harness.ts`, is a UI test.
- `admin/package.json`: `test` runs the unit files only (what CI's "other" leg
  runs through Turbo); new `test:ui` runs the UI files. No test file was moved
  or deleted. The globs stay in the scripts, so `pnpm lint:test-globs` still
  checks the admin.
- `docs/standards/testing.md` → "How tests are invoked" states the rule;
  `CLAUDE.md` points at it.

## Verify locally before pushing further

```bash
pnpm install
pnpm exec turbo run build --filter=@nessie/admin^...   # the admin's workspace deps
pnpm --filter @nessie/admin test       # expect ~2,279 tests, all passing, seconds
pnpm --filter @nessie/admin test:ui    # the 152 rendering files; note the time
node scripts/lint-test-globs.mjs
pnpm lint
```

In the sandbox the unit run had 6 failures, all `ERR_MODULE_NOT_FOUND` for the
private `@unlikeotherai/billing-statement-protocol` (not installable there).
They must pass locally. The UI run was not checked for passes against a full
install either.

After pushing, the "Test other packages" leg should drop from ~61 to roughly
the length of its build plus the other packages' tests (~25–30 min); the
run's critical path then becomes Test api 3/3 and the app image (~33–37 min).

## Open decisions

- **Is excluding UI tests from CI acceptable long-term?** They are now run
  only by hand. Alternatives that keep them in CI: a separate `Test admin ui`
  leg split with `--test-shard` (the runner would need to pass a shard through),
  or dropping `--experimental-test-isolation=none` for `test:ui` with a
  `--test-concurrency` cap so files run in parallel processes. Measure first;
  per-file timings would show whether a handful of files dominate.
- **Should `test:ui` be cached by Turbo?** `test` is `"cache": false` because
  database suites read state Turbo cannot hash; the admin's unit and UI files
  are pure and could have their own cached task.

## Next steps, biggest win first

1. Merge this split once the local verification above is green.
2. Rebalance the API shards (four shards, or split by measured file time):
   shard 3 takes 37 min against 24 and 26.
3. Stop rebuilding the workspace in every job: test legs and Mock-LLM Smoke
   could restore the Build job's Turbo outputs instead of compiling again
   (Turbo remote cache, or upload `dist/` as an artifact and add `needs`).
4. Look at why main gets only 6 of 42 Turbo cache hits; most merges touch a
   package everything depends on (`@nessie/schemas`, Prisma), so a remote
   cache keyed by package hash would help more than the per-SHA
   `actions/cache` keys.
5. Larger runners for Build, Type Check and the app image: they are capped at
   `TURBO_CONCURRENCY=2` only because two Prisma-loading `tsc` processes
   (~2.2 GB each) fill a standard runner.
