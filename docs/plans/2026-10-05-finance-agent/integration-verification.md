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

The CFO prompt remains held for owner review. The independent browser reviewer
text was separately approved; that approval does not approve the CFO prompt.

## Completed checks

| Check | Observed result | Source revision |
| --- | --- | --- |
| Xero connector tests | 30 passed, 0 failed, 0 skipped | `a9d4ed4d1` |
| MCP management and OAuth tests | 501 passed, 0 failed, 0 skipped | `a9d4ed4d1` |
| Xero/MCP typecheck closure | 19 tasks passed | `6687ec0cd` |
| Finance card fixture | Passed; 16 screenshots, desktop and phone flows | `796954ad1` |
| Run controls fixture | Passed; Pause, Stop and Continue request/toast checks | `796954ad1` |
| Browser-cloud focused tests | 131 passed, 0 failed, 7 live-provider experiments skipped | `1eb42442c` |
| Translation lint | All seven locales passed | `796954ad1` |
| Full repository lint | 45 tasks passed | `28ce33f20` |
| Core worker tests | 87 passed, 0 failed, 0 skipped | `baa328832` |
| Working composer fixture | Desktop and phone hint/reset checks passed | `baa328832` |
| Full browser focused gate | 184 passed, 0 failed, 7 live-provider experiments skipped; 39 Turbo tasks passed | `94b9dc82f` |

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

The core API suite, secure-entry canary and required GitHub checks are still
pending. CI found a missing link to this chapter after the local lint pass;
the overview now includes that link. This record must
be updated with their actual outcomes before claiming integration acceptance.
Real-model behavior and live Xero/Browserbase acceptance are not established by
the local fixtures or scripted loop tests.
