# Testing standard

**Scope:** Local scoped runs, Turbo invocation, CI isolated databases, shared-DB discipline, Prisma fakes, browser/UI boundaries, and mail verification.
**Focused gates registry:** [docs/testing/focused-gates.md](../testing/focused-gates.md) (register new gates there, never in `AGENTS.md`).

## Verification scope

- Select checks strictly from the task/PR diff against merge-base (including uncommitted edits). Never build, compile, package, install, or visually test unchanged components as a generic gate.
- Native builds/installers run only when that native component's source, packaging, build recipe, or resolved `pnpm-lock.yaml` dependency closure changes ([scripts/native-build-inputs.mjs](../../scripts/native-build-inputs.mjs)).
  - Excluded from native build inputs: root test commands, package metadata, Turbo test tasks, shared-package test files, docs, `assets/` artwork sources (committed icons under native components are inputs), and other platforms' packaging.
  - Audited server/browser schema subpaths (Finance REST/ledger/disclosure/cash) skip native packaging only when importing specific subpaths rather than server-only runtime modules.
  - Dictation manifest/catalogues under `native/dictation/` trigger mobile checks (and admin/image when the shared wire contract changes) without becoming hosted-image inputs.
- Root JS tests run via `node --test`; workspace package tests run through Turbo.
- **Agent conversation verification:** Any PR changing what an agent does, says, or displays must be tested live on the PR revision through its normal Nessie entry point with a real model, recording revision, environment, prompt, observed result, and any fixtures in the PR (leave PR draft if blocked/wrong).

## Local invocation & Turbo rules

| Rule | Command / Mechanism | Why |
|---|---|---|
| Local scoped suites | `pnpm test:changed` (`scripts/local-scope.mjs` + `scripts/run-local-tests.mjs`; flags: `--base=<ref>`, `--files=a,b`, `--all`, `--allow-no-db`, `--ui`, `--e2e`) | Phase 1 caches `^build` in `~/.nessie/turbo-cache` (never `TURBO_FORCE`). The Computer and T3 source suites prepare the pinned engine archive once after the cached build. Phase 2 runs live uncached: non-DB packages → `@nessie/admin` unit (`--changed-files` or `pnpm test:admin:component <id>`) → `@nessie/worker` `unit-*` then `db-*` (`pnpm test:worker:component <id>`) strictly before `@nessie/api` → `@nessie/api` (`pnpm test:api:component <id>`). Root `pnpm lint` enforces 100% partition coverage (`lint:component-partitions`: API 10, Worker 8, Admin 6). |
| Package tests via Turbo | `pnpm test` or `pnpm exec turbo run test --filter=<pkg>` (never `pnpm --filter <pkg> test`) | Ensures `^build` compiles sibling `packages/*/dist` before tests import them. |
| No `pretest` cross-package builds | Declare workspace deps in `package.json` for `^build` | Concurrent `tsc` rewrites `dist` non-atomically and breaks sibling imports. |
| Export `DATABASE_URL` | Required whenever DB suites are in scope (also `TZ=UTC` + hosted encryption ring from `.github/workflows/ci.yml` `test-legs.env` for hosted-mode suites) | Turbo runs in strict env mode; unset `DATABASE_URL` silently skips Postgres suites (`test:changed` fails fast unless `--allow-no-db`). |
| Test file globs | Enforced by `pnpm lint:test-globs` (`scripts/lint-test-globs.mjs`) | `node --test` uses explicit globs; files outside package globs never run. |
| Worker before API | `@nessie/api#test` depends on `@nessie/worker#test` in `turbo.json` | Prevents concurrent shared-DB collisions with worker global queue pollers. |
| Render-free unit split | `@nessie/admin#test` excludes React-rendering files (`jsdom`, `react-dom/*`, viewport/render harnesses → `pnpm --filter @nessie/admin test:ui`); `@nessie/web#test` runs `*.test.ts` (`*.test.tsx` → `test:ui`). | Keeps CI fast; UI tests never run in CI. |
| Admin UI test isolation | Run single file via `node scripts/run-tests.mjs ui test/<file>` from `admin/` (never bare `node --test`). Clean up DOM globals and call `retireAppQueryClient()` after mounting `ThemeProvider`. | All UI files share one process (`admin/test/support/ui-setup.ts`); explicit selection with 0 matches fails fast instead of running everything. |
| Worker build deps | Explicitly includes `@nessie/local-inference-host#build` | Executor bridge fixture imports it through executor source even on worker-only diffs. |
| Keep individual tests <= 5s | Document rare exceptions beside the test | Prevents CI shard stalls. |

**Key focused gates quick-ref** (full list in [focused-gates.md](../testing/focused-gates.md)):
- `test:tool-authorization` (worker): shared authorization fixture (`local-human-authority.fixture.ts`; Prisma fake models invocation epochs, conditional leases/settlements, rollback).
- `test:server-codex-retirement` (API, runtime, model-subscriptions; DB name includes `chatgpt_retirement`, `TZ=UTC`, encryption ring).
- `test:owned-catalog` (runtime, mcp-manage, worker, API; dedicated DB; headless `test:e2e:owned-catalog`).
- `test:conversation-actions` (worker, runtime, API `--concurrency=2`; `DATABASE_URL`, `TZ=UTC`, encryption ring; opt-in `eval:conversation-actions` uses DB containing `conversation_actions` + loopback `:8080`).
- `test:output-capacity` (`@nessie/worker --concurrency=2`, `DATABASE_URL`): synthetic wire fixture for completion capacity & reservations.
- `test:finance-browser` (worker before API, `DATABASE_URL`, `CHROMIUM_PATH`, optional `OPENSSL_PATH` — skipped CDP test = unverified).
- Real-stack secure-entry canary: build `turbo run build --filter=@nessie/worker "--filter=@nessie/admin^..." --concurrency=1`, then `pnpm --filter @nessie/admin test:e2e:secure-entry` (`CHROMIUM_PATH`, optional `SECURE_ENTRY_E2E_SCREENSHOT_DIRECTORY` outside checkout).
- Reliability gates: [agent-reliability-focused-gates.md](../testing/agent-reliability-focused-gates.md).
- Translation gate: accepts i18next `_one`/`_other` plural pairs (both required) and checks dictation/native keyboard locales.

## CI architecture & caching

- **Single-pass `build` + incremental `typecheck`:** PR CI `build` skips duplicate `pnpm lint` and untouched peripheral targets (`web`, `cli`, `gateway`, `executor`, mobile, Vite unless `admin/` or dictation wire changed). `typecheck` checks affected targets not already compiled by `build` (`api`, `admin`, changed web/mobile).
- **Scoped jobs (`scripts/ci-scope.mjs` + `scripts/ci-pr-tests.mjs`):** Computes real `package.json` dependency closures. `turbo.json`/`turbo.jsonc` edits alone select no components; `api/prisma/**` selects all packages.
  - `unit-tests` (no DB): `admin-unit`, `worker-unit` (`unit-runtime`, `unit-tools`), small API unit (`<= 4` components; `>= 5` splits to `api-unit-tests`).
  - `prepare-api-tests`: dumps `.turbo/nessie-migrated-schema.sql` (~300 KB) for `api-shards` (1 job up to 40 files; 5–12 shards targeting 30 files/job; ephemeral memory-backed Postgres tuned via `scripts/tune-ci-postgres.sh`).
  - `team-admin-unit` & `team-admin-db` (2 shards when `packages/team-admin/` or `api/prisma/` changed), `executor-tests` (runs `prepare:engine` before tests; Linux legs install `tmux` with bounded retries), `other-tests`.
  - Required `Test` gate fails closed unless every affected leg passes or hits a valid cache key.
- **One-runner isolated DB path:** `node scripts/ci-tests.mjs` requires distinct `DATABASE_URL` and `WORKER_TEST_DATABASE_URL` + `TZ=UTC` (runs worker on its own DB concurrently with API/others; `TURBO_CONCURRENCY` 1–2).
- **Turbo & pass caching (`.github/workflows/ci.yml`):**
  - Shared local remote cache (`rharkor/caching-for-turbo`) across jobs and `Dockerfile.app`.
  - `test` is cached in CI (`api/prisma/**` + deps + env); worker legs use `legPassKey` (`test-pass-<key>`).
  - **Guards:** Never replay cached DB test passes locally (`pnpm test` / `ci-tests.mjs` set `TURBO_FORCE` outside CI; never rely on bare `turbo run test` for DB verification). Nightly `main` runs bypass all caches (`TURBO_FORCE`).
- **Document extraction:** `worker-test` and `worker-test-unit-tools` need a native `@kreuzberg/node` binding. Use glibc Linux (x64 or arm64), Windows x64 or macOS arm64 for these suites, including changed-file runs that select them. Check the lockfile when updating the supported hosts.
- **Builderella snapshots:** Keep `builderella.toml` out of `capture.exclude`; recipes capturing `executor/packages` must include `executor/scripts/compile.mjs` and `executor/tsconfig.base.json`.
  The `admin-unit-test` recipe records intent-to-add entries in the job checkout so tests can list Admin paths with `git ls-files`. Tests read file contents from the checkout.
- **Admin bundle budget:** Enforced only in Build's `Check the admin's size` step ([build-and-release.md](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)).

## Process count, memory & UI/browser boundaries

- **UI tests NEVER run in CI** (`test:ui`, `lint:e2e`, `typecheck:e2e`, `test:e2e:*`, native UI automation). `turbo.json` excludes `!e2e/**` from `@nessie/admin` build/typecheck/lint/test inputs. See [browser-suites.md](../testing/browser-suites.md).
- **Windows servers:** Never spawn E2E servers with `detached: true` on Windows (spawns visible console windows per child). Use attached + `windowsHide: true` and `taskkill /t` (keep `detached` on POSIX); see [admin/e2e/navigation/lib/servers.mjs](../../admin/e2e/navigation/lib/servers.mjs).
- **Memory & concurrency caps:**
  - Every CI build/typecheck/smoke job runs Turbo builds at **`--concurrency=1`** (cold `tsc` peaks ~5.3 GB on 7.9 GB runners; warm cache hides OOMs — never raise because a cached run passed).
  - Pure stateless unit suites use `--experimental-test-isolation=none` (`@nessie/admin`). Stateful/DB suites cap `--test-concurrency` (`@nessie/worker` `test:unit`, runtime, and executor runners cap at `4`).
  - Bare `'test failed'` with no assertion output = child exited non-zero or OOM-killed; rerun with `--test-reporter=tap`.

## Shared-database discipline & Prisma fakes

- **No global mutations or counts:** Never `DELETE` globally or assert global poller counts — scope cleanup and assertions to the test's own seeded IDs (`payload->>'threadId' = $1`).
- **No global oldest-row lookups:** Resolve tenants deterministically (e.g. `Organization.externalOrgId`) and assert preconditions.
- **Global-poller suites need an exclusive DB:** Live in `worker/test/db/` (`--test-concurrency=1`) and call `assertGlobalQueuesQuiet` first.
- **Prove concurrency overlap:** Hold racing calls at a barrier before releasing to the DB claim and assert both reached the barrier.
- **Postgres `timestamp(3)` rounding:** Rapid inserts tie on `created_at` (set explicit timestamps for ordering) and `visible_at` can round ~0.5 ms ahead of `now()` (seed explicitly past `visibleAt` for single-shot pollers).
- **Query-log counting:** Prisma `$on('query')` arrives asynchronously — issue and await a marker query before snapshotting/resetting SQL counts, excluding the marker.
- **Transaction race barriers:** Configure pool connections >= concurrent barrier participants + preflight reads (e.g. 5-way epic race needs 6 connections).
- **Prisma fakes (`as unknown as PrismaClient`):**
  - Extend the fake in the same commit as any new delegate, counted reference, or `select`ed relation (honour `where` alongside `select`).
  - Evaluate nested `AND`/`OR` and SQL `NULL` semantics (`not: 'client_channel'` excludes `NULL`); preserve supplied private context in fixture factories. Focused gate: `turbo run test:channel-scope --filter=@nessie/worker --filter=@nessie/api --concurrency=1`.
  - Pin fake clocks (`NOW()` / `t.mock.timers`) 1 ms before fixed-window boundaries for rate-limit tests and assert exact `Retry-After`.
  - Worker prompt tests separate guidance (`prompt.test.ts`) from history/cache ordering (`prompt-history.test.ts`).

## Multi-instance, Mock-LLM & local mail smokes

| Harness | Command | Requirements & Contract |
|---|---|---|
| Local 2-instance stack | `pnpm dev:multi` (`infrastructure/compose/docker-compose.multi.yml`) | 2 API + 2 worker + MinIO + Caddy on `:5460` (`5454`/`5455` stay free for `pnpm dev`). |
| Multi-instance headless smoke | `pnpm --filter @nessie/worker test:smoke:multi [--chaos]` | Dedicated fresh migrated DB + `api/dist` + `worker/dist`. `--chaos` SIGTERMs worker mid-run & API mid-SSE: verifies 1 reply, 3 tool audit rows, crash checkpoint, durable SSE replay (live-only events readable via REST; [horizontal-scaling/overview.md](horizontal-scaling/overview.md)). CI gates plain run; `--chaos` advisory. |
| Single-instance Mock-LLM smoke / load | `pnpm --filter @nessie/worker test:smoke` / `test:load --runs N --workers W` | Uses `@nessie/mock-llm`; failed receipts print at most 10 sanitized items (no args/outputs/IDs); scripted final answer never overrides a failed receipt. |
| Private conversation disclosure E2E | [private-conversation-disclosure.md](../testing/private-conversation-disclosure.md) | Local migrated Postgres, built artifacts, fixed ports, Chromium. |
| Local SMTP/IMAP wire smoke | `node scripts/local-mail-e2e.mjs` ([local-mail-e2e.md](../testing/local-mail-e2e.md)) | Loopback GreenMail; proves new Message-ID through SMTP→IMAP search→fetch (plaintext local wire only; never a production TLS/egress test). |
| Conversation history benchmark | `NESSIE_BENCHMARK_CONVERSATION_HISTORY=1` | 990-thread history test; runs 5 timing samples per reader. |

## Mail verification

Run through Turbo with `DATABASE_URL` exported; browser journeys stay local and headless:
- Hosted mail Spam/embeddings/Jev/retention: `test:agent-email-processing` (exclusive DB; [agent-email-processing.md](agent-email-processing.md)).
- Attachments (Gmail/SMTP/hosted): `test:email-attachments` ([email-attachments.md](../testing/email-attachments.md)).
- Sender inbox & shared Clients email responder/activity: `test:clients-email`, headless `test:e2e:comms-senders` & `test:e2e:clients-activity` ([sender-inbox.md](../testing/sender-inbox.md), [connected-mailboxes.md](connected-mailboxes.md#shared-mailbox-enrollment-in-clients)).
- AI email draft / first messages: `test:comms-start` ([clients-ai-email.md](../testing/clients-ai-email.md), [clients-first-messages.md](../testing/clients-first-messages.md)).
- Gmail frozen Send & held-send recovery: `test:gmail-send-authorization` (exclusive DB; [google-workspace.md](google-workspace.md#held-gmail-sends-and-verification)).
