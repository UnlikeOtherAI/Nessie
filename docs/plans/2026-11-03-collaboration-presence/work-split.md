# Collaboration presence — who builds what

Two tracks, one interface between them, each testable alone. The backend
track lands first; the UI track starts against the schemas and the fixture
and needs the backend only for the real two-browser journey.

## Interface between the tracks

The UI consumes exactly these, nothing else:

1. `@nessie/schemas` `collaboration-presence.ts` — every type in
   [contract.md §1](contract.md#1-schemas--packagesschemassrccollaboration-presencets),
   plus the three `collab.*` arms in `DocumentSseEventSchema`.
2. `GET /api/knowledge-base/pages/:pageId/live?clientId=` — SSE, any page
   kind but `file`, same frame format `event:`/`data:` as today.
3. `POST …/presence { frame }` → `{ published }`; `DELETE …/presence?clientId=`
   → `{ left }`; `GET …/presence` → `CollabPresenceSnapshot` (the UI does not
   call GET; the agent tool and tests do).
4. The server publishes `collab.presence.request` on every lane connect.

The backend consumes nothing from the UI. The agent sees the UI's world only
through `kb_page_presence`, which reads the same wire.

## Backend track (Opus agent) — file by file

Schemas

- `packages/schemas/src/collaboration-presence.ts` — new, §1 of the contract.
- `packages/schemas/src/__tests__/collaboration-presence.test.ts` — parse/refuse
  every bound; `participantKey`; `spreadsheetFrameToCollab`;
  `collabLocationSentence` for every `(mode, anchor)`.
- `packages/schemas/src/realtime-document.ts` — the three new arms; keep the
  `sheet.presence*` reader arms, mark them for removal next release.
- `packages/schemas/src/spreadsheet.ts` — move `PRESENCE_PALETTE`,
  `presenceColorFor` out (re-export); retire `SpreadsheetActorSchema`,
  `SpreadsheetPresenceFrameSchema`, `SpreadsheetPresenceEventSchema` and the
  bootstrap's `viewer.actor` → `CollabParticipant`.
- `packages/schemas/src/tool-categories.ts` — one sentence in
  `knowledge.operatingGuide` (contract §8).
- `packages/schemas/src/index.ts` — export the new file.

Knowledge package

- `packages/knowledge/src/collaboration/presence.ts` — door (§5); delete
  `spreadsheet/presence.ts`; `createSpreadsheetService` builds its
  `presenceBudget` from here (`packages/knowledge/src/spreadsheet/deps.ts`
  keeps `personNames`, the identity stamp source).
- `packages/knowledge/src/collaboration/presence-collector.ts` — §6, pure.
- `packages/knowledge/test/collaboration-presence.test.ts` — door rules
  (write-mode refusal, draft refusal, resourceId mismatch, budget drop,
  sheetName stamp); collector (dedupe, window, cap, silence).
- `packages/knowledge/src/index.ts` — exports.

API

- `api/src/routes/knowledge-live.ts` — renamed from
  `knowledge-spreadsheet-live.ts`; any page kind; publishes `collab.presence.request`.
- `api/src/routes/knowledge-presence.ts` — new; POST/DELETE moved out of
  `knowledge-spreadsheets-filters.ts` (lines 173–214 today) + GET snapshot;
  `publishLeaveOnClose` moved out of `knowledge-spreadsheets-context.ts`.
- `api/src/routes/knowledge-spreadsheets-context.ts` — `openPage` for any
  kind; `spreadsheetActorFor` → `collabParticipantFor` returning a
  `CollabParticipant` (displayName from the live person-display resolver,
  colour `presenceColorFor(userId)`).
- `api/src/realtime/document-lane.ts` — `collectors` set and the one call in
  `deliverDocumentNotification`; `api/src/realtime/hub.ts` exposes
  `subscribeDocumentEvents(pageId, handler): () => void` over it.
- Route registration: `registerKnowledgeSpreadsheetLiveRoute` is called from
  `api/src/routes/knowledge-spreadsheets.ts` line 403; the renamed
  `registerKnowledgeLiveRoute` and `registerKnowledgePresenceRoutes` are
  registered from `knowledge-base.ts` instead, because they no longer belong
  to spreadsheets.
- `api/test/spreadsheet-route-fixture.ts` *(exists)* — fixture gains the
  collector seam; `api/test/spreadsheet-routes.test.ts`,
  `spreadsheet-live.test.ts`, `spreadsheet-sharing.test.ts` — rename
  presence expectations to `collab.*`; add `api/test/knowledge-presence-routes.test.ts`
  (document page lane opens; file node 404; reader cannot post `editing`;
  share holder receives; other-team page refused; snapshot returns a
  re-announce; snapshot after `leave` is empty).
- `api/test/knowledge-multi-instance.test.ts` — renamed from
  `spreadsheet-multi-instance.test.ts`, the four cases in contract §9.

Worker

- `worker/src/run/tool-types.ts` — `pgListener?: PgListener`,
  `presence?: AgentPresenceRegistry` on `BuiltinToolRuntimeContext`.
- `worker/src/run/pa-tools/collaboration-presence.ts` — publisher + registry (§7).
- `worker/src/run/pa-tools/spreadsheet-presence.ts` — keep `planAgentPresence`
  and `DRAFT_*`; emit collab frames; delete the old publisher half; its test
  (`spreadsheet-presence.test.ts`) follows.
- `worker/src/run/pa-tools/spreadsheet-tools.ts` — use the shared publisher;
  `agentPresenceClientId` moves to `collaboration-presence.ts`.
- `worker/src/run/pa-tools/spreadsheet-access.ts` — `spreadsheetActorFor` →
  `collabParticipantFor(context)` with `actingForUserId`.
- `worker/src/run/pa-tools/knowledge.ts` (`runKbPageReadTool`),
  `knowledge-edit.ts`, and the `kb_draft_write` handler — announce / heartbeat /
  settle as §7's table; the edit's section = heading above the first `find`
  match position (a pure `sectionAtOffset(markdown, offset)` in
  `knowledge-document-io.ts` with a unit test).
- `worker/src/run/pa-tools/knowledge-presence.ts` — `kb_page_presence` handler.
- `worker/src/run/kb-tool-dispatch.ts` — dispatch the new id.
- `packages/runtime/src/builtin-kb-tools.ts` — the definition (§8).
- `worker/src/run/execute/claimed-run-execution.ts`, `run-failure-path.ts`,
  `run-job-dispositions.ts` — `presence.leaveAll()` beside `documentStream.close()`;
  the registry is built where `documentStream` is built and threaded onto the
  tool context with `pgListener` from `worker/src/index.ts`.
- Tests: `worker/src/run/pa-tools/collaboration-presence.test.ts` (plan →
  frames, heartbeat cadence with a fake clock, leaveAll publishes each,
  best-effort swallow); `worker/test/db/spreadsheet-agent-run.test.ts`
  *(exists)* rename expectations; new `worker/test/db/knowledge-presence-tool.test.ts`
  (admission mirrors `kb_page_read`; sink records space + version; snapshot
  rendering; own run excluded; `Nobody else…`).

Docs (same change)

- `docs/standards/collaboration-presence.md` — the standard, written from
  overview + contract (invariants only, no plan prose).
- `AGENTS.md` Architecture — one signpost line.
- `docs/standards/spreadsheets.md`, `docs/standards/tool-categories.md`,
  `docs/standards/personal-assistant-tools.md`,
  `docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md`,
  `agent-tools.md` — as overview §Documentation.
- `docs/testing/focused-gates.md` — the gate entry below.

The backend can finish and verify entirely without the UI: unit suites, the
route tests through the fixture, the multi-instance test, and the existing
`admin/e2e/spreadsheets` `agent-presence` case run against the new wire once
the UI's reader accepts `collab.*` — until then that one case is expected red
and said so in the PR.

## UI track (me) — file by file

See [ui.md §6](ui.md#6-component-tree-and-files) for the tree. Order:

1. `admin/src/lib/collaboration-presence/store.ts` + test — against the
   schemas alone.
2. `location-text.ts` + the seven `presence.json` catalogs + registration;
   `pnpm lint:translations` green.
3. `admin/src/facades/knowledge/presence-lane.ts` (move) and
   `useCollaborationPresence.ts`; `spreadsheet-live.ts` loses its presence half.
4. `PresenceStrip.tsx` (move + overflow + popover + paused line),
   `PresenceParticipantPopover.tsx`; `SpreadsheetPane`/`useSpreadsheetLive`
   consume the hook — the spreadsheet is now on the shared layer.
5. `useDocumentAnchor.ts`, `DocumentPresenceMarks.tsx`; mount in
   `PagePreview` and `PageAutosaveEditor`.
6. Fixture `admin/e2e/collab-presence/` with `NESSIE_COLLAB_PRESENCE_E2E_FIXTURE`
   and the states table; screenshots 1280/390, light/dark; naive-reader review.
7. The real journey below, once the backend branch is integrated.

The UI can finish steps 1–6 without the backend: the fixture feeds synthetic
`collab.presence` events into a stubbed lane the way
`admin/e2e/knowledge-identity/run.mjs` already stubs the `/live` stream and
`/presence` POST. Step 7 needs both.

## Gates — add to `docs/testing/focused-gates.md`

**Collaboration presence** (documents and spreadsheets):

- `DATABASE_URL=… pnpm exec turbo run test:collab-presence --filter=@nessie/schemas --filter=@nessie/knowledge --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --concurrency=2`
  — schemas and helpers; the door and collector; the lane, ingress and
  snapshot routes through the route fixture; the two-replica case (needs an
  exclusive migrated database); the worker publisher, registry and
  `kb_page_presence`; the admin store, renderer and anchor walk. Each package
  defines `test:collab-presence` listing exactly the files named above.
- Local only: `pnpm --filter @nessie/admin test:ui` for `presence-strip.test.tsx`;
  `pnpm --filter @nessie/admin test:e2e:collab-presence` for the fixture
  states and the journey; the existing `test:e2e:spreadsheets` cases
  `two-browsers` and `agent-presence` must stay green.

## The journey — `admin/e2e/collab-presence/run.mjs`, headless, local only

Real API and admin from `admin/e2e/navigation/lib/servers.mjs`
(`startApi`, `startAdmin`), a fresh migrated database, the debug-login
harness for two people (Dana, Alex) in one team, one document page
`Q3 budget` with headings `Pricing` and `Forecast`, and one ordinary agent
`Forecast Assistant` with `kb_page_read`, `kb_document_edit` and
`kb_page_presence` granted, driven by the mock-LLM harness with a scripted
tool sequence.

1. **Solo.** Context A (Dana, 1280) opens the page. Assert: no
   `[data-testid="collab-presence-strip"]`, no marks.
2. **Second person joins.** Context B (Alex, 390, touch) opens the same page.
   Within 2 s A shows one tile labelled Alex with ring colour
   `presenceColorFor(alexId)`; B shows one tile Dana. Hover A's tile:
   popover text is `viewing` (whole). Press B's tile: the popover sheet
   opens with `Dana Rivera · person`, `viewing`.
3. **Move.** A scrolls so `Forecast` leads the viewport. B's tile for Dana
   reads `viewing “Forecast”` and B shows one bar beside `Forecast` in
   Dana's colour.
4. **Edit grant words.** B presses Edit, places the caret under `Pricing`.
   A reads `editing “Pricing”`; A's bar beside `Pricing` is Alex's colour.
5. **Same person twice.** Context C (Dana again, second tab) opens the page.
   B still shows one Dana tile; popover says `2 tabs`. C shows one tile
   (Alex), never a Dana tile.
6. **Agent.** The scripted run calls `kb_page_presence` → its output lists
   `Dana Rivera (person) — viewing “Forecast”` and
   `Alex … (person) — editing “Pricing”` (order by recency, both present);
   then `kb_document_edit` on a sentence under `Forecast`. During the edit A
   and B show a third tile with the agent glyph, popover
   `Forecast Assistant · agent`, `writing in “Forecast”`, `for Dana Rivera`
   when the run was asked by Dana; a bar beside `Forecast` in the agent's
   avatar colour. After the run ends the tile is gone within 1 s (leaveAll).
7. **Go to.** On A, press Alex's tile → `Pricing` scrolls into view and its
   bar flashes.
8. **Idle.** Advance B's clock 61 s with no input (Playwright `clock`): A's
   Alex tile is muted and reads `idle`. One keypress on B: back to `editing “Pricing”`.
9. **Leave.** Close B. Within 1 s A has no Alex tile (socket-close leave,
   not expiry). Close C: still no Dana tile anywhere (self).
10. **Lane down.** Stop the API; after 31 s A shows `Live updates paused`
    and no tiles; restart; A rejoins and, with B reopened, shows Alex within 2 s.
11. **Authorisation.** A third person, Mira, outside the space's grant, opens
    the page URL: 404 lane, no strip, and Mira never appears on A or B.
    Switch Mira's selected team to one that owns the page and grant a view
    share: Mira appears with `viewing`; Mira's POST of `editing` is refused
    (400) and never shows.
12. **Spreadsheet on the same layer.** Open the fixture spreadsheet in A and
    B; the strip is the same component (`collab-presence-strip`), the tile
    text is `viewing Sheet1, B2`; the overlay still draws the rectangle.

Screenshots at each numbered step for both contexts, light and dark, into
`COLLAB_PRESENCE_EVIDENCE_DIR` outside the checkout.

## What must be verified multi-replica

Run `pnpm dev:multi` (`infrastructure/compose/docker-compose.multi.yml`,
api × 2 behind Caddy round-robin) and repeat journey steps 2, 3, 6, 9 and 10
with A and B deliberately landing on different replicas: bypass Caddy and
point each context's API origin at one replica's own port, the way the
multi-instance smoke addresses its instances. Plus the
automated `knowledge-multi-instance.test.ts`. Pass condition: no step behaves
differently from single-replica, and a `SIGTERM` to the replica holding A
mid-step 3 ends with A re-joined on the other replica and B's tile for Dana
back within the retry ladder's first cycle.

## PR shape

One integration PR from the orchestrator's branch, after both tracks land on
it, with the Before/After pairs for: document reader with others (desktop,
phone), editor with others (desktop, phone), spreadsheet strip (desktop) —
"Before" for the document pages is "no strip existed", said so in the cell.
