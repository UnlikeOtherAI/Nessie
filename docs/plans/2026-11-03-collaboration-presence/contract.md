# Collaboration presence — the contract

Wire schemas, routes, the publish door, timings and the worker side. This file
is what the backend agent builds to and what the admin consumes. Symbols named
here are to be created unless marked *(exists)*.

## 1. Schemas — `packages/schemas/src/collaboration-presence.ts`

Exported through `packages/schemas/src/index.ts` beside `realtime-document.js`.
Every `max` below is a hard refusal at the publish door, so a frame is bounded
well under `NOTIFY_PAYLOAD_LIMIT_BYTES` (a full frame is under 1 KB).

```ts
export const COLLAB_PRESENCE_LIMITS = {
  heartbeatMs: 10_000,          // sender, while the tab is visible / a tool call runs
  peerExpiryMs: 30_000,         // receiver: three missed heartbeats
  throttleMs: 100,              // sender: one frame per window, latest wins
  reannounceJitterMs: 500,      // spread of the answer to a request
  idleAfterMs: 60_000,          // client: no input in a visible tab → mode 'idle'
  snapshotWindowMs: 2_000,      // collector: request hop + jitter + each answer's POST and NOTIFY
  maxFramesPerSecond: 10,       // per (participantId, clientId), per replica
  maxClientIdChars: 64,
  maxHeadingChars: 120,
  maxDraftChars: 256,           // the spreadsheet detail's own cap (exists as SPREADSHEET_LIMITS.maxDraftChars)
  maxParticipantsInSnapshot: 50,
} as const

export const COLLAB_SURFACES = ['document', 'spreadsheet'] as const
export const CollabSurfaceSchema = z.enum(COLLAB_SURFACES)

export const COLLAB_MODES = ['viewing', 'editing', 'reading', 'writing', 'idle'] as const
export const CollabModeSchema = z.enum(COLLAB_MODES)
/** Modes only a write grant may publish. */
export const COLLAB_WRITE_MODES: ReadonlySet<CollabMode> = new Set(['editing', 'writing'])

export const CollabParticipantRefSchema = z.object({
  type: z.enum(['user', 'agent']),
  id: z.string().uuid(),                 // User.id or Agent.id — the stable subject reference
  runId: z.string().uuid().optional(),   // agents only; one run is one client
  actingForUserId: z.string().uuid().optional(), // agents only; resolveEffectiveUserId when present
})

export const CollabSectionAnchorSchema = z.object({
  kind: z.literal('section'),
  headingText: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxHeadingChars),
  /** Index among headings with the same text, 0-based; disambiguates duplicates. */
  ordinal: z.number().int().min(0),
})

export const CollabCellsAnchorSchema = z.object({
  kind: z.literal('cells'),
  sheet: z.number().int().min(0),
  /** Stamped by the server from the head; a sender's value is overwritten. */
  sheetName: z.string().max(200).optional(),
  selection: SpreadsheetSelectionSchema,                    // exists
  cursor: z.object({ r: z.number().int().min(1), c: z.number().int().min(1) }).nullable(),
})

export const CollabAnchorSchema = z.discriminatedUnion('kind', [
  CollabSectionAnchorSchema,
  CollabCellsAnchorSchema,
])

export const CollabLocationSchema = z.object({
  surface: CollabSurfaceSchema,
  resourceId: z.string().uuid(),         // KnowledgePage.id for both v1 surfaces
  mode: CollabModeSchema,
  anchor: CollabAnchorSchema.nullable(), // null = the whole resource
})

/** Surface-specific extras. Validated by the surface's own validator at the door. */
export const CollabSpreadsheetDetailSchema = z.object({
  surface: z.literal('spreadsheet'),
  draft: z.object({
    r: z.number().int().min(1), c: z.number().int().min(1),
    text: z.string().max(COLLAB_PRESENCE_LIMITS.maxDraftChars),
  }).nullable(),
})
export const CollabDetailSchema = z.discriminatedUnion('surface', [CollabSpreadsheetDetailSchema])

/** Client → server. One schema for join, heartbeat and move: a frame is a whole statement. */
export const CollabPresenceFrameSchema = z.object({
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
  reason: z.enum(['join', 'heartbeat', 'move', 'reannounce']),
  location: CollabLocationSchema,
  detail: CollabDetailSchema.optional(),
  ts: z.string().datetime(),
})

/** Server → clients. The frame plus who sent it. */
export const CollabParticipantSchema = CollabParticipantRefSchema.extend({
  displayName: z.string().min(1).max(200).nullable(), // stamped; the admin prefers its directory
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),       // presenceColorFor(id) | agent avatar background
})
export const CollabPresenceEventSchema = CollabPresenceFrameSchema.extend({
  participant: CollabParticipantSchema,
})

export const CollabPresenceLeaveSchema = z.object({
  resourceId: z.string().uuid(),
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
  // Stamped by the server from the leaver; receivers drop only that
  // participant's client (collaboration-presence.md → Authorisation).
  participantKey: z.string().min(1).max(80),
})

export const CollabPresenceRequestSchema = z.object({
  resourceId: z.string().uuid(),
  /** Who asked; a sender may skip answering its own request. */
  fromClientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
})

/** The REST snapshot and the agent tool's answer. Never persisted. */
export const CollabPresenceSnapshotSchema = z.object({
  resourceId: z.string().uuid(),
  collectedAt: z.string().datetime(),
  windowMs: z.number().int().positive(),
  participants: z.array(CollabPresenceEventSchema).max(COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot),
})
```

Moved here from `spreadsheet.ts` *(exists)*: `PRESENCE_PALETTE`,
`presenceColorFor`. `spreadsheet.ts` re-exports them for one release.
`SpreadsheetActorSchema`, `SpreadsheetPresenceFrameSchema` and
`SpreadsheetPresenceEventSchema` are deleted once the migration lands; the
`viewer.actor` the bootstrap returns becomes a `CollabParticipant`.

Pure helpers in the same file, tested in `packages/schemas/src/__tests__/collaboration-presence.test.ts`:

- `participantKey(ref)` → `'user:<id>' | 'agent:<id>'` (tabs and runs collapse here).
- `isWriteMode(mode)`.
- `spreadsheetFrameToCollab(frame: SpreadsheetPresenceEvent)` — the one-release
  adapter the admin reader uses for an old replica's `sheet.presence`.

## 2. Lane events — `packages/schemas/src/realtime-document.ts` *(exists)*

`DOCUMENT_SSE_EVENTS` gains `collab.presence`, `collab.presence.leave`,
`collab.presence.request`; `DocumentSseEventSchema` gains the three arms with
the schemas above. The `sheet.presence*` arms stay in the **reader** union for
one release and are removed from `DOCUMENT_SSE_EVENTS` the release after
(horizontal-scaling: readers before writers). `publishDocumentEphemeral`
*(exists, `packages/runtime/src/realtime.ts`)* validates against the same
union and needs no change beyond the enum.

## 3. The lane — `api/src/routes/knowledge-live.ts` (renamed from `knowledge-spreadsheet-live.ts`)

`GET /api/knowledge-base/pages/:pageId/live?clientId=` — unchanged in shape.
Changes:

1. Drop `page.kind !== 'spreadsheet'` → 404. Any page kind but `file` opens a
   lane (a file node has no presence surface in v1; it 404s with the same
   `KNOWLEDGE_PAGE_NOT_FOUND`, never a kind-revealing message).
2. `publishLeaveOnClose` moves to `api/src/routes/knowledge-presence.ts` and
   publishes `collab.presence.leave`.
3. On connect it publishes `collab.presence.request { resourceId, fromClientId: clientId }`.
4. Still people only (`actorType === 'user'`); an agent has no socket.

`api/src/realtime/document-lane.ts` and `knowledge-page-entitlement.ts` are
unchanged: the gate already asks the right question for any page kind.

## 4. Ingress — `api/src/routes/knowledge-presence.ts` (new; the two routes move out of `knowledge-spreadsheets-filters.ts`)

| Route | Grant | Does |
|---|---|---|
| `POST /api/knowledge-base/pages/:pageId/presence` body `{ frame }` | read | `publishCollabPresence(door, …)`; answers `{ published }` |
| `DELETE …/presence?clientId=` | read | publishes `collab.presence.leave` |
| `GET …/presence` | read | the snapshot (§6); answers `CollabPresenceSnapshot` |

All three: `requireActorContext`, `requireKnowledgePolicy(… 'knowledge_page', 'read')`,
`openPage(actorContext, pageId, 'read')` *(exists in `knowledge-spreadsheets-context.ts`,
generalised to any page kind)*. `canWrite` is the page's real answer for this
viewer, passed to the door.

## 5. The door — `packages/knowledge/src/collaboration/presence.ts` (replaces `spreadsheet/presence.ts`)

```ts
publishCollabPresence(deps, {
  organizationId, resourceId, frame: unknown, participant: CollabParticipant, canWrite, budget?,
}): Promise<{ published: boolean; event: CollabPresenceEvent | null }>
```

In order:

1. `CollabPresenceFrameSchema.safeParse` → `invalidRequest` on failure.
2. `frame.location.resourceId === resourceId` or refuse (a frame cannot name
   another page than the route it came through).
3. Write gate: `isWriteMode(mode)` and `!canWrite` → refuse
   `'Only somebody who can edit this document may show it as being edited'`.
4. Surface detail validator, registered per surface in a frozen map:
   `spreadsheet` → refuse a non-null `draft` without `canWrite` (the existing
   rule); `document` → no detail allowed.
5. Budget: `createPresenceBudget` *(exists, moved here unchanged)* keyed
   `${participantKey}:${clientId}`; a refused frame is **dropped**
   (`published: false`), never a 429.
6. Surface stamp: `spreadsheet` → `anchor.sheetName = head.sheetNames[sheet]`
   (via `loadHead`); `document` → nothing.
7. `deps.publish('collab.presence', { pageId: resourceId, organizationId, data: event })`.

`publishCollabPresenceLeave`, `requestCollabPresence` — as today, renamed.
`createPresenceBudget` stays closure state built by `createSpreadsheetService`
→ now by `createKnowledgePresenceService(deps)`, which the API builds once per
process (per replica: a cache, not an authority) and the worker builds per
tool call.

## 6. Snapshot — `packages/knowledge/src/collaboration/presence-collector.ts`

The server stores nothing, so "who is here now" is a bounded listen:

```ts
collectCollabPresence({
  resourceId, requestFrom: clientId, windowMs = snapshotWindowMs,
  publishRequest: () => Promise<void>,
  subscribe: (onEvent: (event: CollabPresenceEvent) => void) => () => void,
  now,
}): Promise<CollabPresenceSnapshot>
```

Subscribe first, then publish the request, then wait `windowMs`, then
unsubscribe. Keep the latest frame per `clientId`; drop frames whose
`location.resourceId` differs; cap at `maxParticipantsInSnapshot`. Pure, with
its own unit test (ordering, dedupe, cap, a request that nobody answers).

Two adapters supply `subscribe`:

- **API** — `api/src/realtime/document-lane.ts` gains `collectors: Set<(doc) => void>`
  and `deliverDocumentNotification` calls each collector before the socket
  loop. Closure state of `createDocumentLane`, never module scope. The GET
  route subscribes a collector for `windowMs` and removes it in `finally`.
- **Worker** — `BuiltinToolRuntimeContext` gains `pgListener?: PgListener`
  (`createPgListener` *(exists, `packages/runtime/src/pg-listener.ts`)*; the
  worker already holds one for queue wake-ups, `worker/src/index.ts` line
  119). `subscribe(realtimeChannel, handler)` for the window, parse the
  envelope with `resolveRealtimeNotification`'s document arm, feed
  `collab.presence` events for the page, unsubscribe. The worker's own
  `realtimeTransport.publishDocumentEphemeral` publishes the request.

Every replica LISTENs on the one channel, so a collector on any process sees
every re-announce whichever replica the panes' sockets sit on. That is the
whole correctness argument, and the multi-instance test (§9) proves it.

## 7. Worker — `worker/src/run/pa-tools/collaboration-presence.ts` (replaces the publisher half of `spreadsheet-presence.ts`)

```ts
createAgentPresencePublisher(context, { resourceId, surface, canWrite }): {
  announce(location: Omit<CollabLocation,'resourceId'|'surface'>, detail?): Promise<void>
  heartbeatWhile<T>(work: () => Promise<T>): Promise<T>   // re-sends the last frame every heartbeatMs until work settles
  settle(location?): Promise<void>                           // keeps the anchor, clears the detail
  leave(): Promise<void>
}
```

- `clientId = agentPresenceClientId(run.id)` *(exists, `spreadsheet-tools.ts`)*:
  one client per run, under 64 chars.
- `participant` from `collabParticipantFor(context)` (generalised
  `spreadsheetActorFor` *(exists, `spreadsheet-access.ts`)*): `{ type:'agent',
  id: agentId, runId, actingForUserId: resolveEffectiveUserId(context) ?? undefined }`
  plus stamped `displayName` and `color`.
- Publishing is best-effort: every call swallows transport errors, as today.
- **Run-level registry.** `context.presence: AgentPresenceRegistry` (closure
  built per run execution, beside `documentStream`) remembers every
  `(resourceId, clientId)` announced; `leaveAll()` publishes one `leave`
  each. Called where `documentStream.close()` is called:
  `worker/src/run/execute/claimed-run-execution.ts`, `run-failure-path.ts`,
  `run-job-dispositions.ts`.

Who publishes what:

| Tool | Before the work | During | After |
|---|---|---|---|
| `kb_page_read` | `reading`, anchor null | — | nothing (expires in 30 s) |
| `kb_document_edit` | `writing`, `section` of the first edit (heading above the exact `find` position; null if none) | `heartbeatWhile(save)` | `settle` |
| `kb_draft_write` | `writing`, anchor null | `heartbeatWhile` | `settle` |
| `sheet_*` | `planAgentPresence` arrival + drafts (unchanged) | — | `settle` |
| `kb_comment_*`, `kb_note_add`, `kb_page_diff` | nothing in v1 | | |

`spreadsheet-presence.ts` keeps `planAgentPresence` and its test; its frames
become `{ location: { surface:'spreadsheet', mode, anchor:{kind:'cells',…} },
detail:{ surface:'spreadsheet', draft } }`.

## 8. The tool — `kb_page_presence`

Definition in `packages/runtime/src/builtin-kb-tools.ts` beside `kb_page_read`:

```ts
{
  id: 'kb_page_presence',
  label: 'Who is in a document',
  summary: 'Lists the people and agents currently in a document or spreadsheet, and where each one is.',
  description: 'Call before editing a page somebody may be working in. Returns one line per participant: name, person or agent, and their location (section, sheet and cells) as text. Nothing is stored; the answer is who announced themselves within the last moment.',
  category: 'knowledge',
  safe: true,
  parameters: { type:'object', properties: { pageId: { type:'string' } }, required: ['pageId'] },
}
```

Handler `worker/src/run/pa-tools/knowledge-presence.ts`, dispatched from
`kb-tool-dispatch.ts`:

1. Admission exactly as `kb_page_read`: `provider.getPage`, `getSpace`,
   `resolveKnowledgeAccessViewers`, `canReadSpace`, `canReadPageVersions`;
   the same `PAGE_UNREACHABLE`-style refusal.
2. `recordKnowledgeSpaceRead(context, [space])`, `recordPageVersionRead(context, page)`.
3. `collectCollabPresence` through the worker adapter (§6), excluding the
   run's own `clientId`.
4. Render with `collabLocationSentence(event)` — a server-side English
   renderer in `packages/schemas` (tool output is model-facing, not UI copy;
   the localization standard keeps provider-facing text untranslated).
   `outputPreview` is the lines joined, or `Nobody else is in this document.`

`tool-categories.ts` `knowledge.operatingGuide` gains: *"Before editing a
document, `kb_page_presence` says who is in it and where; mention it when you
write into a section somebody is editing."*

## 9. Multi-replica and lifecycle semantics

- **Join:** first frame, `reason:'join'`, sent immediately after the lane
  opens (`onOpen`), not throttled.
- **Heartbeat:** every `heartbeatMs` while `document.visibilityState === 'visible'`;
  `reason:'heartbeat'`, not throttled. Hidden tab: no heartbeat; peers expire
  it; on becoming visible again, one immediate frame.
- **Move:** on anchor or mode change, `reason:'move'`, through the 100 ms
  latest-wins throttle.
- **Leave:** `DELETE` with `keepalive` on `pagehide`; the server also
  publishes it on socket close. Receivers remove at once.
- **Request:** every joining lane and every collector publishes one; every
  sender answers within a random 0–`reannounceJitterMs`, `reason:'reannounce'`,
  skipping its own request.
- **Expiry:** receiver-side, `peerExpiryMs` on the local clock, checked every 5 s.
- **Reconnect:** the lane's retry ladder *(exists, `facades/threads/stream-retry`)*;
  on every `onOpen` the sender re-joins and the store is **cleared** (peers
  re-announce on the request the server sends, so a stale roster never
  survives a replica change).
- **Budget:** `maxFramesPerSecond` per `(participantKey, clientId)` per
  replica; dropped, never refused. Two replicas give a pane two buckets; the
  sender's throttle (10/s) already keeps it inside one.
- **N replicas:** nothing above depends on which replica saw what. Lane
  delivery is by LISTEN on every replica; the budget is a per-replica cache;
  the collector listens on the one channel.

**Test** — extend `api/test/spreadsheet-multi-instance.test.ts` (rename to
`knowledge-multi-instance.test.ts`): two real transports, two lanes; (a) a
`collab.presence` published on A reaches B's connection; (b) a request from B
is answered by A's pane and the collector on B returns it in the snapshot;
(c) a `leave` on A removes the client from a collector on B; (d) the document
kind (not only spreadsheet) crosses.

## 10. Compatibility during the swap

| Old replica receives | Effect |
|---|---|
| `collab.presence` envelope | `document-lane.ts documentOf` checks only `pageId`/`event` are strings → forwarded; old admin's reader drops the unknown event. Old pane misses new peers for the swap window. |
| `sheet.presence` from an old pane | New admin reader accepts it through `spreadsheetFrameToCollab` for one release. |
| New lane opened for a document page on an old replica | 404 (kind check) → the retry ladder lands it on a new replica. |

Nothing durable changes, so there is no migration and no rollback step.

## 11. As built — corrections to this contract

Where the build found a fact above wrong, the build follows the code and this
list records it. The standard is [collaboration presence](../../standards/collaboration-presence.md).

- **§1 SpreadsheetActorSchema stays.** It is also the writer of every
  journal batch (SpreadsheetAppliedBatchSchema.actor, sheet.ops), so only
  the presence schemas are retired, and those one release later (the
  spreadsheetFrameToCollab adapter needs SpreadsheetPresenceEvent). The
  bootstrap's iewer.actor is a CollabParticipant now.
- **§1 module layout.** collaboration-presence.ts imports the selection
  schema, and spreadsheet.ts imports CollabParticipantSchema for the
  bootstrap, so the A1 helpers moved to spreadsheet-address.ts (re-exported
  from spreadsheet.ts) to keep the two modules acyclic. spreadsheet.ts
  re-exports the palette.
- **§3, §4 surfaces include markdown file nodes.** kb_document_edit edits
  only .md file nodes (page.kind === 'file'), and the admin renders those
  as documents, so "any kind but ile" would have left the agent's edits with
  no surface. collabSurfaceForPage (@nessie/knowledge): spreadsheet →
  spreadsheet; a file node with a canonical markdown projection or a markdown
  filename, or any non-file page → document; any other file node → none
  (404). The UI must mount the strip on a markdown file node's viewer too.
- **§4 openPage lived in knowledge-spreadsheets.ts**, as a closure, not in
  the context module. It is now createPageOpener(access, { accepts,
  notFoundMessage }) in knowledge-spreadsheets-context.ts, used by both route
  families. collabParticipantFor(deps, actorContext) lives beside it.
- **§3 the lane refuses a clientId over 64 characters** (400
  CLIENT_ID_REQUIRED), so the request and the leave it publishes in the
  pane's name always parse.
- **§5 the door also takes surface** — the page's real surface — and refuses
  a frame whose location.surface differs, besides the esourceId check. The
  surface rule map also refuses a cells anchor on a document and a section
  anchor on a spreadsheet.
- **§5 the budget left the spreadsheet service.** `createSpreadsheetService`
  no longer carries a `presenceBudget`; `createKnowledgePresenceService` owns
  it, built once per registration (once per process) by
  `createKnowledgePresenceRouteContext` in the API and per publisher in the
  worker.
- **§6 worker adapter.** Document envelopes are always inline, so the worker
  parses the kind: 'document' envelope itself rather than through
  esolveRealtimeNotification; the channel is the transport's own,
  PgRealtimeTransport.notificationChannel (new getter).
- **§7 kb_draft_write announces only on an existing page**; a page it is
  creating has nobody in it. heartbeatWhile and settle wrap the save in a
  shared writingInPage(context, page, anchor, work).
- **§8 output quoting.** collabLocationSentence renders a section as
  diting “Pricing” (curly quotes, as the journey asserts), a repeated
  heading as … (occurrence 2), cells as eading Sheet1 B2:D40, the whole
  resource as the bare mode. Who an agent acts for is resolved by the tool
  through the run's person reader, not carried by the renderer.
