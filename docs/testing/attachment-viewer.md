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

The Docs file action bar, HTML file menu and unavailable-preview button share
the attachment viewer's download handling. A failure appears under the Docs
header and clears on retry. The attachment viewer journey checks a failed PDF
download and a byte-for-byte retry. For HTML, it fails both the first read
and the menu download. Retrying the download returns the original bytes.
Retrying the preview loads the page and enables Full-size preview. A file
that exceeds the preview limit keeps the download guidance without Retry.
The audio journey checks the same recovery from an unavailable preview.

Browser-local authored/generated files may supply `ViewableAttachment.localBlob`
instead of a download route. The same viewer classifies their bytes, renders
HTML/SVG as inert text, bounds text to 512 KiB, and sends downloads through
`saveDownloadBlob` under the current team fence. Local previews do not make an
attachment API request or expose Save to Docs. Their object URLs are revoked
on close or replacement. Finance's authored originals use this byte owner.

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

## Streaming audio and video

Docs file nodes and received attachment overlays share `StreamingMediaPreview`.
The authorised download request follows the existing signed-object redirect and
cancels its discovery body; the native media element receives the signed URL with
`preload="metadata"`, allowing object-store range reads without buffering the
whole file in JavaScript. Audio and video use signed downloads below the usual
size threshold too. Filesystem storage and unavailable signers retain buffered
playback because they cannot issue a public streaming URL. Signed URLs retain
the existing 60-second admission expiry. A media error reauthorises once and
restores the playback position; a repeated failure shows Download. Successful
playback permits a later renewal.

Unknown file types, failed media requests (bounded to 30 seconds), and rejected
codecs show an unavailable status and a download button in the content
area; unknown types retain the unsupported-type explanation. The header or bottom Download action remains available.

Run `pnpm --filter @nessie/admin test:e2e:audio-preview` locally and headless.
The attachment-viewer fixture server must already be running with
`NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE=1` on the worktree's configured admin port.
The journey checks playback, pause and seek through the Docs file viewer, signed
URL renewal after a rejected request, URL use instead of blob buffering, request
and codec failures, and unknown file types at desktop 1280 px and phone 390 px.
It also opens audio, video and unsupported files through chat file pills, and
compares the central Docs download bytes with the source. Audio is a generated
WAV presented under the fixture recording name; video is a generated WebM. This
proves the player flow, not compatibility with an unavailable original recording. Set
`AUDIO_PREVIEW_EVIDENCE_DIR` outside the worktree for durable screenshots;
`AUDIO_PREVIEW_BASELINE=1` captures the same states on the base revision.
The runtime `test:document-recovery` Turbo gate checks media signing below the
ordinary threshold and the existing isolation and signer-failure behavior.

## Private source previews

ViewableAttachment.privateContent optionally marks the entire portalled panel, including its filename and controls, with the existing data-nessie-private exclusion. Its overlay Back registration uses the translated generic Close preview label, so the filename does not escape through navigation. Ordinary callers retain their existing visibility. This is a browser observation/screenshot boundary, not a new server file grant or a sharing rule. Owners must retire the viewer when their current source authority/lease is lost; the marker does not extend it.

Finance previews use the authenticated draft downloadPath plus freshly authorized metadata. Run the local headless test:e2e:attachment-privacy alias with ATTACHMENT_PRIVATE_EVIDENCE_DIR set to an absolute external directory. It checks actual page_inspect on ordinary/private portal states, filename/body exclusion, generic Back labels and focus restoration at1280/390. It captures only the private new state. The ordinary state is a positive observation control; no unchanged ordinary-screen screenshot is captured. The suite is authored and unexecuted until root records the reserved run.
