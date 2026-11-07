# Live coding sessions — the doorbell, the push and the answer

A coding session on a person's computer changes all the time: a turn ends, an
agent stops to ask for approval, a question or a secret, a session fails or
closes. This is how Nessie hears about it within a second, tells everyone who
may watch the session at once, rings the owner when it needs them or has
finished, and carries the owner's answer back.

The wire contract lives in the executor's own protocol package
(`executor/packages/protocol/src/`): `executor-daemon-socket.ts` (the
doorbell), `executor-session-requests.ts` (requests, answers and the pending
summary), `executor-session-view.ts` (the conversation's `requests` and the
`answer` action) and `executor-coding-sessions.ts` (the summary's `pending`).
The browser event is `executor.session.changed`
(`packages/schemas/src/executor-realtime.ts`). This page is the server half.

## The socket

`GET /api/executor-daemon/socket` is a WebSocket a daemon keeps open to Nessie.
It is a doorbell, not a channel: a frame only says which signed HTTP exchange
to run now, so every payload keeps the one verified path it already has.

**Admission is the commands poll's.** The upgrade itself is public (like the
local-inference host socket, and as a public GET it counts against the
`publicRouteIp` floor). The daemon's first message, within ten seconds, must be

```json
{ "type": "connect", "executorId": "<uuid>", "connectionEpoch": "<digits>",
  "observedAt": "<ISO timestamp>", "signature": "<base64url>" }
```

where `signature` is exactly the one on its `POST
/api/executor-daemon/commands/poll` body: Ed25519 by the machine key over
`canonicalExecutorPayload('nessie.executor.daemon.poll.v1', { connectionEpoch,
executorId, observedAt })` (`signExecutorDaemonPayload(key, 'poll', …)` in the
executor). The server runs the poll's own check
(`authorizeExecutorDaemonSocket` → `authorizeExecutorDaemonControlCall`, type
`poll`): `observedAt` fresh, the executor online on that connection epoch, the
signature valid. A socket carries nothing a poll does not already return, so it
admits exactly who a poll admits.

**Frames.** On admission the server sends `{ "type": "ready", "pollSeconds": 15 }`;
while the socket stays open the daemon polls at that pace instead of every
second. After that the server only sends `{ "type": "wake", "topics": [...] }`.
The daemon sends nothing more: any further message closes the socket.

| Close code | Meaning | Daemon should |
| --- | --- | --- |
| `4401` | Connect refused, not sent in time, malformed, or the connection no longer stands (fenced, paused, revoked, removed) | Fall back to one-second polling; reconnect after its next successful claim or heartbeat |
| `4409` | A newer socket of the same executor replaced this one on this replica | Nothing — the newer socket is its own |
| `1001` | The replica is shutting down | Reconnect (it lands on another replica) |
| `1008` / `1009` / `1007` | A message after the connect, too large, or not JSON | Fix the client |
| `1013` | The daemon stopped reading and frames piled up | Reconnect |

**Liveness.** The server pings every twenty seconds and terminates a socket
that did not answer the previous ping. Every minute it asks again whether the
admitted connection still stands (`executorDaemonSocketIsCurrent`: not removed,
not revoked or paused, same connection epoch) and closes it with `4401` if not,
so a re-claimed or revoked machine loses its socket on every replica even if it
never reconnects there.

## Wake topics and where they come from

Each fact the daemon must act on is written by whichever process owns it — the
API, the worker — so the wake is a Postgres trigger, and it fires at commit
(`20261107000000_executor_live_sessions`). Every trigger calls
`nessie_executor_daemon_wake(executor, topic, viewer)`, which notifies the
`nessie_executor_daemon_wake` channel with `{ executorId, topics, viewer }` and
nothing about what changed.

| Topic | Rung when | Trigger |
| --- | --- | --- |
| `commands` | A command is dispatched to the executor, or its cancellation is requested | `executor_commands` insert; `cancel_requested_at` first set |
| `heartbeat` | A coding-session close is requested (the close list rides the heartbeat response) | `executor_coding_session_close_requests` insert |
| `session_views` | A person sends input, interrupts or answers | `executor_session_actions` insert |
| `session_views` (viewer) | A person opens a session's page, or keeps it open | `executor_host_sessions.requested_until` moves more than a second ahead |

**Across replicas.** Every API replica listens on the channel through its one
shared `PgListener` (`createExecutorDaemonWakeHub`, built once in `buildApp`
and passed as `RouteDeps.executorDaemonWake`). A notification reaches every
replica; the one holding that executor's socket sends the frame. The registry of
this process's own sockets is the only state; nothing durable lives there. A
lost notification costs at most one poll interval, and when the listener
reconnects every socket is woken for every topic. On shutdown the hub closes
its sockets with `1001` before the listener ends.

**Viewer wakes are rate-limited twice.** Every view read sets
`requested_until` thirty seconds ahead, so the trigger fires only for a read
more than a second after the previous one: at most one notification a second
per session. The socket then coalesces viewer wakes to one frame a second per
executor, trailing, so a page polling every half second still reaches the
daemon within a second. Any other `session_views` wake goes out at once and
answers a viewer waiting behind it.

## Intake

The session-views exchange (`POST /api/executor-daemon/session-views`,
`exchangeExecutorSessionViews`) is where a session's state arrives. It runs
under the executor's connection lock, so two reports of one executor never
interleave, and it now also:

- stores each reported session's `pending` summary in four columns on
  `executor_host_sessions` (`pending_kind`, `pending_count`,
  `pending_answerable`, `pending_since`; all or none, by CHECK). A summary
  without `pending` means waiting on nobody — a daemon that knows the field
  omits it then, and one that does not never set it. A session the sweep
  closes waits on nobody;
- keeps the conversation's `requests` inside the encrypted conversation
  snapshot, as the rest of the conversation already was — it lives only while
  someone is watching;
- snapshots the rows the report can move before writing and diffs them after
  (`snapshotExecutorSessions`, `diffExecutorSessions`), so a change is decided
  under the lock, once.

The list (`GET /api/executor-sessions`) and the view now carry `pending` on the
session summary. Only the session's page shows what is asked.

## Realtime audience

A session whose **status or pending summary** changed — including one first
seen in this report and one the sweep closed — is published as
`executor.session.changed` (`{ executorId, sessionId, status, pending,
updatedAt }`, no content) after the transaction commits
(`publishExecutorSessionChanges`).

It is addressed to the session's watchers and nobody else: the pairing owner
and the people it is shared with (a session found already open on the computer
is never shared), each kept only if `sessionWatcherWhere` — the predicate
`GET /api/executor-sessions` and every session read apply — admits them in that
team. Each gets the event on their own `user` scope bound to the local team the
computer is visible in, so a socket standing in another team never sees it.
An organisation owner who administers the computer but neither paired it nor
was given the session is not addressed. Scopes go twenty to a publish to stay
under the NOTIFY cap.

User scopes with a team are delivered live and never replayed, so a page that
reconnects reads the list again. A failed publish is logged and never fails
the report.

**Mixed-version deploys.** The event rides the existing `ws` lane with a
`scopes` array of `user` scopes, which the previous build's fan-out already
handles: it delivers to the same addressed sockets, and the previous admin's
`WsServerMessageSchema.safeParse` drops the unknown event. Nothing on the
server side reads its payload, so no replica can crash on it.

## Alerts

Inside the intake transaction, `writeExecutorSessionAlerts` writes one
`executor_session` bell row for the session's **pairing owner** per transition,
keyed `executor-session:<executor>:<session>:<reason>:<instant>` so a report
retried after a lost response writes nothing twice
(`executorSessionAlertReason`):

| Reason | When |
| --- | --- |
| `waiting` | The session began waiting on the owner for something they can answer. A new wait has a new `since`; a second request joining the same wait rings nothing. An earlier unread wait of the same session is marked read. |
| `turn_finished` | A session that was running is back waiting for input with nothing pending, or a turn began and ended between two reports (`lastTurnEndedAt` moved). |
| `failed` | A running session failed. |
| `closed` | A running session closed — unless the owner pressed Close on it in the last day. |

Nobody else is alerted: only the owner can act on a session. A session found
already open on the computer belongs to its own app, where its owner is sitting,
so it never alerts; a session first seen in a report alerts only for a wait.
The owner is alerted only while they may still watch the session, and the row
records the team they watch it from (`metadata.teamId`).

**The bell.** `visibleUserAlertWhere` shows a row to the computer's pairing
owner while the computer is theirs, private, not removed or revoked. A `waiting`
row shows only while the session still waits on something answerable, so
answering it — from Nessie or at the computer — clears it with nothing to
delete; the others are history and stay. The team arm matches
`metadata.teamId`. `GET /api/alerts` returns `executorId` and
`executorSession: { reason, pendingKind, sessionId, title, executorLabel }`,
the names read when the bell is. The row opens `/dev/:executorId/:sessionId`.

**The ring.** The same transaction queues `executor.session.alert` with the
row's event key as its idempotency key. The worker
(`handleExecutorSessionAlertPush`) re-reads the row — a wait answered before the
job ran rings nothing — and rings the owner's devices through the shared push
delivery, admitted per endpoint against the computer
(`authorityTarget: { kind: 'executor_session' }`: the pairing owner, in the
alert's team) and claimed per device under `push:<eventKey>`. The copy is
generic — "A coding session needs your answer", "…finished its turn",
"…failed", "…ended" — because it reaches a lock screen. Global push off, focus
mode and quiet hours apply, and so does the person's own switch,
`pushCodingSessions` (absent means on).

## Answers

`POST /api/executors/:executorId/coding-sessions/:sessionId/actions` accepts
`{ id, kind: "answer", answer }` (`ExecutorSessionAnswer`):

- **Who.** Only the pairing owner (`canInteract`). A person the session is
  shared with, and anyone else, gets `404 EXECUTOR_CODING_SESSION_NOT_FOUND`,
  exactly as for typed input.
- **What.** The request must be in the latest stored conversation, `pending`
  and `answerable`. An approval (`command`, `file_change`, `permission`) takes
  a `decision` among those it offers; a `question` takes one entry per question
  (one value unless `multiSelect`, an option label unless `allowCustomAnswer`);
  a `secret` takes `secret`.
- **When.** The computer must be online and a conversation stored, but the
  snapshot need not be from the last thirty seconds, as typed input's must. An
  answer lives ten minutes (typed input lives one).
- **Once.** One open answer per request: a partial unique index on
  `(executor_id, session_id, request_id)` while `pending`, `accepted` or
  `outcome_unknown`. A failed or expired answer frees the request. The same
  action `id` sent again with the same body returns its state.

| Code | Status | Meaning |
| --- | --- | --- |
| `EXECUTOR_SESSION_REQUEST_NOT_PENDING` | 409 | The request is not in the latest conversation, or is answered, cancelled or expired |
| `EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE` | 409 | It belongs to the app the session runs in and can only be answered there |
| `EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED` | 409 | Another answer to it is waiting, accepted, or of unknown outcome |
| `EXECUTOR_SESSION_ANSWER_INVALID` | 400 | The answer does not fit what was asked |
| `EXECUTOR_STATE_TRANSITION_INVALID` | 409 | The computer is offline or no conversation is stored, or the same `id` was reused for a different body |

The answer reaches the daemon as an `actions` offer on its next session-views
exchange, which the action's insert rings for. Its receipt settles it as for
any action (`GET …/actions/:id`).

**A secret.** Its value is sealed apart from the action payload
(`sealSessionAnswerSecret`, purpose `executor.session-answer`; the same sealing
as a secure-entry card's `browser_field` value, and like it outside the
rotation inventory because it lives ten minutes at most). It never enters the
payload ciphertext, the action fingerprint, a log line, a realtime frame or any
read route. It is opened once, in the exchange that offers it, and that same
transaction erases the sealed value and the payload, so no later exchange can
offer it again; the action stays `pending` until the daemon's receipt or its
expiry. If that one response is lost, the answer expires and the owner answers
again — the request is still pending on the computer.

**Mixed-version deploys.** A previous-build replica that serves a daemon's
exchange while an answer is pending cannot parse the `answer` kind if its
executor pin predates the contract; that exchange fails until the swap
completes and the daemon's retry lands on a new replica. No data is lost.

## Verification

The live-session paths ride the existing focused gates. Export an isolated,
migrated `DATABASE_URL` for each:

- `pnpm exec turbo run test:computer-data --filter=@nessie/executor-manage
  --filter=@nessie/api --concurrency=2` — the gate the
  [focused gates](../testing/focused-gates.md#live-computers-and-conversations)
  catalogue already names. It now also runs
  `executor-manage/test/executor-live-sessions.test.ts` (who a change reaches
  and once-per-transition publishing, alerts and the bell, answer authorization,
  refusals, lifetimes and secret handling),
  `executor-session-alert-reasons.test.ts` (the alert rules, no database),
  `api/test/executor-daemon-socket.test.ts` (admission, framing, viewer
  coalescing, replacement, recheck, shutdown, two replicas over a shared
  notification), `executor-daemon-socket-db.test.ts` (the triggers ring only the
  replica holding the executor, at commit; the real poll admission accepts and
  refuses) and `executor-session-realtime.test.ts` (the event reaches only its
  addressed watcher and team, and is delivered by address alone).
- `test:alerts` on `@nessie/db` and `@nessie/api` for the bell predicate and
  record, and `test:executor-sessions` on `@nessie/api`, whose
  `test/executor-*.test.ts` glob takes the same API files.
