# Shared coding-session detail: source checkpoint

This checkpoint changes the existing native detail at
`/dev/:executorId/:sessionId` and
`/admin/computers/:executorId/sessions/:sessionId`. Both still render
`ExecutorSessionWatch`. Dev's list and the computer's Sessions tab remain its
entry points. No separate catalog, authority service or tool registration is added.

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

## T3 presentation boundary and blockers

The subsequent [source connection contract](session-detail-connection.md) assigns
one type-only producer interface to T08 and browser client exports to T19. It
records the catalog and WebMCP integration hunks without importing their unmerged
implementations into this worktree. Full composition still waits for those
parent-integrated prerequisites.

`facades/executors/t3-session/original-types.ts` aliases the original projection,
stream snapshot fields and item-read input/result from the generated
`@nessie/schemas/t3-session` exports. No original record is converted into
`ExecutorSessionConversation`.

`components/features/executors/session/T3SessionHistory.tsx` consumes an original
projection after its source reducer has applied it. It preserves visible-row
ordering, inherited source identities, opaque earlier-history cursors and lazy
item reads. A lazy response must match both original thread and item IDs before
rendering. Component keys also include computer, environment and viewed thread.
Pending reads abort on row replacement/unmount; an old response cannot overwrite
a newer row. It renders supported text, plans, command output and diffs, and says
when an item needs an unbound viewer. It never dumps arbitrary tool/request JSON.
There is no projection merger, stream cursor tracker or provider engine here.

**This renderer is not mounted in the product yet.** Private base
`426cafa72642f6addd72712779e3da639bb26084`, public pin
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8` has no admitted source-resolved detail
response or browser-safe original client-state export. The strict native view
response contains no T3 source connection. Required original seams include
`state/orchestrationV2Projection.ts`, `threadHistoryMerge.ts`, `threadState.ts`,
`threads.ts` and `threadHistoryController.ts` from the pinned client runtime.
The source owner must expose their actual dependency closure through
`@nessie/t3-session-source`; the gateway/catalog owner must supply the admitted
computer/environment/thread connection. Dependent composition starts from the
parent-integrated prerequisite, not another worker's unreviewed branch.

Full bounded/deferred/inherited history, live/replay/reconnect, T3 composer,
queue/request/plan/family/settings controls and exact T3 cold routes are still
open. The unmounted presentation is not evidence for P04/P08/P09/P11–P19/P23/P31
or source parity. Native bounded history and experimental queue/push retain their
existing limitations. Legacy native secret cards still need T13's canonical
save/use/delivery integration; this checkpoint does not claim it.

## Canonical operation handoff for WebMCP and MCP

| Capability | Existing canonical input/result | Kind and authority | Retry/receipt rule |
| --- | --- | --- | --- |
| Native detail | `GET /api/executors/:executorId/coding-sessions/:sessionId/view?conversation=1`; `ExecutorSessionViewResponseSchema` | Finite; current selected-team session read | Existing view reads and realtime invalidation; no inferred T3 capability |
| Native send/queue/push/interrupt | Existing `/actions` POST; `ExecutorSessionActionBodySchema` → `ExecutorSessionActionStatusSchema` | Finite; current canonical session interaction grant and supported native mode | Preserve exact UUID/body; API receipt is not provider completion |
| Native delivery reconciliation | Existing `/actions/:id` GET; same status schema | Finite; same current actor/session authority | Read the retained ID; unknown/expiry is not permission to resend under a new ID |
| T3 earlier history, pending composition | Original `threadHistoryPage` HTTP descriptor, exact cursor/thread and original page result | Finite; fresh/bounded canonical read, including inherited sources | Original history controller/reducer owns merge and non-advancing-cursor rejection |
| T3 lazy body, pending composition | `orchestration.getTurnItem`; original `threadId`, `itemId`, optional revision → original `{ item }` | Finite; independently authorize the source thread/item | Cancel the wait on unmount; verify returned identity; no execution effect |
| T3 live detail, pending composition | `orchestration.subscribeThread`; original input/stream schema | Stream; admitted exact environment/thread, current revocation | Original source sequence/reducer and bounded stream handles; no unbounded tool JSON |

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
  interrupt/draft separation and rejected persisted answers/malformed operations.
- Run the scoped admin typecheck, `pnpm lint:translations`, and focused ESLint
  after this worktree's dependencies and schema declarations exist.
- On an allocated unused admin port, run
  `pnpm --filter @nessie/admin test:e2e:session-detail` headlessly. It reuses the
  existing Dev fixture and product components at 1280 and 390 pixels. It covers
  native reload/retry, offline drafts, blocked storage, Interrupt preserving text,
  unknown delivery across reload, read-only recovery refusal and cold Back.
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
