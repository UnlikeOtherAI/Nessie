# Finance integration verification

This records observed results for the integrated continuation of the finance
plan. All builds, tests and browser fixtures below ran on Minis. Source and
integration work ran in separate Mac worktrees.

## Scope and release hold

Input cards, secure credential cards, browser takeover and spreadsheet documents
already existed. This change extends those systems with choice inputs, typed
answers to waiting cards, browser password delivery, counted progress, steering
and Pause/Continue. It also adds the draft-only boundary and receipt evidence
path described in this plan.

The owner reports an existing Xero MCP connection. Repository source inspection
does not establish its runtime configuration or compatibility with the proposed
first-party adapter. No existing live connection has been replaced or verified.

The owner approved the CFO prompt subject to three requirements: ask for
drafts or full mode, research applicable local legal requirements first using
trustworthy sources (preferably government), and require an independent internal
adversarial subagent to double-check every agent-driven calculation. The latter
two requirements are now in the prompt and its canonical plan. Full mode remains
undefined pending the owner's scope decision; the current implementation still
enforces drafts-only. Merge is authorized once these requirements and the
verification gates are satisfied. The browser reviewer text was separately
approved.

## Completed checks

| Check | Observed result | Source revision |
| --- | --- | --- |
| Xero connector tests | 30 passed, 0 failed, 0 skipped | `a9d4ed4d1` |
| MCP management and OAuth tests | 501 passed, 0 failed, 0 skipped | `a9d4ed4d1` |
| Xero/MCP typecheck closure | 19 tasks passed | `6687ec0cd` |
| Finance card fixture | Passed; 16 screenshots, desktop and phone flows | `796954ad1` |
| Run controls fixture | Passed; Pause, Stop and Continue request/toast checks | `796954ad1` |
| Browser-cloud focused tests | 131 passed, 0 failed, 7 live-provider experiments skipped; targeted task exited 0 | `65c2a03a3` |
| Complete finance-browser focused gate | 184 passed, 0 failed, 7 live-provider experiments skipped; 39 Turbo tasks passed, exit 0 | `94b9dc82f` |
| Owned browser source ESLint | No errors or warnings, exit 0 | `28ce33f20` |
| Worker build dependency closure | 32 Turbo tasks passed, exit 0 | `56ac438c7` |
| Translation lint | All seven locales passed | `796954ad1` |
| Full repository lint | 45 tasks passed | `28ce33f20` |
| Core worker tests | 87 passed, 0 failed, 0 skipped | `baa328832` |
| Core API and worker gate | API 56/56 and worker 87/87; 0 failed, 0 skipped; 37 Turbo tasks passed | `e4f19b90f` |
| Working composer fixture | Desktop and phone hint/reset checks passed | `baa328832` |

The package command was `pnpm exec turbo run test --filter=@nessie/mcp-manage
--filter=@nessie/xero-connect --concurrency=1`, with a dedicated migrated database
and test encryption configuration. Later integration changes did not alter the
verified Xero/MCP source or its dependency source.

The headless UI commands were `pnpm --filter @nessie/admin
test:e2e:finance-cards` and `pnpm --filter @nessie/admin test:e2e:run-stop`.
Screenshots were visually inspected, including the own-app fields below the
Xero tile, secure entry, counted progress and the Money notice. These fixtures
stub API responses and do not prove a real provider connection.

The browser command was `pnpm exec turbo run test:finance-browser
--filter=@nessie/browser-cloud`. Its enabled real-Chromium case first failed
when a popup reached checkout, then passed after browser-level attachment was
added. It checks script, popup, iframe and redirect interception and human
takeover. The seven skipped cases require live Browserbase.

## Outstanding verification

Required GitHub checks must pass on the final PR revision; their live state is
reported by the PR. The secure-entry canary is blocked as recorded below.
CI found a missing link to this chapter after the local lint pass; the overview
now includes that link. Integration is not approved for deployment while the
canary verification or the full-mode scope decision remains outstanding.
Real-model behavior and live Xero/Browserbase acceptance are not established by
the local fixtures or scripted loop tests.

The final core gate ran `pnpm exec turbo run test:finance-core
--filter=@nessie/api --concurrency=1` with the dedicated database and test key
configuration. Its specialized API task explicitly forwards the environment;
an earlier run that skipped database cases was rejected. The passing run
executed card response races and expiry, browser-secret sealing, Pause/Continue,
the durable `needs_client` state and OAuth refresh rotation. The worker cases
also proved persisted receipt evidence and a scripted CFO loop saving and
reusing its rulebook, draft and purchase register across conversations. That
scripted loop does not establish real-model or CFO-prompt behavior.

## Browser commands and blocked canary

The full bounded gate used `pnpm exec turbo run test:finance-browser --no-daemon
--filter=@nessie/browser-cloud --filter=@nessie/runtime --filter=@nessie/worker
--filter=@nessie/api --concurrency=1`, with `TZ=UTC`,
`NESSIE_TEST_PRISTINE_DATABASE=1`, `CHROMIUM_PATH`, `OPENSSL_PATH` and a dedicated
migrated database exported. Package results were browser-cloud 131/138 passed
(seven live Browserbase experiments skipped), runtime 3/3, worker 30/30 and API
20/20. Worker and API database cases had no skips. The enabled Chromium case
passed script, popup, iframe and redirect interception before request delivery
and permitted human takeover. The first popup assertion failure supplies the
observed red result before the fence correction.

On `56ac438c7`, `pnpm exec turbo run build --filter=@nessie/worker --no-daemon
--concurrency=1` exited 0 before `pnpm --filter @nessie/admin
test:e2e:secure-entry` was attempted on ports 5504/5505. The canary command exited
1 during API startup, before any canary case or screenshot: the installed
`@deep/agent` package lacks `dist/index.js`, which the embedded worker imports.
Its documented installed build, `pnpm --dir node_modules/@deep/agent run build`,
also exited 1: `node ../../scripts/build-package.mjs -p tsconfig.json` resolves
to missing `node_modules/scripts/build-package.mjs`. No upstream dependency
repair or loader workaround was added. Canary containment remains unverified.

Logs remain in the browser worktree on Minis under
`C:/Users/ondre/Projects/Nessie/.worktrees/finance-sol-browser/.nessie/`:
`browser-tests.log`, `browser-cdp-green.log`, `browser-lint.log`,
`browser-canary-build.log`, `browser-canary.log` and `browser-deep-build.log`.
These are disposable worktree artifacts; retain them separately before cleanup
if needed. The browser tranche produced no screenshots; the existing card and
run-control fixture screenshots are reported above.
