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

PDFs have 44 px Zoom in, Zoom out, Fit to width, and page controls. Zoomed pages
scroll within the preview rather than widening the overlay or chat. Download
errors remain visible and retryable from the same header button.

Run `pnpm --filter @nessie/admin test:e2e:attachment-viewer` locally and headless.
The runner owns a fresh Vite server at this worktree's configured admin port,
sets `NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE=1` to read workspace sources, and uses
controlled authorized bytes. It runs at desktop 1280 px, touch tablet 768 px and
phone 390 px. Set `ATTACHMENT_VIEWER_EVIDENCE_DIR` outside the checkout to preserve
screenshots. It verifies whole-pill activation, no eager text requests, 4,500
lines as inert text, JSON/code preview, exact download bytes, visible failed
download, PDF zoom/page controls, focus restoration, and shared mail/fallback
shells. `attachment-preview-kind.test.ts` covers safe file classification in the
ordinary admin unit suite. Existing `test:e2e:mail-reader` covers provider-owned
file paths through the same header Download action.

The fixture also mounts the real `ChannelMessageRow` with API-loaded attachments.
At touch tablet and phone widths, tapping its file opens only the viewer; tapping
its text still reveals Reply and emoji reaction actions. Opening a file while
those actions are visible closes them, and closing the viewer restores focus to
the pill without reopening the toolbar. The evidence includes both states.

This browser fixture proves the hosted UI and download response bytes. Native
device storage/export is verified separately by the mobile bridge tests.
