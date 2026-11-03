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

## The real journey

The two-person, two-replica journey against the real API, worker and
mock-LLM agent (work-split.md §Journey) runs once the backend lane and
ingress routes are integrated; the existing `test:e2e:spreadsheets` cases
`two-browsers` and `agent-presence` read the shared strip's
`collab-presence-strip` test id and must stay green on the same wire.
