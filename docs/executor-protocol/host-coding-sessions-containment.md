# Host coding sessions: containment and teardown, per supervisor

**Parent:** [host-coding-sessions.md](host-coding-sessions.md) | **Leases:** [conversation-leases.md](conversation-leases.md)
**Scope:** Process-tree containment, agent guard, identity-checked teardown, close requests, and persistent SSO source withdrawal.

## Invariants

- Every kill checks **both** recorded `pid` and `startedAt`; missing `startedAt` is unknown and never signalled. Descendants are walked only beneath a verified root (never `taskkill /T`).
- Unreadable `startedAt` on a live agent fails start with `containment_failed` and stops the agent via host handle.
- Only `EXECUTOR_NOT_FOUND` or `EXECUTOR_DAEMON_PROOF_INVALID` (or **10 min** without successful heartbeat) triggers daemon-wide session close; transient poll/heartbeat failures close nothing.
- Close reasons are closed categorical enums (`^[a-z][a-z0-9_]{0,63}$`), never free text.
- UOA revocation keeps the executor pairing/connection intact, closes only that proof's coding-session owner namespace, and requires complete machine confirmation before clearing `access_revoked` or admitting new calls to that namespace.

## 1. Supervisor Containment Matrix

| Host / supervisor | Session host launch | Survives daemon restart | Tree teardown |
| --- | --- | --- | --- |
| Windows (desktop / hand-run) | Detached. Packaged runtime runs agent via native helper `job-run` (Job Object, `KILL_ON_JOB_CLOSE`). Dev run uses agent guard (missing packaged helper → `containment_failed`). | Yes | Packaged: helper exit kills whole job (incl. orphaned grandchildren). Dev: single System32 PowerShell checks start time + terminates on same handle per PID. |
| Windows service (virtual account) | Refused (`unsupported_supervisor`). Reads `NESSIE_EXECUTOR_SUPERVISOR=service` or System32 `whoami /user` SID ∈ {LocalSystem, LocalService, NetworkService, `S-1-5-80-…`}. Daemon injects marker only to bridge env. | — | — |
| macOS | Detached (own session) + agent guard | Yes | Group kill + descendant sweep from pre-signal `ps -A -o pid=,ppid=,pgid=,lstart=` (UTC/C locale). SIGTERM, then SIGKILL **2 s** later (**3 s** from guard on host death). |
| Linux (user systemd reachable) | `systemd-run --user --collect --unit nessie-coding-<sessionId>-<start> -p KillMode=control-group -p TimeoutStopSec=10` (`<start>` = 8 random hex digits) | Yes (never blocks executor unit stop) | Unit cgroup dies w/ host; closing host stops own unit. |
| Linux (no user systemd) | Detached (`setsid`) + agent guard (fallback logged in `host.log`; shares executor cgroup) | No | As macOS (`/proc` table). |

- **`job-run -- <program> [args…]`:** Spawns suspended → assigns Job Object → resumes. Stdio passes through; exits w/ program code. Helper refusal exits **125**: `EXECUTOR_JOB_SPAWN_FAILED` → `agent_missing`; `EXECUTOR_JOB_CONTAINMENT_FAILED` / `EXECUTOR_JOB_PARENT_GONE` → `containment_failed`. Recorded identity is the helper's.
- **Linux systemd details:** Passes env names only via `--setenv=NAME` (no secret values in `/proc/<pid>/cmdline`); derives `XDG_RUNTIME_DIR` + `DBUS_SESSION_BUS_ADDRESS` from `/run/user/<uid>`. `systemd-run` timeout **2 s**; queries `systemctl --user show --property=MainPID` for `spawn.json` (timeout w/ live `MainPID` counts as started; falls back to detached only if no `MainPID` or unsupported systemd flags). Host honours `NESSIE_CODING_SESSION_UNIT` only matching `nessie-coding-<sessionId>-*`. List: `systemctl --user list-units 'nessie-coding-<sessionId>-*'`.
- **Kill safety edge cases:**
  - Windows single PowerShell emits closing line; cut short (**10 s** timeout) → guard runs cold kill over recorded table members.
  - POSIX failed `ps` read during grace is not an empty table: keeps last good table (capped at remaining grace), 1 final **10 s** retry; if that fails too, sends **no SIGKILL** (not even to group) and logs.
  - Next host stops lost host's live agent before resuming; flushes identity + confirmed session ID past 500 ms debounce; drops unconfirmed session ID (Claude refuses duplicate `--session-id`); preserves unsent messages in `session.json` (`firstPrompt`) for redelivery once.

## 2. Agent Guard (`nessie-executor coding-session-agent-guard`)

Used on macOS, Linux without systemd unit (checked via `NESSIE_CODING_SESSION_UNIT` + `/proc/self/cgroup`), and Windows dev runs. Not used under packaged Windows `job-run` or Linux unit.

- **IPC:** Spawned detached (escapes Windows libuv kill-on-close job) w/ Node IPC fd 3. Receives argv, cwd, env over pipe (never CLI); **30 s** no-input timeout.
- **Identity:** Starts agent in own group (detached POSIX / hidden Windows), reads `startedAt`, reports `{pid, startedAt}` before relaying (host waits **60 s**; timeout closes pipe, waits **10 s**, kills guard, fails `containment_failed`). Unreadable `startedAt` triggers immediate `killChildTree` (else POSIX group).
- **Relay & exit codes:** Relays stdin/stdout/stderr; exits w/ agent code/signal once pipes close or quiet **1 s** w/ drained host buffer (never truncates final `result` line). Refusals exit **125**: `EXECUTOR_GUARD_SPAWN_FAILED` → `agent_missing`; `EXECUTOR_GUARD_CONTAINMENT_FAILED` / `EXECUTOR_GUARD_NO_AGENT` / `EXECUTOR_GUARD_HOST_GONE` → `containment_failed`.
- **Host death:** IPC pipe closing triggers identity-checked kill (POSIX: SIGTERM + **3 s** SIGKILL; Windows: pre-warmed standby PowerShell killed pid-by-pid, else cold `killChildTree` if killed pre-identity). Explicit stdin EOF travels on pipe so bare stdin drop never lets agent finish turn.
- **Guard killed outright:** Windows agent dies w/ guard's libuv job (broken-away grandchild missed in dev); elsewhere host kills surviving agent group/tree identity-checked on guard exit. Only simultaneous host+guard death defers cleanup to next host.

## 3. Daemon Teardown (`executor/src/coding-sessions-daemon.ts`)

Always invokes daemon-only `session_close_all {ownerKey?, sessionId?, reason}` (close-all fans out in parallel):

| Trigger | Reason | Behavior |
| --- | --- | --- |
| `EXECUTOR_NOT_FOUND` / `EXECUTOR_DAEMON_PROOF_INVALID` on poll / heartbeat / claim | `command_poll_failed` / `heartbeat_failed` / `claim_failed` | Closes all sessions. Tracks dispatched owner keys; first post-start teardown closes everything, subsequent idle teardowns skipped. |
| No successful heartbeat for **10 min** | `connection_lost` | Same as above (run-bound sessions still stop on any failure). |
| Heartbeat `codingSessionClose: [{ownerKey, sessionId?, reason}]` | Server reason | Runs beside heartbeat (never fails heartbeat on unknown field). Retries failed closes (cap **64**) while still listed in API's full open set; drops once absent (done / 1 d / withdrawn). Narrow race: in-flight close can hit immediate relaunch. |
| Daemon shutdown | shutdown | Only if `closeOnDaemonShutdown` is true **or** config file fails digest check (**5 s** budget, pre-MCP stop). |

- **Heartbeat inventory (`session_list_all`):** Adds `codingSessions` (newest first, ≤**32**, no prompt/transcript/path): `sessionId`, `ownerKey`, `title`, `status`, `reason`, `agent`, `root`, `updatedAt`, optional `turn`, `lastTurnEndedAt`, `totalCostUsd`. Absent `codingSessions` = bridge not queried.

## 4. Control-Plane Close Requests (`executor_coding_session_close_requests`)

Managed in `executor-coding-session-closes.ts`. Valid `EXECUTOR_CODING_SESSION_CLOSE_REASONS` (DB CHECK): `lease_ended`, `access_revoked`, `executor_paused`, `executor_revoked`, `person`, `ticket_left_flow`, `trigger_changed`, `policy_suspended`, `policy_ended`, `work_limit`, `machine_reassigned`, `mover_lost_access` (last 2 in `20260925090000_executor_coding_session_reassigned_close_reason`).

- **Only created for** private executor's pairing owner on a machine that offered/reported the bridge. Partial unique indexes keep 1 open request per owner and 1 per named session.
- **Triggers:**
  - Lease end (unless holder keeps another live lease for same agent there); fence reason beats incidental `expired`. Drain ends all leases → closes live holders' sessions (turns in flight included), leaving unleased sessions alone. New lease withdraws open `lease_ended` only (never fences or `person`).
  - Agent deny / whole-suite deny / pairing owner removed (`access_revoked`).
  - Executor paused (`executor_paused`) or revoked (`executor_revoked`; heartbeat refusal closes daemon side, rows record intent).
  - Owner **Close** (`person`, named `sessionId`, `requestExecutorCodingSessionClose`).
  - Ticket work (named `sessionId`, isolated context key untouched by owner-wide closes): `ticket_left_flow`, `trigger_changed`, `policy_suspended`, `policy_ended`, `work_limit`, `machine_reassigned` (offline past `waitingMachineHours` or placed elsewhere), `mover_lost_access` (mover lost board edit).
- **Expiry & batching:** **1 day** expiry except `machine_reassigned` and `access_revoked` (wait for confirming report even while offline). Heartbeat sends ≤**64** instructions/beat; excess rotates to back of queue.
- **Absence confirmation:** Heartbeat sample <**32** sessions confirms after **1 min** clock allowance. If full (32), signed `session-views` exchange counts acked pages on same connection, tracking matching nonclosed sessions until complete snapshot <**5,000** rows (incomplete scan, unpaged legacy view, or capped inventory cannot confirm). After observing closure, server stops offering close and waits for 1 more fresh observation before admitting new commands to that namespace.

## 5. Original SSO Source Withdrawal

- Revoking a UOA proof cancels commands captured from it and closes only that proof's owner namespace (ticket namespaces keep exact policy/work/ticket context); another healthy proof sharing the namespace suppresses close until final source withdraws.
- `access_revoked` stays pending until confirmed; new calls to that namespace wait (other local MCP servers stay usable). Session list keeps showing acknowledged-only withdrawals as closing past 1 day offline.
- **Migrations:**
  - `20261018022000_capture_coding_session_namespace`: captures namespace once per binding; null legacy captures cannot adopt later policy (require explicit re-selection).
  - `20261018023000_capture_persistent_coding_source`: immutable deduplicated grant rows storing stable proof source + namespace (survive run deletion, removed w/ executor, no roles/profiles/creds). Bound bridge call requires both binding capture and persistent grant.
  - Migration **661**: one-way terminal `withdrawnAt` after durable owner-wide `access_revoked`; complete report acknowledges close; old source never recreates; distinct healthy proof starts fresh source post-ack.
- **Lock order & team pin:** Capture/withdrawal share sorted `(executor, owner)` namespace fence. Revocation never acquires daemon executor lock post-credential-update (matches daemon control's executor→custody order). Binding + delivery recheck executor team and run channel under executor lock. Once persistent sources exist, changing pairing org, owner, or team requires a **new pairing (new executor ID)**.
