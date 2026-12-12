# Collaboration presence

Who is in a document or spreadsheet right now, and where — people and agents
on equal terms. One layer that every surface plugs into; the design and its
decisions are in
[the plan](../plans/2026-11-03-collaboration-presence/overview.md), the wire in
[its contract](../plans/2026-11-03-collaboration-presence/contract.md).

Not `/api/v1/identity/presence`: that is a person's online / away state
(`api/src/services/presence.ts`). This layer is *collaboration* presence
everywhere — `collab.*` events, `CollabPresence*` schemas,
`collaboration-presence.ts` files — so the two never share a symbol.

## Presence is a broadcast, never a roster

- **Nothing is stored.** A frame says "client X of participant P is at
  location L, mode M, as of now". The server validates it, stamps who P is,
  and forwards it on the page's live lane. No table, unlogged or otherwise.
- **A replica that never saw a frame is not missing state.** Senders heartbeat
  every 10 s; every joining lane and every snapshot collector publishes
  `collab.presence.request`, and every sender re-announces within a random
  0–500 ms (`reason: 'reannounce'`), skipping its own request. Receivers expire
  a peer after 30 s of silence; `collab.presence.leave` removes it at once.
- **"Who is here now" is a bounded listen.** `collectCollabPresence`
  (`@nessie/knowledge`) subscribes, publishes one request, waits 2 s, keeps
  the latest frame per client and drops a client that leaves inside the
  window. Every replica LISTENs on the one notification channel, so a
  collector on any process hears every pane whichever replica its socket is
  on. `GET …/pages/:pageId/presence` and `kb_page_presence` are its two
  callers; the API listens through the document lane's collectors
  (`subscribeDocumentEvents`), the worker through its shared `PgListener`.
- **The frame budget is a per-replica cache, never an authority.** Ten frames
  a second per `(participantKey, clientId)`, closure state of
  `createKnowledgePresenceService`; an over-budget frame is dropped, never
  refused.

## Where things live

| Layer | Home |
|---|---|
| Wire | `packages/schemas/src/collaboration-presence.ts`; the three `collab.*` arms in `realtime-document.ts` |
| Publish door, collector | `packages/knowledge/src/collaboration/` |
| Lane | `api/src/routes/knowledge-live.ts`, `api/src/realtime/document-lane.ts` |
| Ingress | `api/src/routes/knowledge-presence.ts` (POST frame, DELETE leave, GET snapshot) |
| Agent | `worker/src/run/pa-tools/collaboration-presence.ts` (publisher), `…-registry.ts` (run end), `knowledge-presence.ts` (`kb_page_presence`) |

A new surface (a board, a dashboard) is one more `surface` value, one anchor
kind and one entry in the door's frozen surface-rule map — never a second
presence layer beside this one.

## Surfaces

`collabSurfaceForPage` decides, from structure alone: a spreadsheet page is
`spreadsheet`; a wireframe package is `wireframe`, with a safe package-relative
`file` anchor and no draft-text detail; a markdown file node (a canonical markdown projection or a
markdown filename), an HTML file node and every other non-file page is
`document`; any other file node has no presence surface, and its lane and
ingress answer the same 404 as a missing page. A markdown file node counts
because it is a document stored as a file — streamed and agent-composed
documents save that way, and `kb_document_edit` edits only those. An HTML file
counts because people and the designer edit it together: its pane uses the
whole-file anchor, says `editing` while the person types in the code or on
the page and `viewing` otherwise, and the workbench names every writer in its
bar (`HtmlWorkbench.tsx`).

## Authorisation

- **Receiving is reading.** The lane opens through `accessPageSpace(read)` and
  is re-gated at delivery every 5 s by `canReadSpaceForDocumentLane`: the
  selected team must own the page's space, the space grant or a page share
  must hold, and every retained version's disclosure basis must be readable.
  Anyone refused the body is refused the frames.
- **Saying is reading too, except the write modes.** A read grant may publish
  `viewing`, `reading` and `idle` with any anchor. `editing`, `writing` and a
  spreadsheet `draft` need the page's real write answer; the door refuses them
  with a 400.
- **The server stamps the participant.** `displayName` and `color` come from
  the authenticated actor (the person-display resolver; `presenceColorFor` for
  a person, the avatar background for an agent), never from the frame. A frame
  may only describe the page and surface its route opened.
- **A client is its participant's.** Every reader sees every client id on
  the lane, so receivers and the collector key a client by participant *and*
  id, and a `collab.presence.leave` carries the leaver's `participantKey`,
  stamped from the session (the `DELETE`, the socket close, the run's
  registry). A leave or a frame under somebody else's id never removes or
  replaces them; only the one-release `sheet.presence.leave` names nobody.
- **Only the pane on top is somewhere.** A navigation stage can keep a
  retained copy of a page rendering into a detached container
  (`navigation/NestedStage.tsx`), and a phone keeps the reader mounted,
  covered, under an editor stage. `usePanePresent`
  (`admin/src/components/shared/presence/`) is true only for an element that is
  connected and on an uncovered layer (`useOverlayLayerCovered`); the document
  anchor and the spreadsheet pane report no location otherwise, so neither copy
  announces a second client.
- **No leak through metadata.** A frame carries the `resourceId` and an anchor,
  never a title. A section anchor's heading text is the page's own content,
  shown only through the gate that shows the body.
- **Agents** publish only after the tool's own page opener admitted the read
  or write, so an agent never announces itself on a page it could not open.

## Agents

- `kb_page_read` → `reading`, whole page; `kb_document_edit` → `writing`, the
  section of the first edit (the heading above its exact `find` match, by
  `sectionAtOffset` — a position, never a judgement), heartbeat while the save
  runs, then settle; `kb_draft_write` on an existing page → `writing`, whole
  page; `html_file_read` → `reading` and `html_file_edit` → `writing`, whole
  file; `sheet_*` → `planAgentPresence`'s cell choreography through the same
  publisher. Comments, notes and diffs publish nothing.
- One client per run (`run:<runId>`, under the 64-character cap). The
  participant is `{ type: 'agent', id: agentId, runId, actingForUserId? }`,
  `actingForUserId` being the run's effective person when it has one.
- Agents heartbeat only inside a running tool call. The run's registry leaves
  every page it announced on where the document stream closes (completion,
  failure, the job's final disposition), so a finished agent leaves at once.
- Publishing is best-effort: a transport failure never fails the tool call.
- **`kb_page_presence`** (category `knowledge`, `safe`) is the agent's view of
  the strip: one line per participant, most recent first, the run itself
  excluded, `Nobody else is in this document.` when nobody answers. Its
  admission is `kb_page_read`'s, and it records exactly what `kb_page_read`
  records — the space read and the page's versions — because its answer
  carries the page's headings. Publishing records nothing: it is an output.
  It is withheld from a shared-channel PA presence with the other owner-scoped
  reads (`PA_PRESENCE_PRIVATE_READ_TOOL_IDS`) and is not in the confined
  website-chat, Clients or email-reply tool sets.

## Words

The wire is structured and the server never composes a sentence for people:
the admin renders `location` in the viewer's language. The one server-side
renderer, `collabLocationSentence`, is English for model-facing tool output
only. Nothing anywhere string-matches content to choose a mode or an anchor.

## Compatibility

The `sheet.presence*` names stay in `DOCUMENT_SSE_EVENTS` and the lane's
reader union for one release, so an old replica's frames are still accepted
and adapted by `spreadsheetFrameToCollab`; nothing writes them. Remove them,
`SpreadsheetPresenceFrameSchema` and `SpreadsheetPresenceEventSchema` the
release after. Nothing durable is involved, so there is no migration.

## Verification

The `test:collab-presence` Turbo gate, under "Collaboration presence" in
[focused gates](../testing/focused-gates.md#documents-and-knowledge).
