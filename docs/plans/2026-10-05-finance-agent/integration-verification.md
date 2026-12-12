# Finance integration verification

This records observed results for the integrated continuation of the finance
plan. All builds, tests and browser fixtures below ran on Minis. Source and
integration work ran in separate Mac worktrees.

## Scope and final verification

Input cards, secure credential cards, browser takeover and spreadsheet documents
already existed. This change extends those systems with choice inputs, typed
answers to waiting cards, browser password delivery, counted progress, steering
and Pause/Continue. It also adds the receipt evidence path described in this
plan. The owner replaced permanent financial restrictions with editable guidance.

The owner reports an existing Xero MCP connection. Repository source inspection
does not establish its runtime configuration or compatibility with the proposed
first-party adapter. No existing live connection has been replaced or verified.

The owner approved the CFO prompt subject to three requirements: ask for
drafts or full mode, research applicable local legal requirements first using
trustworthy sources (preferably government), and require an independent internal
adversarial subagent to double-check every agent-driven calculation. Full mode
means agreed accounting work with editable rules,
no permanent finance enforcement, human authentication and explicit payment
consent. These requirements are in the root-owned prompts. Merge is authorized
once final verification gates pass.

## Final local verification after financial confinement removal

| Check | Observed result | Source revision |
| --- | --- | --- |
| Build, typecheck and lint closure | 119 tasks passed; migration, translation, test-glob and targeted fixture lint passed | `16d9e8642` |
| Core database and team-admin | DB 2/2 and team-admin 13/13; no failures or skips | `16d9e8642` (DB), `e7562b2f1` (team-admin) |
| Core worker and API | Worker 89/89 and API 80/80; no failures or skips | `e7562b2f1` |
| Financial cleanup migration | Actual SQL upgrade removes four columns, enum and trigger; preserves true/unrelated values and other agents; all 29 historical automatic false keys accounted for | `e7562b2f1` |
| Finance card fixture and touched API/fixture lint | Passed; 13 screenshots visually reviewed, including corrected catalog copy, own-app form below tile, phone width and cleared secret | `b5f79d8fb` |
| Xero final lint, typecheck and tests | 12 tasks and 26 tests passed; no failures or skips | `150f6552a` |
| Retained browser/authentication gate | Browser-cloud 126, worker 24, API 20 and replay 2 passed; seven live Browserbase experiments skipped; 41 Turbo tasks passed | `b232b496c` |
| Browser worker/frontend closure and harness lint | 35 tasks passed; scoped lint passed | `b232b496c` |
| Real-stack secure-entry canary | Plain/show/mirror/GET continuations completed and page values confirmed; zero leaks across 104 mock requests, 361 frames, server logs and database scans | `b232b496c` |
| Actual CFO Access view | Tools, Browser grant and app/computer doorways verified; no Money section; top/lower screenshots visually reviewed | `f9a31c9a3` |

Core gates used separate serial `pnpm exec turbo run test:finance-core`
commands with `--filter=@nessie/db`, `--filter=@nessie/team-admin` and
`--filter=@nessie/api`, `--concurrency=1 --no-daemon`, a dedicated migrated
database and the test encryption configuration. The API task ran worker
checks first. The SQL test executes both historical and removal migrations
inside an isolated schema and rolls back; it does not mutate another fixture.

Xero ran `pnpm exec turbo run lint typecheck test
--filter=@nessie/xero-connect --concurrency=1`. The common sender's tests
exercise non-draft writes without invoice preflight, while preserving credential
target and tenant checks and the explicit draft-update contract. No live Xero
request was made.

The final browser gate used `test:finance-browser` through Turbo on the
browser-cloud, worker, API and admin packages. The full-app command was
`pnpm --filter @nessie/admin test:e2e:secure-entry`, on Minis ports 5504/5505
with a fresh dedicated migrated database. It retained wrong-field and
wrong-origin refusals, expired-session reopening and secret absence checks.
Actual CFO Access was verified before any credential entry. A screenshot-only
follow-up added the lower grant view and also exited successfully; the required
canary proof above remains pinned to `b232b496c`.

Browser logs and both CFO screenshots are preserved at
`/Volumes/External/Projects/nessie-evidence/finance-sol-browser-final-20261006`
and the corresponding `C:/Users/ondre/Projects/nessie-evidence/` folder on Minis.
Core logs and the final finance-card screenshots are preserved at
`/Volumes/External/Projects/nessie-evidence/finance-removal-b5f79d8fb`,
mirrored under the Minis evidence directory. All owned servers were stopped.
These are local real-stack checks with
actual Chrome and scripted model responses; they do not establish live
Browserbase/Xero behavior or real-model adherence to financial guidance.

## Earlier integration evidence

The checks below are historical evidence on their named revisions. Boundary
and browser financial-fence checks describe code subsequently removed and
must not be represented as current behavior.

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
and test encryption configuration. The final Xero transport checks above
supersede the earlier financial-confinement tests.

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

## CI and provider limits

Required GitHub checks must pass on the final revision of
[PR #1121](https://github.com/UnlikeOtherAI/Nessie/pull/1121) before merge;
the PR records their live state. Local final checks are recorded above.
Real-model behavior and live Xero/Browserbase acceptance are not established
by fixtures or scripted loop tests. No existing live Xero connection was replaced.

The remaining paragraphs describe earlier integration checks and their fixes.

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
owned and integrated by the root agent. The final retained authentication and secure-entry regression is recorded
above, after removal of financial restrictions.
