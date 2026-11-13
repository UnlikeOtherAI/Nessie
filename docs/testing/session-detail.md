# Shared coding-session detail: source checkpoint

This checkpoint changes the existing native detail at
`/dev/:executorId/:sessionId` and
`/admin/computers/:executorId/sessions/:sessionId`. Both still render
`ExecutorSessionWatch`. Dev's list and the computer's Sessions tab remain its
entry points. No separate catalog, authority service or tool registration is added.

The original T3 detail now supplies its atomic host port to the existing finite
page-tool adapter and registration hook; see [finite page reads](t3-finite-read-webmcp.md).
Native Watch registration, reducers and history remain unchanged.

## Native detail behavior

The composer uses the existing selected-person/team `useDraft` storage boundary,
keyed by the exact computer and index session ID. These are product index IDs;
they do not replace original T3 environment/thread identities. The component also
remounts on computer, session or interaction-permission changes so another computer
with an equal session ID cannot inherit local answers or delivery state.

Unsent text survives leaving, reload and offline use. Ordinary native sends and
interrupts save their exact action body and UUID before posting to the existing
action route. A blocked storage write prevents that post and leaves the text.
An interrupted turn does not discard the unsent instruction. Request answers
remain on the existing ephemeral sealed-answer path and never enter this recovery
record. The shared draft credential detector is an additional storage guard,
not a guarantee that arbitrary pasted credentials are recognized or safely delivered.

After a lost POST response, explicit Retry uses the same action body/UUID.
After receipt acknowledgement, reload queries the same action status without
posting again. Accepted/failed outcomes release the composer; unknown/expired
outcomes retain the identity and offer a status read. They do not allocate another
send. Server receipt, provider consumption and completion remain different facts.
Read-only viewers do not restore owner drafts or expose recovered action controls.

The detail header no longer displays turn totals or cost. Dev Back uses the shared
navigation resolver, with the ordinary route dispatcher as its shell-free fallback.

## Source resolution and original T3 detail

Both existing doorways resolve the UUID route through the canonical detail
producer before mounting a source reader. The catalog's `?source=` survives
reload and becomes the backend `sourceHint` assertion. Unknown hints, denied
access and identity mismatches show a retryable error and never fall through
to the native view. Native source/provider behavior and WebMCP registration
remain on the existing native component and shared session transport.

The browser producer uses the existing API client and the original connection
codec; see [source connection](session-detail-connection.md). `useT3Thread`
binds the requested T19 `BrowserThreadHost.open` seam to the admitted connection
and original thread ID. The host owns the original supervisor, bounded snapshot
loader, state/reducers, sequence replay, reconnect and history controller. The
React adapter owns cancellation, admission deadline and display only. Host
retirement clears the rendered state when `closed` resolves, before asynchronous
cleanup finishes. Cleanup failure remains owned and retried by the host; no
callback asserts that cleanup succeeded. Fresh Retry resolves and connects anew.

The hook returns `{port, failed, historyFailed, unavailable}` or no current
read. The `port` pairs exact checked public identity/scope and the actual host
signal with its corresponding original state. It contains no bootstrap envelope
or readiness flag. Each opening has its own binding and scope key, including a
retry of the same route. Resolution retry/client replacement and host replacement
are fenced in render, before effect resets; layout cleanup retires handlers and
page registrations. `assertCurrent()` reads the latest same-host original state.
History and item calls reject stale identity before dispatch and after completion.
The history component remounts on the host scope key so local expanded rows and
lazy bodies cannot survive into a new capture or source.

Finite page capabilities require original live state with data and no error.
The retained finite runtime has no subscriptions and cannot provide that state;
its bootstrap/cache/finite snapshot does not enable tools. T3 execution remains
unavailable under the existing read-only connection.

`T3SessionHistory` renders the original projection without native DTO conversion.
It preserves original visible-row order and inherited source identities. Earlier
history and collapsed-work reads use the original history controller; lazy item
reads retain the original thread/item input and verify both response identities.
No projection merger, stream cursor tracker or provider engine is implemented
here. Supported text, plans, command output and diffs have readers; unsupported
viewers and request actions remain explicit. No arbitrary tool/request JSON,
cost, token, billing or operational statistics widget is added.

T08 currently issues `thread_read` detail connections, including for owners.
There is no canonical execution grant in that response. Consequently T3 composer,
queue changes, request answers, plan execution, family mutations and settings
changes remain unavailable. Enabling them requires the canonical execute
admission and original command/receipt/outbox path, not a locally inferred owner
flag or a native-action fallback. Native experimental queue/push retain their
existing limitations; this checkpoint does not establish full source parity.

The exact parent public host revision
`148d56ad15c64b4b3c2e8266b811197558a054c9` is merged into this worker's public
branch as `082ea663724ace40ebc392f759128f3853ed2105`. The private indexed
executor pin remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`; only the parent
advances it during integration. Combined compiler/runtime/browser qualification
is still required. The authored consumer establishes no live original source,
protected custody, human continuity or provider acceptance.

## Canonical operation handoff for WebMCP and MCP

| Capability | Existing canonical input/result | Kind and authority | Retry/receipt rule |
| --- | --- | --- | --- |
| Native detail | `GET /api/executors/:executorId/coding-sessions/:sessionId/view?conversation=1`; `ExecutorSessionViewResponseSchema` | Finite; current selected-team session read | Existing view reads and realtime invalidation; no inferred T3 capability |
| Native send/queue/push/interrupt | Existing `/actions` POST; `ExecutorSessionActionBodySchema` → `ExecutorSessionActionStatusSchema` | Finite; current canonical session interaction grant and supported native mode | Preserve exact UUID/body; API receipt is not provider completion |
| Native delivery reconciliation | Existing `/actions/:id` GET; same status schema | Finite; same current actor/session authority | Read the retained ID; unknown/expiry is not permission to resend under a new ID |
| T3 earlier/collapsed-work history | Original `threadHistoryPage` HTTP descriptor, exact cursor/thread and original page result | Finite; fresh/bounded canonical read, including inherited sources | Original history controller/reducer owns merge and non-advancing-cursor rejection |
| T3 lazy body | `orchestration.getTurnItem`; original `threadId`, `itemId`, optional revision → original `{ item }` | Finite; independently authorize the source thread/item | Cancel the wait on unmount; verify returned identity; no execution effect |
| T3 live detail | `orchestration.subscribeThread`; original input/stream schema | Stream; admitted exact environment/thread, current revocation | Original source sequence/reducer and bounded stream handles; no unbounded tool JSON |

Dedicated tool owners register these same operations. Browser draft recovery is
local presentation state, not an alternate MCP execution or authority path.
No WebMCP/internal-MCP/external-MCP execution has been qualified by this checkpoint.

## Focused verification

All functional checks below are **authored, unrun** in the SOURCE/TINY lane.
The worktree has no installed dependency graph. Obtain the parent's serial heavy
window before installing, compiling, running tests or launching a browser/server.
Maxis must meet the parent's free-memory reservation; concurrency is one, compiler
heap at most 5120 MiB and test heap at most 512 MiB. Do not use sibling dependencies
or artifacts. No native app changed and no native build is required.

- Export the allocated `DATABASE_URL` and `TZ=UTC`; run
  `pnpm exec turbo run test:session-detail --filter=@nessie/admin --concurrency=1`.
  Its prerequisite builds use this worktree's graph; the unit fixture itself uses
  no database. It covers exact key separation, multilingual retry payloads,
  interrupt/draft separation, rejected persisted answers/malformed operations,
  original connection decoding, identity/scope checks and in-flight retirement.
  `session-detail-thread-port.test.ts` adds six render-free fixtures for atomic
  opening selection, same-route host replacement, expiry/account retirement,
  stale in-flight handlers, inherited-item refusal and original-state gating.
  They use production port functions and controlled original-codec data/host IO;
  they do not qualify the React lifecycle or real original host transport.
- Run the scoped admin typecheck, `pnpm lint:translations`, and focused ESLint
  after this worktree's dependencies and schema declarations exist.
- On an allocated unused admin port, run
  `pnpm --filter @nessie/admin test:e2e:session-detail` headlessly. It reuses the
  existing Dev fixture and product components at 1280 and 390 pixels. It covers
  native reload/retry, offline drafts, blocked storage, Interrupt preserving text,
  unknown delivery across reload, read-only recovery refusal and cold Back.
  T3 cases cover unavailable/offline/denied/source mismatch/connect denial and
  reject native fallback. A separate render fixture uses original codecs and
  reducers for lazy reads, inherited duplicate item IDs, earlier-history failure
  recovery and replayed updates. This is presentation evidence only; it does
  not exercise the real mounted HTTP/WebSocket handshake or admission.
  This synthetic fixture establishes neither original T3 nor native-provider acceptance.

The Dev fixture's small additional content-context initializer supplies a synthetic
client storage partition; it grants no server authority. Existing Dev fixture
scenarios get independent partitions. The detail fixture supplies a stable partition
to exercise reload and scenario changes.

The source lane ran only `git diff --check`, Node 24.19.0 built-in
`node --max-old-space-size=384 --check` on the two new facade modules, the unit
fixture, the browser fixture and its runner, and a bounded built-in JSON parse of
all seven new translation objects. These are not TypeScript compiler,
translation-lint or functional passes; TSX rendering was not executed.

Before integration can be called complete, exercise actual native Codex and Claude
through the existing Dev doorway, then actual admitted T3 retained/live detail and
every enabled control. Capture matching base/after desktop and phone screenshots
for changed states, outside Git, and embed them in the parent's final PR. No
browser screenshots, signed runtime, source-human binding or provider journey was
produced in this source checkpoint.

## Source-only self-review

The final source review checked native WebMCP hook/ref preservation, shared
native submit/status transport, original source/provider separation, absent
execution grants, exact-thread lazy-body limits, route/content cancellation and
host retirement. History failures stay local to history. Connection failures no
longer retain a connecting status. The UI callback captures only the original
thread ID, not the bootstrap envelope. Bootstrap and cache retirement belong to
the parent-integrated host.

Builtin Node syntax checks cover the changed TypeScript without JSX and the
journey runner. Seven locale JSON files parse and have identical detail keys;
`git diff --check` passes. These checks execute no functional fixture and do not
parse TSX, typecheck, lint translations or render a screen.

Pending manual journeys: both real detail doorways at 1280/390; canonical
source denial, revocation, expired grant and account/team switch; original
mounted descriptor/OAuth/HTTP/WS synchronization, reconnect/replay and history;
native same-ID send recovery; browser WebMCP plus internal/external MCP through
the dedicated tool workers. Keep source ownership/physical custody unqualified
until those producers and actual journeys are accepted.

The atomic-port checkpoint adds a pending race journey at both 1280 and 390 px:
while history/item/page reads are pending, replace the source capture, navigate
to an equal-ID thread on another computer, retry the same route, switch account
and team, and expire/close the host. The prior title/body and tool registration
must disappear before a replacement state renders; late results must be refused.
On a real subscription-capable source, verify ordinary state updates retain the
same host lifetime and reconnect uses original state transitions. On the finite
retained runtime, verify tools remain unavailable without inventing live state.
These browser cases are specified, not executed in the source-only lane.

Atomic-port source verification: Node 24.19.0 with a 384 MiB heap syntax-parsed
`thread-port.ts`, `use-thread.ts`, `use-detail.ts`, `use-page-tools.ts` and
`session-detail-thread-port.test.ts`; the package manifest JSON parsed and
`git diff --check` passed. No functional fixture, compiler, JSX parser, browser,
server, install or native job ran. No strings changed; seven existing translations
are reused. The only task registration hunk adds the new render-free fixture to
the existing admin `test:session-detail` command. Root owns integration and any
shared manifest conflicts; the private executor pin is unchanged.
