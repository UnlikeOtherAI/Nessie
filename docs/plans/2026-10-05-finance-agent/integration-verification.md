# Finance integration verification

This records observed results for the integrated continuation of the finance
plan. All builds, tests and browser fixtures below ran on Minis. Source and
integration work ran in separate Mac worktrees.

## Scope and final verification

Input cards, secure credential cards, browser takeover and spreadsheet documents
already existed. This change extends those systems with choice inputs, typed
answers to waiting cards, browser password delivery, counted progress, steering
and Pause/Continue. It also adds the receipt evidence path described in this plan. The owner
subsequently replaced permanent financial restrictions with editable guidance.

The owner reports an existing Xero MCP connection. Repository source inspection
does not establish its runtime configuration or compatibility with the proposed
first-party adapter. No existing live connection has been replaced or verified.

The owner approved the CFO prompt subject to three requirements: ask for
drafts or full mode, research applicable local legal requirements first using
trustworthy sources (preferably government), and require an independent internal
adversarial subagent to double-check every agent-driven calculation. The owner clarified full mode as agreed accounting work with editable rules,
no permanent finance enforcement, human authentication and explicit payment
consent. These requirements are in the root-owned prompts. Merge is authorized
once final verification gates pass.

The checks below are historical evidence on their named revisions. Boundary
and browser financial-fence checks describe code subsequently removed, and
must not be represented as current behavior. Final removal verification is
recorded separately when completed.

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
| Focused CI regression repairs | API 27/27, runtime 11/11, admin 2/2, worker 1/1; 0 failures/skips; 41 Turbo tasks passed | `761fe3b0b` |
| Browser observation-loop gate | Worker 23/23, 0 failures/skips; scoped lint and worker rebuild passed | `c02487a57` |
| Real-stack secure-entry canary | Four pages passed; 97 mock requests and 361 frames scanned, no leaks; exit 0 | `c02487a57` |

The package command was `pnpm exec turbo run test --filter=@nessie/mcp-manage
--filter=@nessie/xero-connect --concurrency=1`, with a dedicated migrated database
and test encryption configuration. The Xero transport has since changed to remove blanket financial restrictions;
its final focused checks are required separately.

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
reported by the PR. The local secure-entry canary passed as recorded below;
live Browserbase and Xero/provider verification remain unobserved.
CI found a missing link to this chapter after the local lint pass; the overview
now includes that link. Final CI and regression checks on the revised implementation remain required
before merge; the owner has resolved the mode decision.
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

The full CI run identified outdated attachment fakes and setup, spreadsheet and
navigation expectations. Corrected fixtures preserve the disclosure and selected-
team checks, including an explicit foreign-team mailbox refusal. The focused
`test:finance-ci-repair` command in the verification chapter passed all affected
cases; full CI must still confirm the final integrated revision.

## Browser commands and passing canary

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

The clean-checkout canary prerequisite includes the worker and frontend
closure: `pnpm exec turbo run build --filter=@nessie/worker
"--filter=@nessie/admin^..." --no-daemon --concurrency=1`. The admin stays on
Vite hot reload. The initial missing Deep package artifact was restored by the
repository's documented scripts-enabled frozen install, warming pnpm 9.12.0
and using an isolated ignored store; no dependency version or upstream source
changed. A separate first-render failure identified missing client-core build
artifacts, resolved by the frontend closure.

On `6287045b1`, the focused admin replay gate exited 0 (two passed, no failures
or skips), and scoped canary ESLint exited 0. The harness now opens its seeded
conversation through the canonical resource link rather than the agent's
conversation picker. Recorded provider input proved the resolved card's
canonical fill-id note arrived intact before a repeated current-turn
instruction; the mock selector was corrected and its regression also prevents
reuse of an earlier page's fill on a newer page.

On integrated `c02487a57`, the root-owned observation-loop correction was
verified through `pnpm exec turbo run test:finance-ci-repair
--filter=@nessie/worker --no-daemon --concurrency=1`: 23 passed, no failures or
skips, exit 0. Scoped loop and canary lint exited 0. The required worker build
closure exited 0 with 32 successful tasks, and the admin replay gate passed
both cases again.

The real-stack canary `pnpm --filter @nessie/admin test:e2e:secure-entry`
**passed**, exit 0, on Minis ports 5504/5505 with the fresh dedicated migrated
`finance_sol_browser_canary_20261005e` database. Plain, show, mirror and GET
cases each completed their continuation and the suite's independent CDP read
confirmed the value was in the page. Both the text-input and other-origin
refusal assertions passed. Every case had zero canary occurrences in captured
mock-model requests, realtime frames, server output and scanned text/JSON
columns; the suite scanned 97 requests and 361 frames. This establishes the
local real-stack canary, including expired-session reopen, with actual Chrome
and a mock model. It does not establish a live Browserbase/provider session or
containment of arbitrary page transformations beyond the exact-match scrub.
The earlier observation refusal supplies the red execution result.

Logs and the pre-entry picker screenshot are preserved outside the checkout at
`C:/Users/ondre/Projects/nessie-evidence/finance-sol-browser-20261005`.
`canary-replay-4363ca4d4.json` records the stale-selector failure;
`canary-replay-6287045b1.json` records the observation refusal (individual dump
bodies are capped, so later requests may be truncated). The focused gate and
actual Chrome fence logs remain `browser-tests.log` and
`browser-cdp-green.log`. Screenshot `plain-before-entry-picker-7ea384ca8.png`
was captured before credential entry. No live Browserbase/provider proof is
claimed.

The final green artifacts are `canary-green-c02487a57.log`,
`loop-repair-tests-c02487a57.log`, `loop-repair-lint-c02487a57.log`,
`worker-build-c02487a57.log` and `mock-replay-tests-c02487a57.log` in that durable
evidence directory. The green canary replay dump is
`canary-replay-integrated-loop.json`; the dump's per-request cap does not limit
the in-memory request scan used for the assertions.

The browser tranche changed no product prompts; approved prompt changes were
owned and integrated by the root agent. The subsequent removal of financial restrictions requires a final regression
check of the retained authentication and secure-entry flow.
