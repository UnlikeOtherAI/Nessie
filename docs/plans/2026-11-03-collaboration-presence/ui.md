# Collaboration presence — the admin surface

What a person sees, where, in which state, and the exact component tree. The
wire it consumes is [contract.md](contract.md). Design rules applied:
`skills/ui-design/SKILL.md`, `docs/standards/design-system.md` (tokens only,
one identity tile, no new tab bar or dialog), Ondrej's test for design
questions — super useful, efficient, close to invisible, one mechanism per
concept.

## 1. What is on screen, and why

| Element | A person needs this here because… |
|---|---|
| Avatar stack in the header | they are about to edit and want to know if somebody else is in the document, without leaving it |
| Location text on hover / press | "in the document" is not enough to avoid a collision; "editing 'Pricing'" is |
| Section bar in the gutter | while scrolling they see *which* part somebody is in before they get there |
| Agent glyph | an agent writing into a page is different news from a colleague reading it |
| Idle dimming | a tile that has been still for a minute should not be read as a live collision |
| "Live updates paused" line | when the lane is down, an empty strip would be a lie |

Not on screen: a count badge (the stack is the count), a "follow" control, a
roster panel, a typing indicator for documents, anything when you are alone.

## 2. Location text — the one renderer and its keys

`admin/src/lib/collaboration-presence/location-text.ts`:

```ts
locationText(location: CollabLocation, t: TFunction<'presence'>): string
```

Namespace `presence`, new catalog `admin/src/i18n/locales/<lang>/presence.json`
for all seven locales (`en-GB` source, `en-US`, `cs`, `de`, `fr`, `it`, `es`),
registered in `namespaces.ts` and each locale's `catalog.ts`. Keys:

| Key | en-GB | Used when |
|---|---|---|
| `location.viewing.whole` | `viewing` | person, anchor null |
| `location.viewing.section` | `viewing “{{heading}}”` | person, section |
| `location.viewing.cells` | `viewing {{sheet}}, {{cell}}` | person, cells |
| `location.editing.whole` | `editing` | |
| `location.editing.section` | `editing “{{heading}}”` | |
| `location.editing.cells` | `editing {{sheet}}, {{cell}}` | |
| `location.reading.whole` | `reading` | agent |
| `location.reading.section` | `reading “{{heading}}”` | |
| `location.reading.cells` | `reading {{sheet}}, {{range}}` | agent reads a range |
| `location.writing.whole` | `writing` | |
| `location.writing.section` | `writing in “{{heading}}”` | |
| `location.writing.cells` | `writing {{sheet}}, {{range}}` | |
| `location.idle` | `idle` | any participant, any anchor |
| `participant.you` | `you` | own tile is never drawn; used only in the popover's "also here" line for your other tab |
| `participant.agent` | `agent` | kind word in the popover |
| `participant.person` | `person` | |
| `participant.actingFor` | `for {{name}}` | agent with `actingForUserId` |
| `participant.tabs_one` / `_other` (+ `_few` cs) | `{{count}} tab` / `{{count}} tabs` | same person twice |
| `participant.runs_one` / `_other` | `{{count}} task` / `{{count}} tasks` | same agent twice |
| `strip.label` | `People and agents in this document` | `aria-label` |
| `strip.more` | `+{{count}}` | overflow chip |
| `strip.moreLabel` | `{{count}} more` | overflow `aria-label` |
| `strip.paused` | `Live updates paused` | lane down |
| `strip.goTo` | `Go to {{name}}` | tile `title` / press action |
| `mark.label` | `{{name}} — {{location}}` | gutter bar tooltip |

`{{cell}}` and `{{range}}` are A1 strings built by `columnIndexToLabel`
*(exists)*; `{{sheet}}` is the stamped `sheetName`. A cursor renders `{{cell}}`;
a selection wider than one cell renders `{{range}}`. The existing
`spreadsheet.json` keys `onSheet`, `inSpreadsheet`, `onSheetCell`, `atCell`,
`peerLocation`, `peopleInSpreadsheet` are deleted with the old strip.

Names come from the identity readers (`useActorNames`), falling back to the
event's stamped `displayName`, then `userDisplayLabel(null)`'s placeholder
*(exists, `admin/src/lib/user-display-label`)*. Nothing here reads a name
from a second store.

## 3. The strip (home)

Lives in `KnowledgePane`'s `titleAside` slot, right-aligned after whatever
the pane already puts there (`PageAutosaveEditor` puts its location nav and
`SaveStatus` there; the reader puts nothing). `titleAside` is the slot the
screen header already provides for "beside the title" content, so no new
header geometry.

```
Desktop (1280), reader, three others, one an agent, one idle
┌──────────────────────────────────────────────────────────────────────────┐
│ ‹ Back  📄 Q3 budget                      (DR)(FA)(·ML)   [Edit] [⋯]      │
│──────────────────────────────────────────────────────────────────────────│
│                                                                          │
│ ▌ ## Pricing                     ← bar in DR's colour, full section      │
│ ▌ Our pricing is…                                                        │
│                                                                          │
│   ## Forecast                                                            │
│ ▌ …                               ← FA's bar, agent glyph on the flag    │
└──────────────────────────────────────────────────────────────────────────┘

Hover / press on (DR):
┌──────────────────────────────┐
│ (DR) Dana Rivera · person     │
│      editing “Pricing”        │
│      2 tabs                   │
│ ─────────────────────────────│
│ Go to Dana                    │
└──────────────────────────────┘
```

- **Tiles:** `IdentityTile` *(exists, `components/primitives/IdentityTile.tsx`)*,
  `size={22}` desktop, overlapping by 6 px (`-ml-1.5` from the second), each
  with a 2 px ring in the participant colour (`style.boxShadow`, as the
  spreadsheet strip does today) and a 1 px `--main` gap so rings never touch.
  Picture resolved by the hooks that already decide it — `useResolvedAvatarUrl`
  *(exists, `components/shared/UserAvatar.tsx`)* for a person,
  `useAgentIdentity` for an agent, the way `AgentAvatar` does — initials
  fallback. The tile itself is `IdentityTile`; the strip never composes a
  fifth avatar variant. Agents get the glyph badge `AgentAvatar` already
  draws, not a second badge.
- **Order:** most recent frame first; agents are not sorted apart.
- **Overflow:** five tiles, then one chip `+N` (`strip.more`) in `--tx3`;
  pressing it opens the same popover listing everyone.
- **Idle:** `muted` on the tile (`IdentityTile` already has it: opacity 0.6)
  and `location.idle` text. Nothing else changes.
- **Hover (pointer) / press (touch):** one `Popover` *(exists,
  `components/overlays/Popover.tsx`, `role="dialog"`)* anchored to the tile:
  name, kind word, location text, the tabs/runs line when > 1, the acting-for
  line for an agent, and one action, `Go to <name>`.
- **Press on a tile (pointer):** the same as `Go to` — scroll the
  participant's section into view, flash its bar once (300 ms, `--accent` at
  40 %); on a spreadsheet, select that sheet and scroll its cursor into view
  through the existing `WorkbookSession`. One mechanism; no follow state.
- **You:** never drawn. Your second tab appears only as `2 tabs` on nobody —
  it is dropped by participant key. Solo: the strip renders `null`.
- **Lane down:** the tiles stay as last seen for `peerExpiryMs`, then the
  strip shows only the `strip.paused` line in `--tx3` text-xs, until
  `onOpen` clears it. No spinner, no toast.

Phone (390 px): the screen header is the shared `ScreenHeader`; `titleAside`
collapses to the stack alone (max three tiles then `+N`), 20 px, no hover —
press opens the popover as the same `Popover`, which on the single-column
layout already renders as a sheet. The gutter bar stays (it is 3 px). The
`SaveStatus` the editor puts in the same slot keeps precedence; the stack
goes after it and truncates first.

```
Phone, editor, one other
┌────────────────────────────┐
│ ‹  Edit document  ●Saved (DR)│
│────────────────────────────│
│ ▌ ## Pricing               │
│ ▌ Our pricing is…          │
│   ## Forecast              │
│   …                        │
│         [ Done ] [ ⋯ ]     │
└────────────────────────────┘
```

Dark mode: nothing hard-coded. Rings use the participant colour (the
palette is already chosen to read on both surfaces); bars use the colour at
100 % for 3 px and the flag text is `--on-accent` on the colour.

## 4. In-document marks

**Documents — `DocumentPresenceMarks`.** A positioned layer over the body
(reader and editor), like `PresenceOverlay` is over the grid and
`PageNotesLayer` is over the reader. For each remote participant with a
`section` anchor it finds the heading element — the `ordinal`-th heading
whose text equals `headingText`, walking `h1–h6` in the body's DOM (reader:
`RichTextContent` / `MessageMarkdown` output; editor: the ProseMirror view's
DOM) — and draws a 3 px bar in the left gutter from that heading's top to the
next heading of the same or higher level (or the body end), in the
participant's colour. A flag with the name appears on hover of the bar
(desktop) and is absent on touch (the popover already says it). A participant
whose anchor is null draws no bar; a participant whose heading is not found
(they are on a newer save than you) draws no bar and keeps their tile.
Re-measured on scroll, resize, body change (the reader's `page.latestVersion.id`,
the editor's `transaction` count) with the same `ResizeObserver` pattern the
overlay uses. Pointer-events none. Spreadsheets keep `PresenceOverlay`.

**Own anchor — `useDocumentAnchor`.** The sender's side of the same thing.
Reader: the last heading whose top is above `scrollTop + viewportHeight / 3`,
re-evaluated on scroll through a 100 ms throttle. Editor: the heading
preceding the selection's `$from` block in the ProseMirror doc; mode
`editing`. Reader mode `viewing`. 60 s without `keydown`/`pointerdown`/
`scroll` in a visible tab → `idle`; any input → back. Returns
`{ location, detail }` for the hook.

## 5. Hook contract — `useCollaborationPresence`

`admin/src/components/shared/presence/useCollaborationPresence.ts`

```ts
type Participant = {
  key: string                      // participantKey
  ref: CollabParticipantRef
  name: string                     // directory-resolved
  color: string
  avatarUrl: string | null
  isAgent: boolean
  actingForName: string | null
  idle: boolean
  location: CollabLocation         // most recent frame
  detail?: CollabDetail
  clients: { clientId: string; location: CollabLocation; seenAt: number }[]
}

useCollaborationPresence(input: {
  resourceId: string | undefined
  surface: CollabSurface
  canWrite: boolean
  /** The pane's current place; the hook sends it when it changes and as the heartbeat. */
  location: Pick<CollabLocation, 'mode' | 'anchor'> | null
  detail?: CollabDetail
  /** 'own': the hook holds the lane. 'external': the caller feeds events (spreadsheets). */
  lane: 'own' | 'external'
}): {
  participants: Participant[]      // others only, newest first, collapsed by key
  /** Raw latest event per remote client, for a surface's own overlay. */
  frames: CollabPresenceEvent[]
  status: 'connecting' | 'live' | 'paused'
  clientId: string
  /** lane: 'external' — the spreadsheet lane hands its collab.* events here. */
  feed: (event: DocumentSseEvent) => void
  /** Re-join after the caller's lane reopened (external only). */
  rejoin: () => void
  goTo: (participant: Participant) => void   // calls the registered scroll handler
  registerScrollTo: (fn: (location: CollabLocation) => void) => () => void
}
```

Behind it, pure and tested without React:

- `admin/src/lib/collaboration-presence/store.ts` — moved from
  `spreadsheet/live/presence-store.ts`, generic over `CollabPresenceEvent`,
  plus `collapse(peers, selfKey)` → `Participant[]` grouping by key, and the
  one-release `sheet.presence` adapter. `createFrameThrottle` unchanged.
- `admin/src/facades/knowledge/presence-lane.ts` — moved from
  `spreadsheet-live.ts`: `createPresenceSender` (POST/DELETE, `keepalive`
  leave) and `useDocumentLiveLane` (renamed `useSpreadsheetLiveLane`, same
  body). `spreadsheet-live.ts` keeps the ops fetcher and the write door.

`useSpreadsheetLive` *(exists)* becomes a consumer: it opens the lane as
today, forwards `collab.*` events to `feed`, calls `rejoin` in `onOpen`, and
builds its `location` from `getSelectedView()` and `detail` from the draft
observer. Its `peers`/`peerFrames` outputs come from the hook. The overlay
keeps reading `frames`.

## 6. Component tree and files

```
KnowledgePane (exists)                                 titleAside ← <PresenceStrip/>
├─ PagePreview (exists)        ─┐
│   └─ DocumentBody (exists)    ├─ useCollaborationPresence({ lane:'own', surface:'document', location: useDocumentAnchor() })
│       └─ DocumentPresenceMarks│
├─ PageAutosaveEditor (exists) ─┘ (same hook, mode 'editing'; marks over the editor's DOM)
└─ SpreadsheetPane (exists)
    └─ useSpreadsheetLive → useCollaborationPresence({ lane:'external', surface:'spreadsheet' })
        ├─ PresenceStrip (shared)
        └─ PresenceOverlay (exists, spreadsheet-only, reads frames)
```

New and moved files, each under the 500-line cap:

| File | Role | Lines (est.) |
|---|---|---|
| `admin/src/components/shared/presence/PresenceStrip.tsx` | moved from `spreadsheet/PresenceStrip.tsx`; tiles, overflow, paused line | 120 |
| `admin/src/components/shared/presence/PresenceParticipantPopover.tsx` | the hover/press card and `Go to` | 90 |
| `admin/src/components/features/knowledge/presence/DocumentPresenceMarks.tsx` | gutter bars + flags | 160 |
| `admin/src/components/features/knowledge/presence/useDocumentAnchor.ts` | own location from DOM / ProseMirror; idle | 140 |
| `admin/src/components/shared/presence/useCollaborationPresence.ts` | the contract above | 200 |
| `admin/src/lib/collaboration-presence/store.ts` | moved + `collapse` + adapter | 180 |
| `admin/src/lib/collaboration-presence/location-text.ts` | renderer | 60 |
| `admin/src/facades/knowledge/presence-lane.ts` | sender + lane hook, moved | 150 |
| `admin/src/i18n/locales/*/presence.json` ×7 | catalog | — |

Touched: `KnowledgePane.tsx` (no change — the slot exists), `PagePreview.tsx`
and `PageAutosaveEditor.tsx` (mount the hook, pass the strip into
`titleAside`, mount the marks), `SpreadsheetPane.tsx` (strip import path),
`useSpreadsheetLive.ts` (consumer), `spreadsheet-live.ts` (presence half
moves out), `namespaces.ts`, seven `catalog.ts`. Deleted:
`spreadsheet/PresenceStrip.tsx`, `spreadsheet/live/presence-store.ts`.

## 7. States, each proven in the fixture

| State | Strip | Marks |
|---|---|---|
| Solo | nothing | nothing |
| One other, viewing whole | one tile | none |
| Three others incl. agent, one idle | three tiles, one muted | two bars |
| Seven others | five tiles + `+2` | up to seven bars |
| Same person in two tabs | one tile, popover says `2 tabs` | one bar (latest) |
| Agent for a person | tile with glyph; popover `for Dana Rivera` | bar with glyph on flag |
| Lane down > 30 s | `Live updates paused` | none |
| Participant on a heading you do not have | tile only | none |
| Phone, two others | two 20 px tiles after `SaveStatus` | bars |

## 8. UI verification

- **Unit (`@nessie/admin test`, runs in CI):** `test/collab-presence-store.test.ts`
  (expiry, throttle, collapse by key, self-drop, old-event adapter),
  `test/collab-location-text.test.ts` (every `(mode, anchor)` cell renders
  with every locale's catalog, no missing interpolation),
  `test/document-anchor.test.ts` (heading walk over a fixture DOM; ordinal
  for duplicate headings; the idle timer with a fake clock).
- **Component (`test:ui`, local only):** `test/presence-strip.test.tsx` —
  the states table above, through `node scripts/run-tests.mjs ui`.
- **Fixture + headless journey (`test:e2e:collab-presence`, local only):**
  `admin/e2e/collab-presence/run.mjs`, `NESSIE_COLLAB_PRESENCE_E2E_FIXTURE`,
  query switches per state, screenshots at 1280 and 390 in light and dark;
  then the real two-context journey in [work-split.md](work-split.md) §Journey.
- Every screenshot goes through the ui-design skill's naive-reader review
  before the UI PR opens.
