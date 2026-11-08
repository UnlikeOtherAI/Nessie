# T12 control adapter handoff

The assigned private worktree is
`C:/Users/ondre/.t3/worktrees/Nessie/t3-7119874c`, branch
`t3/t3-session-control-tools`, from `426cafa72642f6addd72712779e3da639bb26084`.
Its initialized public submodule uses `t3/session-control-tools`, from
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Public source is pushed through
`a7c1ed172b3ec89980da79f5255f97d971520b61` (preceded by
`41b35a2f3d1473839ae854aa460d7ce79d7f33ff` and
`16ed256887336663357436f90c3dc7a418963b70`). The private gitlink remains at its
assigned base; parent integration owns advancement. No PR or release was made.

Source implementation lives in the public executor's
[control adapter](../../../executor/docs/t3-session-control.md). It reuses the
pinned original dispatch/launch intake and writer services, including preparation
retry, queue commands, fresh context, fork/sidechat/merge and delegated work.
The narrow bridge entry is `executor/src/coding-session/t3-control.ts`; the
WebMCP/MCP inventory is `executor/src/t3-session/tools/control.ts`.

This source checkpoint installs no bridge, tool, provider or schedule runtime.
`executeSessionControl` accepts the original method-correlated request and
separately stamped original provenance. Runtime composition must evaluate it in
the same admitted Effect writer graph after fresh command/session/environment/
generation authority. T03C remains the custody/native-effect authority owner.
No unintegrated custody branch is treated as proof and no executor pin is advanced
by this worker. Existing native session routes remain separately owned.

The original `CommandReceiptStoreV2` observer preserves accepted/rejected and
uncertain outcomes. It does not report completion from command acceptance.
`waitForSessionWork` preserves original `untilDelegatedWorkSettled`, timeout and
`resultRun`. Client commands cannot forge delegated completion acknowledgements
or internal provider records. No new queue, schedule journal or session engine
is introduced.

Schedules have the original required service port and adapters, with no default
layer. The source runtime contains executable scheduler startup, raw webhook
secret persistence and metrics, so binding waits for canonical secret use,
per-occurrence owner admission and durable transport reconciliation. The original
methods have no command ID; never auto-retry an ambiguous `runNow`. Imported
schedule/effect rows remain quarantined. All schedule operations, including list
subscription, require owner authority and stored-target resolution.

Shared registration hunks are limited to the public engine export/input registry,
ordered patch family, lint input discovery and focused Turbo scripts. The privacy
combined-manifest verifier must bind the new producer revision and five-family
order. Parent owns integration of those hunks with other package exports.

Only bounded built-in Git-source generation, ordered manifest composition and
TypeScript syntax probes have run. Dependency installation, module linking,
typechecks, focused fixtures, original SQLite receipt tests and manual user
journeys remain unrun pending a serial heavy window and runtime/gateway binding.
The fixture service endpoints are explicitly synthetic; they do not establish
authority, native custody or provider execution.

Delivery still requires the shared Dev/computer Sessions entry and all applicable
UI, WebMCP and internal/external MCP paths, including actual T3 sessions and
separate native Codex/Claude sessions. Exact source/environment/thread identities,
queue IDs/order, denied/revoked delivery and uncertain reconnect recovery remain
manual acceptance obligations. No P01–P38 completion is claimed here.
