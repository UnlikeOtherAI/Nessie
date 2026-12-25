# Executor-fronted local MCP servers

**Scope:** Executor proxying host-local MCP servers (`mcp.tools`+`mcp.call`), built-in `coding-sessions`/`ollama-search` bridges, isolated ticket starts, attachment images, timing, cancellation, failure tracking (`executor/src/{mcp-dispatch,mcp-images,mcp-session-manager,local-mcp-report,command-attachments,command-recovery,coding-sessions-daemon,builtin-mcp-cli}.ts`, `worker/src/run/executor-*.ts`).
**Gate:** `pnpm --filter @nessie/executor run test:mcp`, `pnpm --filter @nessie/worker run test:unit`, `test:db`, `@nessie/admin` `test:e2e:{executor-local-mcp,executor-run-launcher,executor-coding-sessions,tool-screenshots}`.

## Isolated ticket starts

- Machine-only profile ([ticket-writers](ticket-writers.md#client-tenancy-and-isolated-writers)): command creation stamps sealed ticket profile after input summarisation (model cannot supply it). Delivery rechecks project, verified remote, registration, Computer, root, and config digest. Catalog shows only assigned Computer + Codex root (no other local MCP or host-side review). No raw creds in args/grants/events/receipts.
- Linux Bubblewrap (`executor/docs/ticket-isolation.md`): only assigned clone writable; runtime image read-only; private tmp; no host home/SSH agent/CLI profile/Git helper/review; private netns blocks loopback/abstract Unix sockets; mounts only operator's 2 fixed-destination Git + model streams; unsupported profiles fail closed.
- 1 Computer + 1 root + 1 pairing per isolated project, dedicated unprivileged OS UID (same-UID host processes can read keys; session sees `GH_TOKEN`/`FJ_TOKEN`/`NESSIE_MODEL_KEY` via `/proc` → use short-lived revocable single-client creds). Static reviewed Codex choices only.
- Status read never starts host. Removing sealed secret fences start/send/question/status (close/interrupt stay for cleanup; recovery discards queued exec). Start/send renew bound execution permit (unbound refuses). Headless guard forwards pinned checkout fd w/o systemd user unit.

## Local servers & two-operation transport

- Policy names allowed local servers (e.g., Kelpie: 157 tools global, 94 with `--browser <alias>`). Daemon proxies only `mcp.tools` (paged catalog) and `mcp.call` (invokes one tool) as one exclusive run bundle (**Local apps on this computer**, 8th option in `ExecutorRunLauncherDialog.tsx`, exclusive of browser/connected-browser/coding/command bundles).
- Launcher/resolver never leak program names, executor labels, or ids (`packages/executor-manage/test/executor-availability-resolution.test.ts`). Empty candidate renders "No computer ready: …".
- `mcp.call` forwards `arguments` untouched (daemon validates envelope only). Bad envelope → `EXECUTOR_COMMAND_ARGUMENTS_INVALID` with `fields` + `message` naming keys/schema errors, never model values (`executor/src/mcp-dispatch.ts`).

## Model discovery & argument shaping

- Shared `tool_catalog` gateway (`capabilityId: "local-computers"`): brief + guide name reviewed `mcpServers` + computer IDs. `search` or opening `server` returns compact index (group open returns full guides).
- Worker walks ≤16 `mcp.tools` pages once per program per run (1 command + `ToolCall`/page). `tool_catalog load` adds selected schemas only (1/4 model window, LRU). No schemas in guides/transcripts; no cross-run sharing.
- Exposed name binds computer, program, tool, and descriptor rev with full 128-bit digest (≤64 chars), prefixed `nessie_` so secret scanner preserves it verbatim (descriptions still redacted). Maps back to `executor_mcp_call` transport/auth/effect ledger; generic `executor_mcp_{tools,call}` remain internal. Unlisted program refused pre-send. Crash resume re-reads catalogs under fresh policy (changed/unavailable ops stay inactive).
- Argument shaping (`executor-tool-arguments.ts`): `coerceToolArgumentsToSchema` on top-level envelope; once catalog is listed, inner `arguments` top-level strings parsing cleanly to declared `number`/`integer`/`boolean` are coerced (not validated; daemon still forwards raw).

## What the model reads

`dispatch` returns raw doc (for `worker/src/task-sets/search.ts`). Model view is shaped post-dispatch (`executor-result-presentation.ts` via `execute/executor-tool-execution.ts`):

- `mcp.call` text items joined by blank lines (`isError` prefixes `"The program reported an error:"`); `structuredContent` only if no text (compact JSON ≤4,000 chars).
- Kept images: `[image N: screenshot, 131 KB]` (resolved via `executor-result-images.ts` → `imageRefs`, shown in one batch turn from `FileService`; [file-storage](file-storage.md)). Missing attachment → `[image unavailable: Nessie does not hold it for this call]`; daemon drop → `[image unavailable: <reason>]`; inline bytes → `[image: image/png, 2 KB, not shown]` (unnumbered). `resource_link` → `[resource: <name>]` (no URI/path).
- Whole view ≤12,000 chars (measured after frame-marker `> ` quoting) with `"[… N more characters not shown — ask the program for a narrower result]"`.
- Own banner framing program `<server>` as untrusted data (never sandbox banner). `readsAsFrameMarker` (NFKC + case-fold letters, preserves non-Latin scripts like Cyrillic `Е`) quotes lines that mimic frame markers. Daemon refusals are unframed (our code + message). `mcp.tools` listing + schema framed identically.

## Program output is the launch conversation's

Every `mcp.tools`/`mcp.call` dispatch stamps the run's sink with the launch conversation's scope before sending (`worker/src/run/executor-host-output.ts`), even for public channels. Replies in that channel unaffected; ticket/board writes allowed only into that public channel's project; checkpoint continuation re-derives from source runs ([disclosure-boundaries](disclosure-boundaries.md)). `buildExecutorToolset` requires explicit `hostOutput` (Task Set search passes `null`).

## Images leave the result on the machine

- `mcp-images.ts` extracts `image` items with base64 `data` when declared MIME is PNG/JPEG/WebP/GIF **and** `sniffExecutorImageMimeType` (`@nessie/schemas` `executor-attachments.ts`) matches magic bytes. Caps: ≤6 distinct images/result, ≤4 MiB each, ≤8 MiB total. Kept → `{type:'image', mimeType, attachmentDigest:'sha256:<hex>', byteLength}`; rejected → `[image unavailable: <reason>]`.
- Same base64 (≥64 chars, raw/MIME-76/PEM-64/JSON-escaped `\/`/`\n`) anywhere in text/JSON/`structuredContent` collapses to `[image: attachment sha256:…]` or rejection placeholder.
- Sidecars fsynced to `<runtimeDir>/attachments/<commandId>/<sha256 hex>.bin` *before* `command-recovery.ts` journals `result_pending` (storage failure withdraws to placeholder).
- Before receipt, `command-attachments.ts` uploads each image signed under `attachment` domain ([command-attachments](../executor-protocol/command-attachments.md)). Total budget `EXECUTOR_MCP_UPLOAD_BUDGET_MS` (50 s); per-upload deadline = 15 s + transfer at 2 Mbit/s. Each delivered upload journaled (re-upload idempotent by command+digest).
- Control plane stores in `FileService` (org-owned, charged to launch person, `mcp.call` only, 60 signed attempts/min/executor); rejects receipt naming unkept image.
- **Refusal vs retry:** 4xx (except 408, 429, 409 `EXECUTOR_CONNECTION_FENCED`, `EXECUTOR_HEARTBEAT_STALE`) or missing/mismatched sidecar is terminal — withdraw to `[image unavailable: Nessie refused it (<message>)]`, re-journal + recompute digest. Timeout/5xx/network raises `ExecutorAttachmentDeliveryDeferred` (retries next poll without stopping browser/command/coding sessions; fenced/stale still stops them).
- **Expiry cap:** past `expiresAt`, each undelivered image gets 1 last attempt; non-refusal withdraws as `[image unavailable: it could not be delivered before its command expired]` and sends receipt. Ack removes sidecars after clearing journal; daemon start sweeps orphaned sidecar dirs unless journal is unreadable.

## Screenshots in the UI

Shared `admin/src/components/shared/ToolScreenshots.tsx` renders `{attachmentId, mimeType, byteLength, filename, hasThumbnail}` (`ToolCallAttachmentSchema`, joined by `api/src/services/tool-call-attachments.ts` for accepted commands only; run-level `canReadRunExecutorImages` hides unreadable refs rather than 404):
- **Thought-process dialog** (`ThoughtProcessDialog`): `run_thinking_chunks.tool_call_id` (unique call id only); `GET /api/v1/messaging/threads/:threadId/runs/:runId/thinking` (full log re-fetched as calls return; live lines carry no refs).
- **Agent tool log** (`ToolExecutionLog`, Activity → "Tool log (technical)"): `ToolCallEntry.attachments` (`/api/v1/agents/:agentId/activity`, `/api/v1/agents/:agentId/runs/:runId/tools`).
- Serves `/api/attachments/:id/thumbnail` (else original); viewer opens in sanctioned `blocking` nesting layer ([overlays](../navigation/overlays.md)).

## Oversized/refused results & timing

- Daemon enforces 64 KiB terminal-result budget (post image strip, incl. `code`+`success`) → `EXECUTOR_MCP_RESULT_TOO_LARGE` (`mcp-session-manager.ts`). Control-plane `EXECUTOR_COMMAND_RESULT_INVALID` is replaced in `command-recovery.ts` with `{success: false, code: 'EXECUTOR_RESULT_REFUSED'}` so the lane never jams.

| Constant (`@nessie/schemas` `executor-timing.ts`) | Value / Rule |
|---|---|
| `EXECUTOR_MCP_START_TIMEOUT_MS` | 10 s (1 cold start per server via `sessionFor`) |
| `EXECUTOR_MCP_CALL_TIMEOUT_MS` | 60 s (covers entire `tools/list` walk) |
| `MCP_PROBE_MAX_YIELDS` | 10 (probe cancels/yields to queued command; cached catalog answers instantly) |
| `EXECUTOR_MCP_DAEMON_COMMAND_WORST_CASE_MS` | cold start + 1 call deadline |
| `EXECUTOR_MCP_UPLOAD_BUDGET_MS` | 50 s |
| `EXECUTOR_MCP_COMMAND_TTL_MS` | 140 s (`worst_case + 50 s + 20 s` hops; pinned by `executor/test/mcp-timing.test.ts`) |
| Worker per-tool timeout | TTL + `EXECUTOR_TOOL_TIMEOUT_MARGIN_MS` (fatal unknown outcome, never retry; catalog walk = 16 commands) |

- `stopAll` refuses new starts (`EXECUTOR_MCP_UNAVAILABLE` / `not_probed`), awaits in-flight starts, closes all, leaves manager reusable.
- Root active-time reservation maps discovered op → `executor_mcp_call` and catalog read → `executor_mcp_tools` before selecting timeout.
- Calls in one model batch dispatch sequentially; 4 `executor.command` worker subscriptions prevent cross-machine blocking. Stop checks before each call (`"Not run: the person stopped this run"`) and cancels in-flight call (~1 s release; new daemons terminate process tree; [command-cancellation](../executor-protocol/command-cancellation.md), [tech-and-run-budgets](tech-and-run-budgets.md)).

## Failures are counted per program tool

- Circuit breaker keys on exposed name (drops `default.`/`functions.`, matching preflight/claim/timeout/dispatch); 3 failures disable only that tool.
- `correctable` (uncounted, `executor-correctable-failures.ts`): `EXECUTOR_COMMAND_ARGUMENTS_INVALID`, `EXECUTOR_MCP_RESULT_TOO_LARGE`, `EXECUTOR_MCP_CURSOR_INVALID`, `isError` `MCP error -32602:` (JSON-RPC error still counts). Catalog gateway + coding-session list/review/wait use normal loop limits (wait never refused pre-run).

## Conversation leases & reserved `_meta`

- Only the local-apps pair carries across runs via a **conversation lease** (same launching person's later messages in same channel; never other members, Continue/Restart/card/approval by others, relayed/workflow/trigger). 2 h idle / 12 h max; ends on End, pause/drain/revoke/re-pair, withdrawn grant, or review dropping either key. System fact names reviewed servers only (machine name only in sole-reader DM) ([conversation-leases](../executor-protocol/conversation-leases.md)).
- Built-in bridges alone receive daemon-set `_meta` (`CodingSessionsDaemon.callMeta` requires server `coding-sessions`, argv `… serve-coding-session-mcp --config <path>`, and matching descriptor digest; hand-edited entries get none):

| `_meta` key | Value / Rule |
|---|---|
| `nessie/owner` | `sha256:` + SHA-256 of `executorId\|agentId\|actorUserId[\|contextId]` (`executorCodingSessionOwnerKeyInput`); `ExecutorMcpCallPayloadSchema` is strict `{args, runId, owner?}` (`owner` in `args` refused); `contextId` = `ticket:<policyId>:<taskId>` requires matching binding pin ([host-coding-sessions](../executor-protocol/host-coding-sessions.md)) |
| `nessie/command` | Executor command id (idempotent replay) |
| `nessie/daemon-control` | `true` for daemon teardown/report (`session_close_all`, `session_list_all`) |

## Only the name travels

- Host launch spec (argv, cwd, env) never leaves the host; errors report server name + category only (never raw spawn error).
- Server names join `localPolicyDigest` (lookup in configured list, never path arithmetic). Default policy `mcpPolicy: { mode: 'installed', disabled: [] }` auto-names discovered apps (Kelpie + Claude Code/Codex/T3 Code stdio configs; changes live-applied). Legacy teams keep `mode: 'listed'`.

## Absent is not empty, at every layer

| Layer | Absent | Empty |
|---|---|---|
| Policy `mcpServers` | no servers; both ops refused | unrepresentable |
| Heartbeat `localMcp` | daemon too old to report | reported no servers |
| DB `local_mcp` (SQL NULL, no default) | never reported | reported nothing |
| `kelpieDevices` | never probed | probed, 0 browsers |

- Single prose renderer: `formatExecutorLocalMcp` (`@nessie/executor-manage`; used by `executor_inspect` + Agent Designer; PA re-exports `formatLocalMcp`). Non-admin users see "unreadable with their access", never "never reported". Executor grants are whole-suite (`mcp.tools`+`mcp.call`, except `workspace.promote`; [global-agents](global-agents.md)).
- Availability rides signed heartbeat (`observedAt`) only when present; absent leaves stored report intact. Probing runs off heartbeat thread.
- Closed unavailable reasons (never collapsed): `not_installed`, `launch_failed`, `handshake_failed`, `unsupported_platform`, `not_probed`.

## Kelpie specifics

- No assumed port (mDNS discovery; every entry carries `lastSeenAt`). `paired` is its own field (not a failure). Instances live under `discovery.devices`.
- `kelpieDescribeCommand` replaces trailing `mcp` with `describe --json --scan-timeout 5000` (preserves `--browser <alias>` etc.; non-`mcp` ending not described). Spawns via `cross-spawn` (handles `.cmd` shims on Windows, avoiding `EINVAL`) with SDK `getDefaultEnvironment()` + policy `env` (`KELPIE_HOME`, `PATH`). Single-server failure costs only that inventory (`local-mcp-report.ts`). Failed mDNS browse reports absence, not empty.
- Budget/size kill uses `killChildTree` (`coding-session/process-control.ts`: PID+startTime on Windows, never `taskkill /T`; own process group on POSIX + `killExitedGroup` for exited parent holding stdout; shutdown calls `stopKelpieDescribes`).

## Ollama account research

Approved named server `ollama-search` (`serve-ollama-search-mcp`) exports `ollama_web_search` and `ollama_web_fetch`. Launch spec + `OLLAMA_API_KEY` stay host-local. Calls Ollama's fixed HTTPS account API (distinct from local generation; missing/bad creds, quota, and outage are distinct errors; never falls back to Ledger/other search). Direct Desktop binding without executor MCP binding lacks these tools.

## Coding sessions

Built-in bridge `serve-coding-session-mcp --config <abs>` (`executor/src/builtin-mcp-cli.ts` dispatches both bridges, host, and guard before `cli.ts`) runs Claude Code/Codex on detached `coding-session-host` (output projected/redacted as `<account>`, `<user>`, `<host>`; `--help` flag check; Job Object / systemd / `coding-session-agent-guard`; [host-coding-sessions](../executor-protocol/host-coding-sessions.md)).

- `configure` generates entry (hand-named `coding-sessions` refused). Descriptor `codingSessions` (in `localPolicyDigest`) exposes agents, permission modes, pre-allowed count, per-owner session quota (absent = not stated), env var names, root names, models/efforts, config digest (no turn spend cap; legacy `maxBudgetUsd` ignored). Rendered by `ExecutorCodingAgents.tsx`.
- Owner-only: `createExecutorCommand` + daemon poll enforce private executor + pairing owner (`EXECUTOR_CODING_SESSIONS_OWNER_ONLY`).
- Agent uses dedicated tools (`coding_session_list`, `_start`, `_wait`, `_send`, `_interrupt`, `_review`, `_close` — `wait` polls 5 s up to 10 min), never `executor_mcp_{tools,call}` (refused correctable). Own coding banner.
- Lease end, withdrawal, pause/revoke, or owner Close writes `codingSessionClose` until report clears it. Report `codingSessions` lists open metadata only (no transcripts).
- UI (`ExecutorCodingSessions`): `GET /api/v1/executors/:executorId/coding-sessions` (managers see metadata + visible agent name + closing state); `POST …/coding-sessions/close {ownerKey, sessionId}` (pairing owner only, 202, shows "Closing…").

## Verifying

- `pnpm --filter @nessie/executor run test:mcp` (uses `scripted-mcp-server.mjs`; `--test-force-exit` pinned to `@modelcontextprotocol/sdk` 1.29 ENOENT stdin-ref leak; fixtures `kelpie-screenshot-result.json`, `fake-kelpie-cli.mjs`, `hanging-kelpie-cli.mjs`, `NESSIE_TEST_EXIT_EARLY`; `mcp-timing.test.ts`, `mcp-session-manager.test.ts`, `mcp-images.test.ts`, `command-attachments.test.ts`).
- Control plane/API: `packages/executor-manage/test/executor-command-attachments.test.ts`, `api/test/{executor-command-attachments,executor-command-attachment-daemon,executor-coding-session-routes,tool-call-screenshots}.test.ts`.
- Worker: `test:unit` (`message-attachments-tool-images`, `tool-images-loop`, `inference-tool-images`, `execute/tool-image-inference`, `executor-local-apps-subprocess`, `task-set-search-dispatch`); `DATABASE_URL=… pnpm --filter @nessie/worker test:db` (`executor-tool-images`, `executor-local-apps-lane`, `executor-host-output-disclosure` w/ `executor-lane-fixture.ts`).
- Admin E2E: `test:e2e:executor-local-mcp`, `test:e2e:executor-run-launcher` (`NESSIE_EXECUTOR_RUN_LAUNCHER_E2E_FIXTURE`), `test:e2e:executor-coding-sessions` (`NESSIE_EXECUTOR_CODING_SESSIONS_E2E_FIXTURE`), `test:e2e:tool-screenshots` (`NESSIE_TOOL_SCREENSHOTS_E2E_FIXTURE`).
