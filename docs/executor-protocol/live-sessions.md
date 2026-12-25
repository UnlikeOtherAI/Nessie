# Live coding sessions — doorbell, push, alerts, and answers

**Wire:** `executor/packages/protocol/src/{executor-daemon-socket,executor-session-requests,executor-session-view,executor-coding-sessions}.ts`; event `executor.session.changed` (`packages/schemas/src/executor-realtime.ts`).
**Related:** [host-coding-sessions.md](host-coding-sessions.md) | [host-coding-sessions-containment.md](host-coding-sessions-containment.md) | [../standards/native-admin-cache.md](../standards/native-admin-cache.md)

## Invariants

- `GET /api/executor-daemon/socket` is a **doorbell only**: signals which signed HTTP exchange to run; carries no payloads; rejects client frames after `connect`.
- Admission reuses poll auth (`authorizeExecutorDaemonSocket` → `authorizeExecutorDaemonControlCall`, type `poll`): fresh `observedAt`, online on epoch, valid Ed25519 sig.
- `executor.session.changed` carries **no content** via publish-only `executor_session` scopes (live-only, never replayed). Delivery rechecks `canReadExecutorSession` / `sessionAccessWhere`.
- Only **pairing owner** receives alerts or submits answers (`canInteract`); shares confer no management or interaction rights.
- Masked answers and secret values never enter payload ciphertext, logs, realtime, or read routes; sealed values erase on first offer and sweep ≤**1 min** past **10 min** TTL.
- Executor sends `pending`/`requests` **only** after doorbell `ready` on current epoch; **API ships first**.

## 1. Doorbell Socket (`GET /api/executor-daemon/socket`)

Public upgrade (`publicRouteIp` floor). First frame ≤**10 s**:
`{ "type": "connect", "executorId": "<uuid>", "connectionEpoch": "<digits>", "observedAt": "<ISO>", "signature": "<b64url>" }`
(`Ed25519` over `canonicalExecutorPayload('nessie.executor.daemon.poll.v1', { connectionEpoch, executorId, observedAt })`, `signExecutorDaemonPayload(key, 'poll', …)`).

- **Server frames:** `{ "type": "ready", "pollSeconds": 15 }` (poll 1 s → 15 s); `{ "type": "wake", "topics": [...] }`; `{ "type": "beat" }` after `EXECUTOR_DAEMON_SOCKET_BEAT_SECONDS` (**20 s**) idle.
- **Liveness:** WS ping every **20 s** (drops unanswered); **3 missed beats** = half-open → reconnect. `executorDaemonSocketIsCurrent` rechecked every **1 min** (stale → `4401`).

| Code | Meaning | Daemon action |
| --- | --- | --- |
| `4401` | Refused/timeout/malformed or fenced/paused/revoked/removed | 1 s poll; reconnect post claim/heartbeat |
| `4409` | Replaced by newer socket on replica | None |
| `1001` | Replica shutdown | Reconnect |
| `1008`/`1009`/`1007` | Post-connect frame / oversized / non-JSON | Fix client |
| `1013` | Backpressure | Reconnect |

## 2. Wake Triggers & Fan-Out (`20261107000000_executor_live_sessions`)

Commit-time PG trigger calls `nessie_executor_daemon_wake(executor, topic, viewer)` → `NOTIFY nessie_executor_daemon_wake` `{ executorId, topics, viewer }` (no content).

| Topic | Trigger |
| --- | --- |
| `commands` | `executor_commands` insert; `cancel_requested_at` first set |
| `heartbeat` | `executor_coding_session_close_requests` insert |
| `session_views` | `executor_session_actions` insert |
| `session_views` (viewer) | `executor_host_sessions.requested_until` advances >**1 s** |

- Shared `PgListener` (`createExecutorDaemonWakeHub` in `buildApp` → `RouteDeps.executorDaemonWake`). Stateless per-replica registry; lost notify ≤1 poll; reconnect wakes all sockets/topics; shutdown sends `1001` before stopping listener.
- View reads set `requested_until` +**30 s** (≤1 notify/s/session). Socket coalesces viewer wakes **1/s/executor** trailing; non-viewer `session_views` wakes fire immediately and flush pending viewer wake.

## 3. Intake, Realtime Audience & Shares

- **Intake (`POST /api/executor-daemon/session-views`, `exchangeExecutorSessionViews`, connection lock):**
  - Stores `pending` in `executor_host_sessions.{pending_kind, pending_count, pending_answerable, pending_since}` (all-or-none CHECK; absent = none; sweep-closed clears).
  - Post-epoch daemons that previously saw `ready` hold rows ≤**10 s** awaiting new `ready` (avoids 1 s wait flash); startup holds nothing.
  - Conversation `requests` stored in encrypted snapshot. `snapshotExecutorSessions` / `diffExecutorSessions` detect status/`pending` changes once under lock.
  - `GET /api/v1/executors/executor-sessions` and session view expose `pending`.
- **Realtime (`publishExecutorSessionChanges`):** Post-commit `executor.session.changed { executorId, sessionId, status, pending, updatedAt }` on status/`pending` change (incl. first-seen, sweep-closed). Candidates: pairing owner + explicit grants (external native never shared) via `sessionGrantWhere` (private scope, selected team; ungranted org admins excluded). Publish-only `executor_session` scope (org/team/user refs, **20/publish**; unsubscribable). Delivery rechecks `canReadExecutorSession`/`sessionAccessWhere` (bound: UOA + team admission; local: principal + active org). Mixed deploys fail closed; publish errors log only.
- **Shares (`20261107173000_executor_session_grant_scope`):** Owner-only. Bound UOA email resolves via `listSelectedTeamPeople` → `PreparedExecutorSharingPeople` (actor/org/team/proof, **30 s** TTL; forged/cross-team/expired fails closed). Mutation reconsumes admission under mutation lock; removal skips lookup. Bound reads resolve names live (no fallback: null name / empty email). Grants pin issuing owner + local team; legacy bound grants stay listed as unknown provenance (no inferred scope). Mirrors: [../deployment/server-codex-retirement.md](../deployment/server-codex-retirement.md).

## 4. Alerts & Web Push

Inside intake txn, `writeExecutorSessionAlerts` writes 1 `executor_session` bell row for pairing owner per transition; key `executor-session:<executor>:<session>:<reason>:<instant>` (`executorSessionAlertReason`).

| Reason | Condition |
| --- | --- |
| `waiting` | Entered answerable wait (**once/wait**; extra requests/partial answers move `since` only; marks prior unread read) |
| `turn_finished` | Running → waiting w/ nothing pending, or `lastTurnEndedAt` moved |
| `failed` | Running → failed |
| `closed` | Running → closed (unless owner Close in last 24 h) |

- First-seen open sessions alert on `waiting` only. Checks owner grant; stores `metadata.teamId`.
- **Bell (`visibleUserAlertWhere`, `GET /api/v1/messaging/alerts`):** Pairing owner, private, not removed/revoked, matching `metadata.teamId`; `waiting` hides when answered. Returns `executorId`, `executorSession: { reason, pendingKind, sessionId, title, executorLabel }`; opens `/dev/:executorId/:sessionId`.
- **Push (`executor.session.alert`, `handleExecutorSessionAlertPush`):** Re-reads row (answered wait suppressed). Per-endpoint `authorityTarget: { kind: 'executor_session' }`, claimed under `push:<eventKey>`. Generic copy ("A coding session needs your answer", "…finished its turn", "…failed", "…ended"). Honours global push, focus mode, quiet hours, `pushCodingSessions` (default on).

## 5. Answers (`POST /api/v1/executors/:executorId/coding-sessions/:sessionId/actions`)

Body `{ id, kind: "answer", answer }` (`ExecutorSessionAnswer`); status via `GET …/actions/:id`; offered on next session-views exchange.

- **Auth/TTL:** Pairing owner only (`canInteract`, else `404 EXECUTOR_CODING_SESSION_NOT_FOUND`). Online + stored conversation (need not be <30 s). TTL **10 min** (typed input 1 min).
- **Shape (`executorSessionAnswerProblem`, `executor-session-requests.ts`, API + executor):** approvals (`command`/`file_change`/`permission`) → offered `decision`; `question` → 1/question (multi if `multiSelect`, label unless `allowCustomAnswer`); `secret` → `secret`; `question`/`secret` may send offered `decline`/`cancel`.
- **Once:** Partial unique index `(executor_id, session_id, request_id)` while `pending`/`accepted` (`20261107000300_executor_session_answer_uncertain_release`). `failed`/`expired`/`outcome_unknown` release slot. Idempotency compares `keyedDigest` (HMAC `executor.session-action`).

| Code | HTTP | Meaning |
| --- | --- | --- |
| `EXECUTOR_SESSION_REQUEST_NOT_PENDING` | 409 | Not in latest snapshot or settled |
| `EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE` | 409 | Native app only |
| `EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED` | 409 | Open answer exists |
| `EXECUTOR_SESSION_ANSWER_INVALID` | 400 | Fails `executorSessionAnswerProblem` |
| `EXECUTOR_STATE_TRANSITION_INVALID` | 409 | Offline, no snapshot, or reused `id` w/ diff body |

- **Secrets:** `secret` values and any `question` w/ `secret: true` (whole `answers` list) sealed separately (`splitSessionAnswer`/`sealSessionAnswer`, `executor.session-answer`, outside rotation inventory). `secret` excluded from fingerprint; masked answers use `keyedDigest`. First offer decrypts + erases sealed value and payload in same txn.
- **Sweep:** `executor-session-answer-expiry` (`startExecutorSessionAnswerSweep`, **1 min**, `withSweepLock`, `expireSessionActionSecrets`, batch **200** oldest first) expires + wipes sealed/payload. Admin clears masked inputs via `withoutSecrets` (`admin/src/facades/executors/session-actions.ts`).
- **Executor guarantees:** Truncated diffs/commands/inputs/file lists (or missing content) offer `decline`/`cancel` only (title prefix `"Shown in part, so it can only be declined:"`). Codex permissions never offer `accept_for_session` and restrict outside reviewed folders to `decline`/`cancel`. Claude offers `accept_for_session` only w/ concrete rule. `accepted` = in host inbox (secret file first); in-flight duplicate → `outcome_unknown` (`answer_in_progress`). Needs reviewed `ownerAnswers: true` (Codex `on-request` runs outside sandbox). Secrets write owner-only in session folder and seal into host redactions (`<secret>`).

## 6. Release Order & Verification

- **API first:** Older API `.strict()` rejects `pending`/`requests` with `400` (halts updates; blue-green swap retries). Older admin strict `ExecutorHostSessionListSchema` / `ExecutorSessionViewResponseSchema` break Dev/computer lists and session pages when populated (browser reload fixes; cached native shells fail until updated).
- **Tests (`DATABASE_URL` set):**
  - `pnpm exec turbo run test:computer-data --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=2` ([../testing/focused-gates.md](../testing/focused-gates.md#live-computers-and-conversations)) — `executor-live-sessions.test.ts`, `executor-live-session-answers.test.ts`, `executor-session-alert-reasons.test.ts`, `executor-daemon-socket{,-db}.test.ts`, `executor-session-realtime.test.ts`.
  - `test:alerts` (`@nessie/db`, `@nessie/api`), `test:executor-sessions` (`@nessie/api`).
