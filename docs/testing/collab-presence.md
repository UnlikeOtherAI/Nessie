# Collaboration presence — admin verification

The strip, the card, the gutter bars and the shared hook are
`docs/standards/collaboration-presence.md`; the admin surface is designed in
[`docs/plans/2026-11-03-collaboration-presence/ui.md`](../plans/2026-11-03-collaboration-presence/ui.md).

## Unit (CI)

`pnpm --filter @nessie/admin test:collab-presence` runs three files with no DOM:

- `test/collab-presence-store.test.ts` — peer expiry and leave, the viewer's
  own client dropped, collapse by participant key (two tabs or two runs are
  one tile showing the newest location), the idle flag, the sender's
  latest-wins throttle, and the one-release reader of `sheet.presence*`.
- `test/collab-location-text.test.ts` — every `(mode, anchor)` cell renders
  in all seven locales with no bare key or token; cursor versus range forms.
- `test/document-anchor.test.ts` — the heading walk: which heading leads the
  viewport, duplicate headings told apart by ordinal, where a section ends,
  and the idle clock on a fake clock.

Through Turbo the same gate is `test:collab-presence` on `@nessie/admin`
(see [focused gates](focused-gates.md)).

## Component (local only)

`pnpm --filter @nessie/admin test:ui:collab-presence` renders
`test/presence-strip.test.tsx`: nothing when alone, the paused line, one
tile per participant newest first, a muted idle tile, five tiles then `+N`,
and two tabs as one tile. Never in CI.

## Fixture journey (local only, headless)

```
COLLAB_PRESENCE_EVIDENCE_DIR=/outside/the/checkout \
  pnpm --filter @nessie/admin test:e2e:collab-presence
```

`admin/e2e/collab-presence/run.mjs` starts this worktree's admin against the
stubbed API in `fixture.mjs` — the same transport seam `knowledge-identity`
stubs: the per-page `/live` stream is an in-page `ReadableStream` the run feeds
synthetic `collab.*` events into, and `/presence` POSTs are recorded. Every
state in ui.md §7 runs at 1280 and 390, in the `nessie` and `midnight` themes:

1. Solo — no strip, no marks; the pane sent a `join` as `viewing`.
2. One other viewing the whole document — one tile, no bar.
3. Three others including an agent acting for a person, one idle — three
   tiles, one muted, two bars; the hover card (desktop) or press card
   (phone) names the person or agent, the kind word, the location and the
   acting-for line; hovering a bar shows its flag.
4. Go to — pressing a tile (or the card's button on a phone) scrolls the
   section into view and flashes its bar once.
5. Seven others — five tiles (three on a phone) and `+N`; the chip's card
   lists everyone; a participant on a heading this copy does not have keeps
   their tile and draws no bar.
6. The same person in two tabs — one tile, `2 tabs` on the card, the newest
   tab's bar.
7. Own anchor — scrolling the reader announces `viewing “Risks”`.
8. Lane down — the tiles leave, then the strip shows only `Live updates
   paused` until the lane reopens.
9. The editor — the strip after `SaveStatus`, bars over the editor's DOM,
   and placing the caret under a heading announces `editing “Forecast”`.
10. A markdown file node — the page `kb_document_edit` writes into mounts the
    same strip and bars inside its preview box.
11. The spreadsheet — the same strip reads `viewing Sheet1, B4` and the grid
    overlay still draws the rectangle and tag.

Screenshots land in `COLLAB_PRESENCE_EVIDENCE_DIR` as
`<width>-<theme>-<state>.png`; a failing context writes `<tag>-failure.json`
with the page text and the last presence frames it sent.

## The real journey (local only, headless)

```
DATABASE_URL=<fresh migrated database> \
COLLAB_PRESENCE_EVIDENCE_DIR=/outside/the/checkout \
NAV_E2E_API_PORT=<free> NAV_E2E_ADMIN_PORT=<free> \
  pnpm --filter @nessie/admin test:e2e:collab-presence-journey
```

`admin/e2e/collab-presence/journey.mjs` starts this worktree's API (local
mode, embedded worker) and admin, a mock model serving
`packages/mock-llm/scenarios/collab-presence-agent.json`, and seeds through
the ordinary routes: Dana Rivera and Alex Chen in the project, Mira Patel in
the team but outside its project, the document `Q3 budget` (headings Pricing
and Forecast), the markdown file node `Q3 forecast.md`, and the agent
`Forecast Assistant` with `kb_page_presence`, `kb_document_edit` and
`kb_page_read` granted. The database must be fresh: the seed takes the owner
bootstrap. The seed makes all three members of the project's team,
because a local install names people only from the selected team's members.
It walks work-split.md §Journey and asserts what a person reads, on the
navigation layer on top (a phone keeps covered layers mounted):

1. Solo: no strip, no bars, and the pane joined as `viewing`.
2. Alex (390 px, touch) joins: each sees one tile for the other, ringed in
   `presenceColorFor`; Dana's hover card and Alex's press card read
   `<name> · person` and `viewing`.
3. Dana scrolls to Forecast: Alex reads `viewing “Forecast”` and one bar in
   Dana's colour.
4. Alex presses Edit and puts the caret under Pricing: Dana reads
   `editing “Pricing”` and a bar in Alex's colour.
5. Dana's second tab: Alex still has one Dana tile, whose card says
   `2 tabs`; the second tab shows only Alex.
7. Go to: pressing Alex's tile scrolls Pricing into view and flashes its bar.
8. Idle: Alex's clock jumps 61 s; Dana reads `idle` on a muted tile, and one
   key brings back `editing “Pricing”`.
6. The agent, on the file node it can edit (after 7 and 8, which need the
   document editor): Dana asks it in a conversation, the real run loads its
   tools, `kb_page_presence` answers with Dana in Forecast and Alex, and
   during the edit both see `Forecast Assistant · writing in “Forecast”`,
   `for Dana Rivera`, and a bar in the agent's avatar colour; the tile goes
   when the run ends.
9. Alex's browser closes: his tile goes; Dana's own tabs never draw her.
10. The API and the admin's dev server stop: Dana reads `Live updates
    paused`; after both restart she rejoins and sees Alex again. (The dev
    server too: the Vite proxy keeps a browser's event stream open after the
    API behind it dies, so stopping the API alone never reaches the pane.)
11. On a page in Dana's My Documents (only those can be shared with a
    person), Mira's lane is refused (403) and nobody sees her; after Dana's
    view share her `viewing` frame reaches Dana's strip, the snapshot she may
    read names Dana, and her `editing` frame is a 400. Mira is driven through
    the routes her pane calls: the Docs surface of a team member in none of its
    projects does not load at all, before any presence code runs.
12. A spreadsheet uses the same strip (`editing Sheet1, B2` for a writer) and the grid
    overlay still draws the range.

Screenshots (light, and dark for the key moments) and `timings.json` land in
`COLLAB_PRESENCE_EVIDENCE_DIR`; a failure writes `failure-<page>.png/.json`
with the tiles, bars and page text. The existing `test:e2e:spreadsheets`
cases `two-browsers` and `agent-presence` read the same
`collab-presence-strip` test id and must stay green on the same wire.
