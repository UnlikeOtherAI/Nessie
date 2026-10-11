# Account Kelpie and computer-connected Playwright browsers

Status: wound down at the user's request on 2026-10-11. No new feature work
is authorized in this close-out. The implementation is an unshipped checkpoint,
not a completed replacement for the executor's existing browser integration.

The transport foundation and inventory/selection checkpoint through `57397214b`
are integrated and pushed on `codex/browser-provider-integration`. They use the
existing MCP catalog/command engine, reviewed browser facts, private per-team
configuration, adapter-owned contexts and a durable exact-provider reference.
The pinned upstream version and privacy/lifecycle contract are recorded in
[browser providers](../standards/browser-providers.md). The shared home/picker,
local configuration console, Windows installer payload and real-mode acceptance
journeys remain unfinished. No final replacement PR is open: the brief and
rendered-flow release gates are not satisfied.

## Wind-down record

The original account-connected Kelpie implementation is merged in
[Nessie #1196](https://github.com/UnlikeOtherAI/Nessie/pull/1196),
[Kelpie #169](https://github.com/UnlikeOtherAI/kelpie/pull/169) and
[UOA #94](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/94).
The later ticket-validation query repair is merged in
[Nessie #1199](https://github.com/UnlikeOtherAI/Nessie/pull/1199).
Its main CI passed and
[Deploy 38167528311](https://github.com/UnlikeOtherAI/Nessie/actions/runs/38167528311)
promoted `c68cf410972d1c62410481353cbdb55f70fec9d7`. Public API health and readiness
passed after deployment. The Windows Kelpie verification process had exited;
the empty live directory therefore does not prove either success or failure of
the repaired native handshake. Live cross-device control and production async
completion remain unverified.

Known defects addressed in the checkpoint include refusal of missing explicit
browser binaries, browser-only teardown on connection loss, immediate adapter
retirement after Stop, canonical MCP inventory parsing, catalog freshness,
selection in channels without a fixed agent, exact-provider dispatch fences and
deterministic continuation-root locking. Close-out checks also caught and fixed
an invalid empty UUID filter in person-only inventory and a TypeScript narrowing
error in the cloud/VM provider reference. The production query repair
passed 19 API and 753 runtime tests, plus API/runtime lint and type checks on
Maxis.

Final checkpoint verification passed on Maxis at `57397214b`: 57/57 focused
tests (executor 45, executor-management 4, runtime database 2, worker 6), with
zero failures or skips; 78/78 Turbo tasks passed. API, worker, runtime, executor
and executor-management type checks/builds passed, including the required worker
rebuild. Migration 526 was applied to the dedicated verification database.
Touched-file ESLint, whitespace and 500-line checks passed. This evidence does
not include rendered flows or real browser-mode acceptance. Sol stopped its
database tunnel and task-owned test processes after the gate completed.

Remaining work, in delivery order:

1. Complete Apple signed-device installation and configure the proper Android
   release signing identity. The existing Android install uses a different
   debug identity; preserve its data rather than uninstalling it to force an
   upgrade. Kelpie's `release/2026-10-11.4` remains a draft. The Windows ZIP
   candidate is tested but unsigned; the current packaging has no Authenticode
   signing step. Apple distribution also lacks a usable Developer ID identity.
2. Prove the intended iPhone-to-iPad journey over separate networks, including
   same-account discovery across eligible teams, exact device choice, visible
   control, Pause/Stop, reconnect and background/foreground recovery. Then
   prove device-local collection delivers a compact sourced result and resumes
   the original agent once, including cancellation and early completion.
3. Finish the existing Browsers home/composer picker and per-team local computer
   setup surface, translations and responsive rendered-flow checks. The API
   checkpoint alone does not make configured Playwright browsers reachable.
4. Fix the known Windows MSI omission of the staged Playwright dependency tree
   and verify the installed runtime. Exercise managed, native Playwright and
   CDP modes, isolation, stale observations, disconnect/reconnect and exact
   selection through the real command path. Existing signed-in Chrome/Edge
   extension mode is not implemented or offered.
5. Finish API send/retry and authorization regression coverage, combined
   worker verification, and review the full brief before opening the one final
   replacement PR. Do not retire the production executor route on the strength
   of this checkpoint. The new inventory/message-retry routes still need API
   integration coverage. Draft revival currently discards a malformed
   `browserTarget`; it must fail closed rather than restore automatic selection
   before the new picker is enabled. The composer currently has typed/revived
   reference support, but no unified picker-to-send hookup.
   Broader regressions for the moved CLI, pairing, state-store and DeepTest grant
   code also remain to be run; the focused provider gate does not cover them all.
6. Investigate the isolated Linux shutdown SIGSEGV if reproduced. Five debugger
   journeys passed afterward, but the cause is unresolved; this is not a proven
   CEF limitation or a fixed defect. Connection failure diagnostics and actual
   local-model answer quality also need live acceptance evidence.

Artifacts are preserved outside checkouts in
`C:/Users/ondre/.codex/artifacts/kelpie-connect-20261011`. Unshipped integration
and native verification worktrees remain available for follow-up. The merged
query-repair worktree and its local branch were removed after deployment.
The final checkpoint's gate, generation, migration and earlier failure logs are
preserved on Maxis in `C:/Users/ondre/.codex/artifacts/browser-provider-sol-20261011`;
the passing gate log is also copied into the local artifact directory above.
Earlier UOA worktree/branch cleanup was rejected by automatic approval review
as "blocked by policy"; its remnants were preserved without retrying a bypass.

## Outcome and boundary

Kelpie has one first-party Nessie connection: its authenticated outbound
account gateway. Opening Kelpie with the same UOA account makes it visible
without a desktop computer, local-network discovery or a pairing prompt.
The executor instead offers explicitly configured Playwright-compatible
browsers, including Chrome and Edge. A person chooses a browser in the
existing conversation picker and sees the agent use that exact browser.

One coherent implementation tranche owns configuration, discovery, dispatch,
the existing surfaces, focused tests and documentation. The orchestrator
reviews and integrates it in a separate worktree and final PR. The new branch
starts at the merged account-gateway implementation, efbc1452169a.

## Surfaces and defaults

- Home: Connected accounts → Browsers. Reuse the current browser list and
  composer globe control; do not add a second browser settings page or picker.
- A Kelpie row names the device, readiness and local-model availability.
  A computer browser row names the browser/profile and the computer that
  provides it. Show the action needed when it is unavailable.
- Computer browser configuration lives on that computer, per connected team,
  in the existing local console. A simple installed-browser choice is the
  default; explicit connection details belong behind an advanced choice.
  Hosted Nessie links to the existing computer surface for access management.
- First use explains the next step; returning use leads with available
  browsers. Preserve mobile layout, shared navigation and seven locales.
- Automatic research continues to prefer a ready account Kelpie. An explicit
  selection, including one inferred by the model from a named device, pins
  that target. An unavailable pin reports the problem; it never switches
  devices, profiles or connection providers silently.

## Two providers, existing execution paths

Define a small validated browser-target reference with discriminated provider
and stable identity. Account Kelpie references the existing installation id.
An executor browser references the selected-team computer connection and a
locally configured browser handle. Endpoints, local paths and credentials
never form a public identity and never enter the hosted picker or model.

The common discovery/selection contract must route through existing machinery:
Kelpie jobs use the account gateway, and executor browsers use the existing
signed command and MCP catalog/call transport. Preserve the shared capability
catalog rather than introduce another tool-discovery system. Advertise actual
provider capabilities; identical presentation does not imply identical tools.
Do not build a second command queue or asynchronous result engine.

Generalize structured composer selection and run binding, preserving durable
send retries, requester/team/source checks and continuation pinning. Pending
messages/jobs with the existing kelpieDeviceId must remain valid; any necessary
read migration is bounded to those persisted references. A model-supplied
argument cannot override the person's selection. Intent stays model-judged,
never matched against words such as "Kelpie", "Chrome" or a device label.

## Playwright adapter

Reuse the official Playwright MCP implementation behind the executor's local
MCP lifecycle, with a pinned dependency and the existing packaged runtime.
Do not spawn an unpinned network download at first use. Use one configured
server per browser/profile handle so tab state cannot drift between targets.
Inspect existing connected-browser and browser-session managers first; keep
their existing unrelated contracts intact and refactor shared responsibilities
before reuse. Do not reinterpret VM or cloud browser authority as personal
browser access.

Support and validate these explicit connection modes:

1. Managed local browser: Chrome/Edge or a supported Playwright engine in an
   executor-owned, separate profile; visible by default for interactive work.
2. Existing Playwright browser server: native Playwright WebSocket connection,
   with compatible client/server versions and an actionable mismatch error.
3. Existing Chromium endpoint: CDP, clearly limited to Chromium and its actual
   supported capabilities. Never claim arbitrary running browsers are attached.

For existing ordinary Chrome/Edge tabs and logins, use the official Playwright
MCP extension path where the pinned version supports it. Keep any required
extension confirmation visible. Do not copy cookies or attach another process's
default profile by bypassing its browser restrictions. If this mode cannot be
completed and verified in the same tranche, report the concrete blocker before
claiming that existing signed-in Chrome is supported.

Local configuration is owner-only and scoped to each connected team. Validate
URL schemes, endpoint credentials and bounds locally, keep errors redacted,
and never make the hosted API dial user-supplied private endpoints. Offer only
configured targets, never scan ports or the local network to guess browsers.
Inventory freshness and connection health are distinct from installation.
Probing must not steal a visible tab, reset a profile or launch a browser merely
to populate the list.

## Authority, lifetime and results

Account Kelpie inventory remains personal and keyed only by verified UOA
issuer/subject across eligible teams. Its work remains requester/team scoped.
Executor browsers retain current selected-team sharing, agent assignments,
signed capability revisions and per-call runtime checks. Listing them together
must not grant either provider the other's authority. Never persist duplicate
UOA identity/profile or membership data.

Keep exact target/tab/document binding, bounded results, observation freshness,
human pause/stop, connection fencing and existing no-replay rules for uncertain
mutations. Sessions from different people/conversations must not fight over a
single page or inherit each other's browser state. Recheck revoked access at
dispatch and result delivery. Clean up owned sessions/processes on disconnect
without closing a person's independently owned browser.

Kelpie's local-model collection remains asynchronous: admission returns a job,
terminal receipts are durable, and completion resumes the original agent once.
Preserve existing cancellation and early-result races. A Playwright browser
must not advertise device-local extraction unless it actually has an authorized
working implementation; do not silently substitute cloud inference.

## Retire the duplicate Nessie integration

Remove executor-specific Kelpie discovery, special nearby-device presentation,
well-known-server prompting and first-party setup instructions. Leave the
generic MCP transport usable for arbitrary locally configured programs and
preserve coding-session reporting. Kelpie's standalone native/CLI/MCP LAN
support belongs to Kelpie and is outside this refactor; no new UOA pairing
endpoint or Nessie LAN proof provider is needed here.

Document what happens to an existing user-configured `kelpie` MCP entry. Do not
silently transform its launch command or discard owner configuration. It can
remain an ordinary user-configured MCP program, but no first-party browser
selection or automatic research route may depend on it. Remove stale fields
and docs deliberately while preserving admission of older deployed executor
reports where rolling upgrades require it. No silent executor fallback for an
account-connected Kelpie.

The orchestrator verifies the direct account route in production before this
replacement ships. The original gateway, native releases and signing work are
tracked separately; this plan does not assert those release checks are done.

## Verification and delivery

The implementer commits and pushes its scoped work on its dedicated branch,
reports hashes and performs self-review; it opens no PR and merges nothing.
Portable checks run on Maxis, with bounded concurrency and a dedicated migrated
database exported to Turbo. Mac native console changes require the relevant
Mac checks. UI suites run locally and headless, never in CI.

Required focused evidence:

- Gateway and executor inventories coexist without account/team/access leaks.
- Exact selection survives send retry and asynchronous continuation; wrong
  target, offline pin, revoked assignment and team switches fail explicitly.
- Managed Chrome/Edge works visibly; real native Playwright and CDP endpoints
  each complete open/observe/action, disconnect and reconnect journeys.
- Existing-profile extension mode is verified if offered. Unsupported modes,
  absent binary, bad endpoint and protocol mismatch have actionable outcomes.
- Concurrent targets cannot cross tabs or profiles; stale observations and
  revoked access refuse mutation. Stop and connection teardown do not replay
  an uncertain action or kill an independently owned browser.
- Kelpie local extraction still parks and wakes exactly once with compact
  source-linked results, including early completion and cancellation races.
- The actual browser home, local console and composer doorway are rendered
  and exercised at 1280 and 390 pixels, including empty/loading/error states.
- Generic MCP and coding-session regressions remain green; no browser UI suite
  is added to CI, and modified code stays within the 500-line file limit.

Update the affected standards and brief in the implementation. Keep this plan's
status and remaining limitations honest; move it to docs/done when complete.
The orchestrator integrates all commits, audits this brief, runs the combined
checks and opens one PR. Merge only after all repository-required checks pass.

## Primary references

- [Playwright native connection](https://playwright.dev/docs/api/class-browsertype#browser-type-connect)
- [Playwright CDP connection](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)
- [Official Playwright MCP and extension](https://github.com/microsoft/playwright-mcp)
- [Kelpie account contract](../standards/kelpie-connectivity.md)
- [Local computer controls](../executor-local-controls.md)
- [Executor access](../standards/executor-sharing.md)
