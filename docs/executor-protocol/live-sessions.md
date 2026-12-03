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
second. After that the server sends `{ "type": "wake", "topics": [...] }`, and
`{ "type": "beat" }` after every `EXECUTOR_DAEMON_SOCKET_BEAT_SECONDS` (twenty)
in which no other frame went out. The daemon sends nothing more: any further
message closes the socket.

| Close code | Meaning | Daemon should |
| --- | --- | --- |
| `4401` | Connect refused, not sent in time, malformed, or the connection no longer stands (fenced, paused, revoked, removed) | Fall back to one-second polling; reconnect after its next successful claim or heartbeat |
| `4409` | A newer socket of the same executor replaced this one on this replica | Nothing — the newer socket is its own |
| `1001` | The replica is shutting down | Reconnect (it lands on another replica) |
| `1008` / `1009` / `1007` | A message after the connect, too large, or not JSON | Fix the client |
| `1013` | The daemon stopped reading and frames piled up | Reconnect |

**Liveness.** The server pings every twenty seconds and terminates a socket
that did not answer the previous ping. The beat is the daemon's half of the
same check: a WebSocket ping is answered by the client library and is not
visible to every daemon, so a daemon that hears nothing for three beats knows
the socket is half-open (a silent NAT drop) and reconnects. Every frame
restarts the server's wait for the next beat, so a busy socket carries none. Every minute it asks again whether the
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
  omits it then, and one that does not never set it. After a new connection
  epoch a daemon that has seen this Nessie say `ready` before holds its rows
  back (up to ten seconds) until the new epoch's `ready`, rather than send them
  without `pending` and clear every wait for a second; at daemon start it holds
  nothing, so an older Nessie still gets its rows. A session the sweep closes
  waits on nobody;
- keeps the conversation's `requests` inside the encrypted conversation
  snapshot, as the rest of the conversation already was — it lives only while
  someone is watching;
- snapshots the rows the report can move before writing and diffs them after
  (`snapshotExecutorSessions`, `diffExecutorSessions`), so a change is decided
  under the lock, once.

The list (`GET /api/executor-sessions`) and the view now carry `pending` on the
session summary. Only the session's page shows what is asked.

When a heartbeat conflicts with a pending ticket reviewer, its signed envelope
time bounds the conflict. Recovery needs the original session from a managed
scan that started after that bound. Updated Computers sign the inventory's scan
start after negotiating `inventoryScanStart`. Older Computers can recover with
a fresh heartbeat, whose coding report timestamp precedes its managed reads.

## Realtime audience

A session whose **status or pending summary** changed — including one first
seen in this report and one the sweep closed — is published as
`executor.session.changed` (`{ executorId, sessionId, status, pending,
updatedAt }`, no content) after the transaction commits
(`publishExecutorSessionChanges`).

The publisher addresses internal routing candidates: the pairing owner and
the people with an explicit session grant (an external native session is
never shared). `sessionGrantWhere` restricts those candidates to the computer's
current private scope and selected team. A machine report has no recipient's
human proof, so a stable user ID is never membership authority. Each receiving
replica prepares the connection's own original human authority and applies
`canReadExecutorSession`, the same `sessionAccessWhere` used by the index and
content reads, immediately before WebSocket or SSE delivery. Bound reads use
consumed UOA authority and exact-team admission; unbound local reads require
the local principal and active local organisation membership. A share never
requires or grants machine-management access. Revoked proofs, expired admission,
removed grants and a different selected team prevent disclosure.

Each candidate gets a publish-only `executor_session` scope carrying only
organisation, team and user references. Clients cannot subscribe to this scope;
delivery matches their existing user and selected-team scopes, then checks the
session named by the event. An organisation admin with no session grant is
never addressed. Scopes go twenty to a publish to stay under the NOTIFY cap.

Session delivery scopes are live-only and never replayed, so a page that
reconnects reads the list again. A failed publish is logged and never fails
the report.

**Mixed-version deploys.** The event rides the existing `ws` lane. An older
replica cannot match the new delivery scope and drops it, so it cannot bypass
the new session-admission gate. A current replica also gates events from an
older publisher that still addresses team-bound user scopes. Malformed known
session events are dropped. The browser event and client subscription remain
unchanged; reconnect and ordinary session reads repair missed invalidations.

## Session shares and identity

The existing session Shares doorway remains owner-only. For a bound UOA
organisation, its email input resolves through `listSelectedTeamPeople` using
the current exact-team directory. The service accepts only the resolved stable
principal reference plus `PreparedExecutorSharingPeople`: an opaque, copied
receipt bound to the acting person, organisation, selected team and original
proof, expiring thirty seconds after the roster read began. Missing, forged,
cross-team or expired receipts fail closed. The mutation reconsumes current
human admission under the executor mutation lock. Removal needs no directory
lookup, so an obsolete grant can still be revoked during a directory outage.

Bound share reads return product references; the API resolves names and emails
through the existing live person-display adapter only after session admission.
Missing profile data stays unavailable (null name, empty email), with no durable
profile fallback. Local unbound installations retain their local email and
active-organisation-member lookup. UOA principals cannot use that local path.

`20261107173000_executor_session_grant_scope` adds only product-grant provenance:
the issuing owner and selected local team. Bound grants must still match the
computer's current pairing owner and the selected team, so reassignment cannot
carry an old share across that boundary. Existing bound grants have unknown
provenance and remain listed for their owner to renew or remove; the migration
does not infer their scope or grant access. Existing unbound grants keep their
local behavior. No UOA user/profile/membership data is copied, and no live data
cleanup runs here. Historical identity mirrors remain under the existing
[reviewed authority cutover](../deployment/server-codex-retirement.md).

## Alerts

Inside the intake transaction, `writeExecutorSessionAlerts` writes one
`executor_session` bell row for the session's **pairing owner** per transition,
keyed `executor-session:<executor>:<session>:<reason>:<instant>` so a report
retried after a lost response writes nothing twice
(`executorSessionAlertReason`):

| Reason | When |
| --- | --- |
| `waiting` | The session began waiting on the owner for something they can answer, having waited on nothing answerable in the previous report. One wait rings once: a second request joining it rings nothing, and neither does answering the first of several, though that moves `since` to the next one's. An earlier unread wait of the same session is marked read. |
| `turn_finished` | A session that was running is back waiting for input with nothing pending, or a turn began and ended between two reports (`lastTurnEndedAt` moved). |
| `failed` | A running session failed. |
| `closed` | A running session closed — unless the owner pressed Close on it in the last day. |

The summary names no request, so a wait that ended and a new one that began
between two reports read as one wait and ring once; the daemon runs its
exchange the moment a request opens or settles, so that takes both inside one
exchange. Nobody else is alerted: only the owner can act on a session. A session found
already open on the computer belongs to its own app, where its owner is sitting,
so it never alerts; a session first seen in a report alerts only for a wait.
The writer checks the owner's product grant and records its team
(`metadata.teamId`). The bell reader and each push endpoint independently check
current human authority before disclosing the alert; intake never reconstructs
UOA membership from a local mirror.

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
  and `answerable`, and the answer must fit it by the protocol's one rule,
  `executorSessionAnswerProblem` (`executor-session-requests.ts`), which the
  executor applies again when the answer arrives. An approval (`command`,
  `file_change`, `permission`) takes a `decision` among those it offers; a
  `question` takes one entry per question (one value unless `multiSelect`, an
  option label unless `allowCustomAnswer`); a `secret` takes `secret`. A
  question or a secret may instead take a `decision` it offers — `decline` or
  `cancel` — so the owner can turn it down rather than leave the agent waiting.
  The rule's `request_not_pending`, `request_not_answerable` and
  `answer_shape_mismatch` are the first, second and fourth refusals below.
- **When.** The computer must be online and a conversation stored, but the
  snapshot need not be from the last thirty seconds, as typed input's must. An
  answer lives ten minutes (typed input lives one).
- **Once.** One open answer per request: a partial unique index on
  `(executor_id, session_id, request_id)` while `pending` or `accepted`
  (`20261107000300_executor_session_answer_uncertain_release`). A failed,
  expired or `outcome_unknown` answer frees the request: an uncertain delivery
  has had its payload erased, so nothing could deliver it again, and the
  request may still be waiting on the computer. A double answer is the
  executor's to prevent — it claims each request once, and reports `accepted`
  only once the provider has the answer. The same action `id` sent again with
  the same body returns its state; the comparison is a keyed digest
  (`keyedDigest` in `@nessie/runtime`, an HMAC under a key derived from the
  at-rest ring, purpose `executor.session-action`), so nothing typed into a
  message or an answer can be recovered from the stored fingerprint by
  guessing.

| Code | Status | Meaning |
| --- | --- | --- |
| `EXECUTOR_SESSION_REQUEST_NOT_PENDING` | 409 | The request is not in the latest conversation, or is answered, cancelled or expired |
| `EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE` | 409 | It belongs to the app the session runs in and can only be answered there |
| `EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED` | 409 | Another answer to it is waiting or accepted |
| `EXECUTOR_SESSION_ANSWER_INVALID` | 400 | The answer does not fit what was asked |
| `EXECUTOR_STATE_TRANSITION_INVALID` | 409 | The computer is offline or no conversation is stored, or the same `id` was reused for a different body |

The answer reaches the daemon as an `actions` offer on its next session-views
exchange, which the action's insert rings for. Its receipt settles it as for
any action (`GET …/actions/:id`).

**A secret.** A secret request's value, and the answers to a question that
asks anything masked (`secret: true` on any of its questions — the whole
`answers` list then, so their order survives), are sealed apart from the
action payload (`splitSessionAnswer` and `sealSessionAnswer`, purpose
`executor.session-answer`; the same sealing as a secure-entry card's
`browser_field` value, and like it outside the rotation inventory because it
lives ten minutes at most). They never enter the payload ciphertext, a log
line, a realtime frame or any read route. A secret request's value stays out
of the action fingerprint too; a masked question's answers enter it only
through the keyed digest above. What is sealed is opened once, in the exchange
that offers it, and that same transaction erases the sealed value and the
payload, so no later exchange can offer it again; the action stays `pending`
until the daemon's receipt or its expiry. If that one response is lost, the
answer expires and the owner answers again — the request is still pending on
the computer.

**Its lifetime does not depend on the computer.** The exchange erases what it
settles, but only for the executor it serves, so a computer that never
reports again would keep a sealed value forever. The worker's
`executor-session-answer-expiry` sweep (`startExecutorSessionAnswerSweep`,
every minute, under `withSweepLock`) calls `expireSessionActionSecrets`: any
action past its expiry becomes `expired`, and any expired or settled one keeps
no sealed value and no payload — at most two hundred a pass, oldest first. A
sealed value therefore outlives its ten minutes by at most a minute. The page
holds what was typed masked only until the server has the action
(`withoutSecrets` in `admin/src/facades/executors/session-actions.ts`), then
resets the mutation so its variables do not keep it either.

**Mixed-version deploys.** A previous-build replica that serves a daemon's
exchange while an answer is pending cannot parse the `answer` kind if its
executor pin predates the contract; that exchange fails until the swap
completes and the daemon's retry lands on a new replica. No data is lost.

## What the executor guarantees about a request

- **What a request offers is what the owner could read.** A request whose
  command, diff, input or file list was cut to fit, or a file change whose
  content the provider did not give, offers only `decline` and `cancel`, and
  its title begins "Shown in part, so it can only be declined:". A Codex
  permissions request never offers `accept_for_session` and offers only
  `decline` and `cancel` when it names a path outside the reviewed folders;
  Claude Code offers `accept_for_session` only with a concrete rule to add. The
  executor checks the decision against the request again
  (`executorSessionAnswerProblem`, the rule this API applies too).
- **Accepted means delivered.** The executor reports `accepted` only once the
  answer is in the session host's inbox (a secret in its file first), and
  `outcome_unknown` with `answer_in_progress` while the same action is still
  being delivered; a delivery its bridge did not finish is completed or
  released on the next answer or replay.
- **Owner answers are a reviewed fact.** The coding-sessions facts carry
  `ownerAnswers: true` once a person has applied the coding-sessions
  configuration with this executor; the executor's own upgrade never adds it.
  Under Codex's `on-request` policy an approved command runs outside the
  reviewed sandbox, so the review shows it. A computer whose reviewed facts
  lack it turns every prompt down at once and never reports a request. When an
  agent drives a session for work — the CTO on a ticket — its coding agent's
  prompts now wait for the owner, who gets the `waiting` alert, instead of
  being denied.
- **Secrets stay out of the conversation.** A secret goes into one file
  directly in the session's folder, written owner-only and checked against a
  folder or link swap, and reaches the session host only sealed to that host's
  in-memory key, which adds it to the session's redactions before the agent
  hears it was saved: an agent that prints the file shows `<secret>` in every
  event and conversation snapshot, across a host restart too. Values typed into
  a question marked `secret` travel sealed and are redacted the same way.

## Release order and older clients

An executor sends a session summary's `pending` and a conversation's
`requests` only after a doorbell `ready` on its current connection epoch. Only
this API build has the socket, so `ready` is the executor's evidence that the
API will read them.

- **This API accepts both.** Both fields are optional in
  `ExecutorSessionViewExchange`: a summary without `pending` means waiting on
  nobody, a conversation without `requests` shows no requests, and either may
  appear on one session and not another in the same report
  (`executor-live-session-answers.test.ts`).
- **The API ships first.** A build from before live sessions parses the
  session-views exchange with `.strict()` schemas that know neither field, so
  it refuses an exchange that carries one with `400` and that computer's
  sessions stop updating. This API must therefore be in production before an
  executor release that sends them. The `ready` gate covers an executor that
  meets an older API, not a mixed fleet: during a blue-green swap a daemon whose
  socket is on a new replica while its exchange lands on an old one gets that
  `400` and its next exchange retries, and rolling the API back below this
  build after such an executor release refuses that executor's exchanges for
  as long as it keeps sending the fields.
- **An older admin breaks on them.** An admin bundle built before this release
  parses `GET /api/executor-sessions` with a strict
  `ExecutorHostSessionListSchema` and the session view with a strict
  `ExecutorSessionViewResponseSchema`, neither of which knows `pending` or
  `requests`. Nothing changes for it until a computer runs an executor that
  sends them — the API emits `pending` only from columns that executor fills,
  and `requests` only as the executor sent them. From then on such a tab fails
  to load the whole Dev list, and the session list on that computer's page,
  whenever any listed session is waiting on its owner; and fails to load a
  session's page while that session waits or its conversation carries any
  request, settled ones included. The realtime event is dropped unparsed, as
  above. A browser tab recovers when reloaded. A native desktop or mobile
  shell that holds an accepted older admin release
  ([native admin cache](../standards/native-admin-cache.md)) keeps failing on
  those screens until the person accepts the update.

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
  `executor-live-session-answers.test.ts` (turning a question or a secret down,
  a masked question's sealing and keyed fingerprint, an uncertain delivery
  freeing its request, the expiry sweep, reports with and without the newer
  fields), `executor-session-alert-reasons.test.ts` (the alert rules, no
  database), `api/test/executor-daemon-socket.test.ts` (admission, framing, beats, viewer
  coalescing, replacement, recheck, shutdown, two replicas over a shared
  notification), `executor-daemon-socket-db.test.ts` (the triggers ring only the
  replica holding the executor, at commit; the real poll admission accepts and
  refuses) and `executor-session-realtime.test.ts` (the event reaches only its
  addressed watcher and team, and is delivered by address alone).
- `test:alerts` on `@nessie/db` and `@nessie/api` for the bell predicate and
  record, and `test:executor-sessions` on `@nessie/api`, whose
  `test/executor-*.test.ts` glob takes the same API files.
