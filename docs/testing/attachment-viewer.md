# Received file viewers

Chat, ticket comments, received mail and Clients file cards use
`AttachmentFileButton`: its entire 44 px minimum pill opens the existing
`AttachmentViewer`. The viewer is the owning surface for reading and downloading
a received file; the pill beside its message is the in-context doorway. Its
header keeps Download and Close visible while the content scrolls.

Touching the message body opens its Reply/reaction controls. File pills and
other interactive controls own their taps instead; opening a file clears any
already-open message toolbar before showing the viewer.

The same overlay selects an inert text/code preview, PDF.js canvas, image, or
native browser audio/video controls. HTML and SVG are displayed as escaped text;
they never become an iframe or executable document. Code/data MIME types and
known source extensions with generic upload MIME types use the bounded text
reader. Unknown binary formats keep the same shell with an explanation and
Download. File bytes are requested only when a preview is opened, except for
existing feed image thumbnails and media previews.

PDFs have 44 px Zoom in, Zoom out and Fit to width controls, with pages in one
continuous scrolling column. Each page keeps its measured height even while its
offscreen canvas is unmounted; flex shrinking must not change the document's
scroll geometry as canvases enter and leave the viewport. Zoomed pages
scroll within the preview rather than widening the overlay or chat. Download
errors remain visible and retryable from the same header button.

Run `pnpm --filter @nessie/admin test:e2e:attachment-viewer` locally and headless.
The runner owns a fresh Vite server at this worktree's configured admin port,
sets `NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE=1` to read workspace sources, and uses
controlled authorized bytes. It runs at desktop 1280 px, touch tablet 768 px and
phone 390 px. Set `ATTACHMENT_VIEWER_EVIDENCE_DIR` outside the checkout to preserve
screenshots. It verifies whole-pill activation, no eager text requests, 4,500
lines as inert text, JSON/code preview, exact download bytes, visible failed
download, PDF zoom and stable scrolling through a 20-page document in both Docs
and the attachment viewer (including canvas recycling and returning to page 1),
focus restoration, and shared mail/fallback
shells. `attachment-preview-kind.test.ts` covers safe file classification in the
ordinary admin unit suite. Existing `test:e2e:mail-reader` covers provider-owned
file paths through the same header Download action.

The focused admin `test:chat-attachments` Turbo gate checks safe preview
classification and bounded streaming. Local-only `test:ui:chat-attachments`
checks existing transfer controls and authenticated preview lifetimes.

The fixture also mounts the real `ChannelMessageRow` with API-loaded attachments.
At touch tablet and phone widths, tapping its file opens only the viewer; tapping
its text still reveals Reply and emoji reaction actions. Opening a file while
those actions are visible closes them, and closing the viewer restores focus to
the pill without reopening the toolbar. The evidence includes both states.

This browser fixture proves the hosted UI and download response bytes. Native
device storage/export is verified separately by the mobile bridge tests.

The viewer's **Save to Docs** action uses the existing Move-to folder tree in
a framework Popover. Run `pnpm --filter @nessie/admin test:e2e:attachment-docs`
locally and headless; use `ATTACHMENT_DOCS_EVIDENCE_DIR` outside the checkout for
screenshots. It verifies the chat-pill doorway, lazy folder loading, a nested
destination, a failed save followed by a remounted-viewer retry with the same
operation key, success, an empty writable-folder list, Escape ordering and
the absence of Save on an existing Docs file, at 1280, 768 and 390 px.

The API/runtime gate is `test:chat-attachment-docs` through Turbo on
`@nessie/api` and `@nessie/runtime`, with
an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption
ring. It checks actual copied bytes, independent accounting and preserved chat
ownership, selected-team source/destination isolation, private-source refusal,
writer/parent refusal, same-key concurrency/replay/conflicts, Markdown source
authority and atomic rollback of copied objects, page, receipt and ledger.
The existing creation-recovery regression runs beside it because both writes
use the same canonical receipt transaction helper. No browser suite runs in CI.
Runtime coverage also checks byte-identical JPEG/WebP copies, independent
thumbnail accounting and the unchanged upload metadata-stripping boundary.
