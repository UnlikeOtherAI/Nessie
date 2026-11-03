# Collaboration presence — who is in this document, and where

Status: design, 2026-11-03; the backend is built (as-built corrections are in
[contract.md §11](contract.md#11-as-built--corrections-to-this-contract), the
standard is [collaboration presence](../../standards/collaboration-presence.md)).
The contract is [contract.md](contract.md), the admin surface is [ui.md](ui.md),
the build order is [work-split.md](work-split.md).

## Table of Contents

- [Contract](contract.md) — schemas, routes, the publish door, timings, the worker side
- [UI](ui.md) — the admin surface
- [Work split](work-split.md) — who builds what, the gates and the journey

## The request

Like Google Docs: when several people are on the same document, each sees what
the others are doing. Agents take part on equal terms — an agent working on a
document is visible to people, and an agent can see who else is there. A list
of the participants sits at the top of the surface, and each participant's
location is shown as text: "editing 'Pricing'", "reading Q3 budget, B12".

## What exists, and the rule for building on it

Spreadsheets already have exactly this, stateless and multi-replica correct:

| Layer | Today | File |
|---|---|---|
| Wire | `sheet.presence`, `.leave`, `.request` on the per-page lane | `packages/schemas/src/realtime-document.ts`, `spreadsheet.ts` §presence |
| Publish door | validate, budget, stamp identity, refuse a reader's draft | `packages/knowledge/src/spreadsheet/presence.ts` |
| Lane | hijacked SSE, delivery re-gated every 5 s, `leave` on socket close | `api/src/routes/knowledge-spreadsheet-live.ts`, `api/src/realtime/document-lane.ts`, `knowledge-page-entitlement.ts` |
| Ingress | `POST`/`DELETE …/pages/:pageId/presence` | `api/src/routes/knowledge-spreadsheets-filters.ts` lines 173–214 |
| Agent | announce → cell-by-cell draft → settle, bounded and honest | `worker/src/run/pa-tools/spreadsheet-presence.ts`, wired in `spreadsheet-tools.ts` |
| Admin | store with expiry, throttle, re-announce, strip, grid overlay | `admin/src/components/features/knowledge/spreadsheet/live/presence-store.ts`, `useSpreadsheetLive.ts`, `PresenceStrip.tsx`, `live/PresenceOverlay.tsx`, `admin/src/facades/knowledge/spreadsheet-live.ts` |

Everything in that table that is not about cells becomes the shared layer.
Rule zero #4: one presence layer that documents, spreadsheets and later
surfaces plug into, not a second one beside the first.

**Moves into the shared layer** (renamed, generalised, one home each):

- The wire vocabulary: participant, location, mode, the three events, limits,
  `presenceColorFor`, the palette. → `@nessie/schemas` `collaboration-presence.ts`.
- The publish door: budget, validation, identity stamp, the write-gate
  ("a reader may not say *editing*", "a reader may not show a draft").
  → `@nessie/knowledge` `collaboration/presence.ts`.
- The lane: any page kind, not only spreadsheets. Same route, same hub
  connection kind, same entitlement gate. Spreadsheet ops keep riding it.
- Ingress routes, `publishLeaveOnClose`, the re-announce on connect.
- The worker publisher (announce / settle / heartbeat / leave at run end) and
  the agent's own view of the room (`kb_page_presence`).
- The admin store, throttle, heartbeat, re-announce, the sender, the lane hook,
  the strip, the location-text renderer, the `presence` catalog.

**Stays spreadsheet-specific** (it is about cells, not about being here):

- The anchor payload `{sheet, selection, cursor}` and the `draft` detail; the
  server-stamped `sheetName`.
- `planAgentPresence` — the cell-by-cell draft choreography, its 20-cell and
  2.5 s caps. It produces frames for the shared publisher.
- `PresenceOverlay` — rectangles, name tags and ghosted drafts on the grid,
  placed by `cellRect`. Documents get their own in-context mark (ui.md).
- The reader-draft refusal stays as the spreadsheet detail's own rule, run by
  the shared door through the surface's detail validator.

## Naming

`/api/presence` already exists and means something else: a person's online /
away / offline state (`api/src/services/presence.ts`). This layer is
**collaboration presence** everywhere — `collab.*` events,
`CollabPresence*` schemas, `collaboration-presence.ts` files, the `presence`
admin catalog — so the two never share a symbol.

## Surfaces in scope, in order

1. **Document pages** — `KnowledgePageRecord.kind !== 'spreadsheet' && !== 'file'`,
   in the reader (`PagePreview` → `DocumentBody`) and the autosave editor
   (`PageAutosaveEditor`). This covers the Documents workspace, a project's
   Docs tab (it reuses the knowledge components, Rule zero #4) and the
   standalone document window, because all three render `KnowledgePane`.
2. **Spreadsheets migrated** onto the shared layer: the strip, store, lane
   hook, events and door are the shared ones; the overlay and draft
   choreography plug in as the `spreadsheet` surface's detail. The existing
   `admin/e2e/spreadsheets` `agent-presence` and `two-browsers` cases must
   stay green through the migration.
3. **Could follow, not in v1** — each is one more `surface` value and one
   anchor kind: file nodes (`{kind:'page', page}` for the PDF reader), boards
   (a ticket card as anchor), dashboards, the workflow designer. Chat rooms
   are deliberately out: "typing" there is a different question with a
   different answer (reply-threads.md).

## Home and doorways (Rule zero #1)

- **Home:** the participant strip in the document's own header
  (`KnowledgePane` `titleAside`), on every document and spreadsheet page, in
  every layout. It is the one place that lists who is here.
- **In-context doorways:** a coloured section bar in the document's left
  gutter with the participant's name on hover (documents); the existing grid
  overlay (spreadsheets). Pressing a tile in the strip scrolls to that
  participant's location. For an agent, the doorway is the `kb_page_presence`
  tool, named in the `knowledge` category's operating guide, so an agent about
  to edit knows to look.
- **Nothing is shown when you are alone.** A strip of one avatar that is you
  answers no question (ui-design skill §2).

## Data model, in one paragraph

Presence is a broadcast of ephemeral facts, never a roster. A frame says
"client X of participant P is at location L, mode M, as of now". The server
validates it, stamps who P is, and forwards it to every open lane on that page
whose holder may still read the page. Nothing is written. A replica that never
saw a frame is not missing state: the next heartbeat (10 s) or a
`collab.presence.request` (sent by every joining pane and by the snapshot
collector) re-announces it. Peers expire after 30 s of silence; `leave` removes
them at once. Full timings, budgets and schemas: [contract.md](contract.md).

## Participants

Humans and agents are one list, one type:
`{ type: 'user' | 'agent', id, runId?, actingForUserId? }`.

- **Identity is a reference.** A frame carries the stable subject id. The
  server stamps `displayName` and `color` onto the *event* (as the spreadsheet
  door does through `toSpreadsheetActor` and the live person-display
  resolver), so a client that cannot resolve the id still draws a tile. The
  admin re-resolves the name through `useActorNames` (identity readers) and
  prefers that answer. No row is written anywhere.
- **Agents** show as themselves — `IdentityTile` with the agent's own picture
  and `avatarBackgroundColor` — with the agent glyph. The event carries
  `actingForUserId` when the run has an effective person (the PA's owner, a
  delegated run's requester: `resolveEffectiveUserId`), and the detail popover
  says "for Dana Rivera". A run with nobody behind it (a schedule, a trigger)
  carries none and the popover says so by omission.
- **Colour** is `presenceColorFor(participantId)` for a person and the agent's
  avatar background for an agent: stable per participant across every
  document and replica, which is what the brief asks for and what already
  exists. No per-document assignment table.
- **One participant, several clients.** Two tabs of the same person are two
  `clientId`s and one tile; the tile shows the most recent frame's location
  and the popover lists both. Two runs of one agent likewise collapse to one
  tile keyed `agent:<agentId>`, the popover listing each run's location.
- **You.** Own frames are dropped by `clientId`; a participant whose id is the
  viewer's own is not listed at all. Solo means an empty strip, rendered as
  nothing.

## Location as text

A location is structured on the wire and rendered to words by the client, so
the server never composes a sentence and every language gets its own:

```
{ surface, resourceId, mode, anchor }
mode   = 'viewing' | 'editing' | 'reading' | 'writing' | 'idle'
anchor = null                                           → whole resource
       | { kind: 'section', headingText, ordinal }      → document section
       | { kind: 'cells',   sheet, sheetName, selection, cursor } → spreadsheet
```

The renderer is one pure function, `locationText(location, t)`, with one
catalog key per `(mode, anchor kind)` cell — twelve keys plus the two
spreadsheet forms the strip already has (`presence` namespace; the exact key
table is in [ui.md](ui.md)). A person is *viewing* or *editing*; an agent is
*reading* or *writing*; either may be *idle*. The words are chosen by the
sender from what it is structurally doing (the editor is open; the tool is
`kb_document_edit`), never from the content of anything.

Nothing anywhere string-matches content to decide a mode or an anchor. A
document anchor is the nearest heading above the viewport (reader) or the
caret's block (editor), found by walking the DOM or the ProseMirror document
— structure, not meaning. The worker finds the section of an edit by the
position of its exact `find` match in the markdown — a position, not a
judgement.

## Authorisation

- **Receiving.** Only a lane holder who may read the page receives its frames.
  The lane opens through `accessPageSpace(read)` and is re-gated at delivery
  every 5 s by `canReadSpaceForDocumentLane`: the selected team must own the
  page's space, the space grant or a page share must hold, and every retained
  version's disclosure basis must be readable. That function is unchanged;
  the lane route merely stops refusing non-spreadsheet pages.
- **The selected team is the boundary.** A lane is bound to the session's
  team at open; the gate refuses a page whose space resolves to any other
  team. A person in two teams holds presence for the team they have selected.
- **No leak through metadata.** A frame carries the `resourceId` and an
  anchor; it never carries a title. A section anchor carries up to 120
  characters of heading text — document content, which the receiver may read
  by construction, because the gate above is the same gate that shows them the
  body. Anyone refused the body is refused the frame.
- **View vs edit.** A read grant may publish `viewing`, `reading` and `idle`
  with any anchor. `editing`, `writing` and a spreadsheet `draft` need a write
  grant; the door refuses them (400, as today). A view-only share sees the
  same strip a member sees: they may read the document, so they may know who
  else does.
- **Agents.** The worker publishes only after the tool's own `openPage` /
  `openSpreadsheetPage` admitted the read or write, so an agent never
  announces itself on a page it could not open. `kb_page_presence` runs the
  same `resolveKnowledgeAccessViewers` + `canReadSpace` +
  `canReadPageVersions` admission as `kb_page_read`.
- **Disclosure sink.** `kb_page_presence` records exactly what `kb_page_read`
  records — `recordKnowledgeSpaceRead(space)` and `recordPageVersionRead(page)`
  — and nothing more: the participants' names are directory data the run's
  room already holds, and the anchors are the page's own content. Publishing
  presence records nothing; it is an output, not a read.

## The agent's view: a tool, not injected context

`kb_page_presence({ pageId })` → one line per participant:

```
Dana Rivera (person) — editing "Pricing"
Forecast Assistant (agent, for Dana Rivera) — reading Sheet1 B2:D40
```

Why a tool: injected context would be paid on every turn of every run that
touched a document, and would be stale by the time the model read it;
presence matters at one moment — before writing into a page somebody is in —
and a tool is pulled exactly then. It costs one short line per participant and
nothing when nobody is there ("Nobody else is in this document.").

Category `knowledge` (`TOOL_CATEGORIES`; "where would a person look?" — beside
`kb_page_read`), `safe: true`, not effectful, eligible wherever `kb_page_read`
is. The `knowledge` category's `operatingGuide` gains one sentence naming it
before an edit. Spreadsheets reuse the same tool by `pageId`; no `sheet_*`
twin.

Publishing is automatic and bounded (contract.md §Worker): `kb_page_read` →
reading, whole page; `kb_document_edit` → writing, the first edit's section,
heartbeat every 10 s while the call runs; `kb_draft_write` → writing, whole
page; `sheet_*` → the existing choreography. A run's presence ends where its
document stream closes (`claimed-run-execution.ts`, `run-failure-path.ts`,
`run-job-dispositions.ts` all call `documentStream.close()`); the same seam
calls `presence.leaveAll()`.

## Decisions taken here, so nobody re-opens them

- Stateless stays stateless. No table, unlogged or otherwise. A "snapshot" is
  a bounded collection of re-announces (contract.md §Snapshot).
- Event names change (`sheet.presence` → `collab.presence`). The new reader
  accepts both for one release; the writer emits only the new. During a
  blue-green swap an old pane misses new peers for the swap window — an
  ephemeral loss, documented, acceptable.
- Heading anchors are `{headingText, ordinal}`, not generated ids. Both the
  browser and the worker have the heading sequence; neither needs a shared
  slug function, and an inserted heading above costs one frame of mislabel.
- No remote carets in documents. The editor is autosave over a revision, not a
  CRDT: a character position in my unsaved state means nothing in yours. A
  section bar is honest; a caret would be a guess.
- No follow mode. Pressing a tile scrolls to that participant once — one
  mechanism, no state to leave on.
- Idle is a client decision: 60 s without input in a visible tab sends
  `mode: 'idle'`; a hidden tab stops heartbeating and expires, as today.
- Agents heartbeat only inside a running tool call. Between calls the 30 s
  expiry removes them, which is the existing spreadsheet decision and the
  right one — a run that is thinking is not in the document.

## Documentation this build updates

- `docs/standards/spreadsheets.md` §"Presence is stateless" → points to the
  new standard, keeps the cell-specific sentences.
- New `docs/standards/collaboration-presence.md` (the standard; this plan is
  the design). `AGENTS.md` Architecture list gains a one-line signpost to it.
- `docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md` and
  `agent-tools.md` §"Agent presence" → historical note + link.
- `docs/standards/tool-categories.md` → `kb_page_presence` in `knowledge`.
- `docs/testing/focused-gates.md` → the `test:collab-presence` gate and the
  `test:e2e:collab-presence` journey (work-split.md §Gates).
- `docs/standards/personal-assistant-tools.md` → one line under the
  knowledge tools naming the tool and that it mirrors the strip.

## Open questions for Ondrej (policy only)

1. **Should a view-only share see the editors' names?** Designed: yes — they
   can read the document, so they may know who is in it. Say if a share
   should see only "2 people are here" without names.
2. **Should an agent's tile say whom it acts for?** Designed: yes, in the
   popover ("for Dana Rivera"), never on the tile. Say if the acting person
   should stay private in shared rooms.
3. **Should a person be able to hide themselves?** Not designed. Presence is
   on for everyone who can open the page, the way it is in Docs. Say if you
   want a per-person "invisible" switch; it would be a `ScopedSetting`.

Everything else is decided in these four files.
