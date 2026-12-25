# File storage & accounting — single chokepoint

Authoritative standard. `AGENTS.md` → "File storage & accounting" carries the
one-line summary and points here; **this file is the rule.**

- **All blob file operations** — store, stream, download, delete, version — MUST go through the one `@nessie/runtime` `FileService` (`createFileService`). Never call `getStorage` / `storage.*` or `prisma.attachment` for file bytes from anywhere else (routes, worker tools, services). Build it once per process from `config.storage`. Attachment→message linking (`Attachment.messageId`) carries no bytes and no accounting delta, so it is not a `FileService` operation: it is an ordinary `prisma.attachment.updateMany` write, guarded by the message-visibility check on the target thread (see `api/src/routes/thread-message-create.ts`). Ticket linking (`Attachment.taskId`, and `Attachment.taskCommentId` for a comment's files) is the same kind of write, done by `linkUploadsToTask` in `@nessie/team-admin` (and by the board-source sync on a provider file it has just stored), which links the actor's own still-unlinked uploads (no `messageId`, `emailMessageId`, `knowledgePageId`, `taskId`, `taskCommentId` or `executorCommandId`) to a ticket the actor can read; `canAccessAttachment` answers a file by `executorCommandId`, a dashboard source's audience, `messageId`, `emailMessageId`, `commsMessageId`, `taskId`, knowledge-page denial, uploader, or published asset, in that order. A Clients message's file (`Attachment.commsMessageId`) is stored through `FileService.store` by the `comms.attachments.sync` job (a customer's, with no uploader, accounted to the organisation) or linked from the sender's own upload inside the reply's send claim, and answers by its conversation alone — every channel on the reader's selected team and the reader a live member of it — never by its uploader; it is never re-linked, never deleted by the pending-upload route, refused by `attachment_read`, and freed through `FileService.delete` when the customer unsends the message ([clients-meta-channels.md](clients-meta-channels.md) → "Files"). See [ticket-activity.md](ticket-activity.md).
- **Who may read a stored file is one predicate, `canAccessAttachment`, and the API and the worker both ask it.** It lives in `@nessie/dashboard` (`packages/dashboard/src/services/attachment-access.ts`, beside `isRelinkableAttachment`, `canAccessMessageAttachment` and `canReadRunExecutorImages`): two of its arms are dashboard questions and `@nessie/dashboard` already depends on `@nessie/team-admin`, so it is the lowest package both import that can ask every arm. Signature: `canAccessAttachment(prisma, attachment: AttachmentAccessRow, { organizationId, teamId, userId, isOrganizationAdmin?, uoaIdentity? }) → Promise<boolean>`, where `AttachmentAccessRow` is the row's `id`, `organizationId`, `messageId`, `knowledgePageId`, `emailMessageId`, `commsMessageId`, `taskId`, `executorCommandId` and `uploaderId`; the API passes the request's `uoaTeamRoles`, which a Clients file needs in an organisation bound to UnlikeOtherAI, and its `sourceActor`, which the message arm hands to the disclosure check of an agent reply built on a source when no explicit `liveEntitlements` is given — without it, an organisation bound to UnlikeOtherAI refused every such file (`api/test/channel-files-uoa-db.test.ts`). Never copy an arm out of it: a new door that reads a stored file by id, or hands one on, asks this predicate for the person it acts for.
- **A file a tool brings in belongs to the person the run acts for.** `browser_download` and `gmail_attachment_save` store through `FileService.store` with `uploaderId` the run's effective user (`resolveEffectiveUserId`, `worker/src/run/pa-tools/access.ts` — the person `send_message` links uploads for and `attachment_read` reads as; `run.principalUserId` belongs to a Personal Assistant presence alone and is not it), on every kind of run, so the run can read the file back and send it. A saved mail attachment is the mailbox owner's, named and typed from the message's own listing, never by the model. Both are capped at `FETCHED_FILE_MAX_BYTES` (25 MiB, `worker/src/run/file-service.ts`) and refused in words above it; the Gmail fetch stops streaming at the bound (`getGmailAttachment`'s `maxBytes`). A run that acts for nobody (an unattended trigger) stores a download without an owner and says that nothing can read or send it.
- **`attachment_read` reads any stored file the person the run acts for may open, through that predicate** (`worker/src/run/pa-tools/attachment-read-access.ts`), linked to a message or not. Before a byte is read, its provenance enters the run's sink from the holder the predicate judged it by: a message's channel and basis, as before; a ticket's project, as `ticket_attachment_list` stamps it; a hosted email's conversation, as `email_read` does; the person's own `user` scope for their own pending upload (a download, a saved mail attachment); and the organisation-wide lane for a published asset. An executor command's image (shown where its call is read) and a dashboard source's bytes (read through the dashboard tools, which stamp its access basis) are refused there. A run that acts for nobody still reads only files linked to messages in its own conversation. A PDF — `classifyUpload`'s answer, by type or by name — is read through the pdf-parse reader Knowledge indexes uploads with (`worker/src/pdf-text.ts`, which hands it a plain `Uint8Array` copy: pdf.js's in-process worker clones a `Buffer` into Node's shared pool when it is under 4 KiB and reads objects from the pool's first byte, so a small PDF was read out of another document's bytes), up to `KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES`, page by page: the first 40 pages, and their text up to `MAX_TOOL_RESULT_CHARS` − 2,000 characters, because the loop cuts any longer result from the middle and would drop pages without saying so. It always says where it stopped (`showing pages 1–40 of 73 — only the first 40 pages are read`). Scanned or partly unreadable PDF pages use Mistral OCR 4.1 through signed Ledger requests, retaining native text and marking an OCR failure as incomplete. Word, Office, Apple iWork, OpenDocument, RTF and EPUB files use the shared local document readers and support text ranges. Format support, limits and OCR admission follow [document extraction](document-extraction.md). Text files (including source-code filenames recognized by the shared Knowledge classifier) stream a requested range regardless of total file size: zero-based Unicode character `offset` (default 0) and `limit` (default 8,000, maximum 12,000). The answer gives the next offset when more text exists and closes the object stream after the range; UTF-8 sequences and supplementary characters stay intact across chunks. Images and other files answer with their details.
- **An image a local program returns is a `FileService` file of its executor command.** The daemon uploads each image of an `mcp.call` result before the result's receipt (`POST /api/executor-daemon/commands/attachment`, [command-attachments.md](../executor-protocol/command-attachments.md): one JSON body of at most 4 MiB decoded, the one daemon route past the 1 MiB body limit), and `recordAuthorizedExecutorCommandAttachment` (`@nessie/executor-manage`) stores it through `FileService.store` like any image — quota-gated, accounted, metadata-stripped under the organisation's `stripImageMetadata` setting and thumbnailed, with the same exceptions as any upload (a GIF, an oversized or undecodable image, or an organisation that opted out keeps its bytes as uploaded) — owned by the run's organisation, with `uploaderId` the person whose launch the command runs under (the binding candidate's actor), so quota and usage land on them, and a filename like `kelpie-screenshot-2.png`. It is linked by `executorCommandId`, an app-enforced pointer exactly like `messageId`, with `contentDigest` and `contentByteLength` naming the bytes as uploaded (unique per command, so a re-upload is the same row; `sizeBytes` is the post-strip size). The same caps as the daemon's hold per command — 6 images, 4 MiB each, 8 MiB together — and stay exact under racing uploads because they are checked again by the store's `admit` hook, inside its quota transaction and under the command's receipt lock, which also refuses an image once the command's result is in. Only an `mcp.call` takes images, and one executor may make 60 signed upload attempts a minute, a repeat of an image already kept included (the shared `rate_limit_buckets` store); the signature is checked before the body's base64 is decoded or hashed. Such a file answers `canAccessAttachment` by its run alone — the run's conversation read with the disclosure-bearing thread predicate, then `canUserReadRunDerivedRecord` — so its uploader has no shortcut and an organisation admin none either; it is never linked to a message or ticket, never made an organisation logo, a user, agent or project avatar or a feedback file (`isRelinkableAttachment`, `packages/dashboard/src/services/attachment-access.ts`, asked beside `canAccessAttachment` by every such path — the brand logo is served to anyone), nor discarded as a pending upload. A person sees these files by reference where they read the call — a thought-log tool line, which names its `ToolCall` (`run_thinking_chunks.tool_call_id`), and `ToolCallEntry.attachments` on the agent page — listed only for a command whose result was accepted, and only for a viewer that same run-level question admits (`canReadRunExecutorImages`, `api/src/services/tool-call-attachments.ts`) and fetched from the ordinary download and thumbnail routes ([executor-local-mcp.md](executor-local-mcp.md) → "People see a call's screenshots where they read the call"). A result may reference only images kept for its own command, and the receipt route then frees every image of the command its accepted result does not name (`releaseUnreferencedExecutorCommandAttachments`) — one withdrawn after its upload outlived the command, or part of a result Nessie refused and the daemon replaced — so what is listed is what the model was given and nothing unseen stays on the person's quota. Retention follows the command: nothing deletes an executor command today (its foreign keys from `tool_calls` and `executor_bindings` restrict, and runs are only soft-deleted with their agent or channel), and whatever comes to hard-delete a run or a command calls `deleteExecutorCommandAttachments` (`@nessie/executor-manage`) first, which frees each image through `FileService.delete`. Tool images enter a prompt only through `worker/src/run/message-attachments.ts`, under the rule below.
- **Markdown file documents keep their attachment bytes as the authority.** `KnowledgePageVersion.body` is a rendered/indexed projection read back through `FileService`, bound to `sourceContentHash`; it is never a separately writable representation beside an attachment. Existing Markdown versions are repaired in tenant-bounded resumable batches with `pnpm --filter @nessie/worker knowledge:backfill-markdown -- --organization-id <organization-id> --limit 100`, repeating with the returned `--cursor` until it is null. The job preserves version lineage, re-chunks only the verified source projection, and queues only a missing current-model embedding when its persisted attribution can authorize it.
- **Storage accounting is part of the file op, not optional.** Every store increments and every delete decrements the `StorageUsageEvent` ledger (signed-byte deltas). This is what keeps per-organization / team / space / uploader usage always known, and it is enforced by the `FileService` so it can never be skipped. Uploads are quota-gated via `Budget.storageLimitBytes`.
- Uploads can be up to `NESSIE_MAX_UPLOAD_BYTES` (default 5 GiB), so file paths must **stream** (never `toBuffer`/`readFile`). `Attachment.sizeBytes` is a `BigInt`; serialize it as a string at API boundaries.
- JPEG/PNG/WebP uploads have EXIF/GPS metadata stripped at the `FileService` store chokepoint (EXIF orientation applied to the pixels first, ICC profiles preserved, accounting records the post-strip size); orgs opt out via `Organization.stripImageMetadata`, and images over 50 MiB or undecodable pass through unchanged to keep uploads streaming.
- **A previewable upload also owns a thumbnail** (`<storageKey>.thumb.webp`), derived at the same chokepoint: inline for raster images, via the `attachment.thumbnail` worker job for PDFs (first page, `@hyzyla/pdfium` — pure WASM, no native deps; AGPL/GPL renderers are disqualified), animated/exotic images, oversized images, and strip opt-outs. It is quota-gated with the original, carries its own `store.thumbnail` / `delete.thumbnail` usage events, and is freed by `FileService.delete` — the single place attachment bytes are removed, so nothing can leak it. Generation failures are never fatal (`thumbnailStatus = unavailable`, clients fall back to the original); existing attachments are not backfilled. Attachment downloads and thumbnails are served with `private, max-age=1y, immutable` + a strong `ETag`, with `If-None-Match` answered as a 304, because attachment bytes are immutable. Spec: [docs/plans/2026-08-06-attachment-thumbnails-and-previews.md](../plans/2026-08-06-attachment-thumbnails-and-previews.md).
- **A run's context window carries its messages' attachments.** Every turn gets an inventory line appended at render time (kept beside `Message.content`, never inside it, so the prompt builder's raw-content comparison still matches), and `user` turns carry inlined image bytes on `ProviderMessage.images`. Bytes come from the same `FileService` chokepoint — original for a PNG/JPEG/WebP/GIF ≤ 4 MiB, else the stored `.thumb.webp`, else nothing — capped at 6 images per prompt (newest first), non-fatal on failure, and estimated for the context window. Whether they reach the wire is the connector's call, gated on its own truthful `supportsVision` (`openai`/`openai-compatible` yes; `deepseek`/`kimi` no, keeping the inventory line). The engagement orchestrator reads the same line so an image-only post can start a run; the judgement itself stays model-made. Logic lives in `worker/src/run/message-attachments.ts` — do not fetch attachment bytes for prompts anywhere else, executor command images included: they share the same `FileService` read, the same 4 MiB/thumbnail rule, the combined 6-image cap and the `supportsVision` gate. Spec: [docs/done/2026-08-07-images-in-agent-context.md](../done/2026-08-07-images-in-agent-context.md).
- **A tool's images reach the model by reference.** A result names the images it returned as `imageRefs` (`{attachmentId, mimeType, byteLength}`, never bytes); for `executor_mcp_call` they are the command's attachments, resolved from the result's digests through the command's `ToolCall` in the same run (`worker/src/run/executor-result-images.ts`), and the result's text names each as `[image N: screenshot, 131 KB]`. Browser screenshots are stored through the same FileService and admitted with a `tool_image_attachments` row linking attachment, organization, run and tool-call ids in the same transaction. Kelpie additionally pins its screenshot to the durable job for idempotent repeat reads. The attachment ACL asks the run's ordinary selected-team and disclosure predicate before serving these bytes, and these images cannot be re-linked as public assets. After a batch with any, the loop appends one `user` turn holding the refs, marked `provenance: 'tool_images'` and covered by the `tool_images` provider-input adapter, whose text says the images are page content, not messages from the person; it is never a `Message` row, and transcript renderers call it tool images. Its bytes are read only when a provider input is built (`renderPromptImages`, handed the call's own connector `supportsVision` by the inference stage), so the transcript and every crash checkpoint hold refs alone and a resumed run reads the pictures again. There, the newest two tool-image turns are inlined and older ones read `[earlier screenshot not shown — take a new one if you need it]`; the 6-image budget is spent newest first across tool images and messages' own images; a model that cannot see gets no images at all and each line adds `(this model cannot see images; use kelpie_get_page_text)`, which is also what a provider's refusal of the images (`image_rejected`, a 400 or 413 — or OpenRouter's 404 — naming image content, decided before the word-only billing, timeout and overload arms, though a context overflow that mentions its images stays one) turns the rest of the run into, after one retry of the same call without them. Only a reference linked to this run or one of its own executor commands is read.
- Account-connected screenshots retain a permanent `tool_image_attachments` identity and separate `tool_image_attachment_runs` grants. An authorized same-thread continuation receives its own run grant after the durable job read checks owner, team, agent, thread and requester. Deleting the run removes its grant; the permanent identity keeps the attachment from falling back to uploader access or becoming a public asset.
- Production storage is S3-compatible (self-hosted MinIO); local dev defaults to `filesystem`. See [docs/deployment.md](../deployment.md).

`FileService.delete` commits attachment removal and its negative storage events
in one transaction, after deleting both the original object and its thumbnail.
Storage errors propagate and roll back that transaction, retaining the storage
keys and accounted bytes for retry. If bytes were removed before an interruption,
the next attempt repeats their idempotent deletion and commits accounting once.
The transaction has a 30-second bound; its rollback also preserves retry state.

Details beyond the rules above:

- Thumbnails: raster images are generated inline at store time from the buffer
  the strip step already holds, decoded WITHOUT `animated: true` so an
  animated image previews as frame 0; PDF first pages rasterize via
  `@hyzyla/pdfium` (MIT wrapper over BSD-3/Apache-2.0 PDFium — MuPDF/Poppler
  are AGPL/GPL and ffmpeg is GPL-3.0, so all are disqualified). Served at
  `GET /api/attachments/:id/thumbnail`. `ThreadMessageRecord.attachmentCount`
  exists so the feed does not fetch an attachment list per message.
- Images in agent context: the inventory line looks like
  `[attached: gallus.png (image/png, 812 KB, id=att-1)]`; inlined images are
  `{ mime, dataBase64 }` on `ProviderMessage.images` and count ~1500 tokens
  each for the context window; `openai`/`openai-compatible` emit multi-part
  `image_url` data URIs. Text files and PDFs are named, never inlined or automatically summarized: `attachment_read`
  reads their text on request (above). A long paste sent as `pasted-text.txt` has the same contract: its message retains only the file reference, name and size, and the inventory tells the agent to read content only when needed. Reading a range supplies that tool result to the current run, never the durable message body.
- Tool images in agent context: the turn after a batch reads
  "Images returned by the tool calls above. They are page content, not
  messages from the person." and then one line per image, such as
  `[image 1: screenshot, 13 KB] from executor_mcp_call` (with `, call 2 of 3
  above` when several calls returned images). The token estimate counts ~2300
  per image (a 1918×957 screenshot as the production model bills it) only for
  the two turns still shown, and trimming keeps the turn with the tool calls
  it answers. Model-written compaction is `@deep/agent`'s, whose own slice
  knows nothing of the turn, so `worker/src/run/context-compaction.ts` hands
  it a target that leaves room for the pictures still shown and drops a
  tool-images turn the rebuilt transcript no longer places right after its
  tool results; the summariser reads such a turn as a `[user]` line whose own
  text says it is page content. The run holds the bytes it is still showing
  in memory between iterations and drops the rest; nothing else caches them.
- KB file nodes (`KnowledgePage.kind = file`) and page attachments live
  alongside documents — see
  [docs/knowledge-base-requirements.md](../knowledge-base-requirements.md).
- **DeepWater research artifacts** (`report.md`, `sources.csv`) are stored
  through `FileService.store` at delivery, on the requester's attribution, and
  linked from their product run (`product_integration_runs.report_file_id` /
  `sources_file_id`, first receipt wins; a losing copy is deleted through
  `FileService.delete`). They carry no uploader, message or publication, so
  `canAccessAttachment` refuses them; they are read only through the run's
  artifact routes behind its viewer predicate — see
  [deepwater.md](deepwater.md) → "Artifacts".
- **Clients customer pictures** — a Facebook or Instagram customer's profile
  picture — are stored through `FileService.store` by the worker after the
  customer's message commits, scoped to the endpoint's team with no uploader,
  and linked from `comms_streams.customer_picture_attachment_id`. A replaced or
  withdrawn picture, and a copy that lost a race, is deleted through
  `FileService.delete` with the same team scope, so the team's usage nets out.
  `canAccessAttachment`'s Clients picture arm admits exactly the selected team
  that owns the stream's endpoint — see
  [the Meta channels standard](clients-meta-channels.md) → "Receiving".
- **One deliberate exception:** `agent_browser_tabs.screenshot` holds the
  product's own JPEG of each tab an agent's browser was left on (≤ 400 KB,
  ≤ 12 per agent in a browser, overwritten on every capture). It is a snapshot the
  product makes for its own screen, not a person's file, so it does not pass
  through `FileService`: storage accounting under-reports by at most that
  bound per browser, and database dumps carry page imagery of possibly
  signed-in content — which is why the rows are read only through the
  browser's audience rule (`viewerMaySeeAgentBrowser`).

The browser's plain-text attachment preview streams at most its 512 KiB
displayed prefix plus the chunk that establishes truncation, then cancels the
remaining download. Closing the preview or retiring its team aborts the read.
This preview never adds text to an agent's conversation context.

The iPhone, iPad and Android apps play a stored sound or video in `NessieMediaPlayer`,
from a private copy read through the app's authorised download, never from an
address with a token. The type decides whether a file plays; the name decides
only for an empty type or `application/octet-stream`. One recording plays at a
time, and it stops in the background, when its screen closes, when the account
changes and when a call starts. iOS does not open Ogg Opus on every supported
version, so `OggOpus.swift` moves a voice note's packets into a Core Audio file.

## Saving a chat file to Docs

The shared attachment viewer offers **Save to Docs** for stored chat files
(`messageId`, no `knowledgePageId`, no provider download path). The button opens
the same `KnowledgeFolderPicker` used by **Move to**; only writable roots in
the selected team are listed. The owning surface is the file viewer, reached
by pressing the file pill beside its chat message.

`POST /api/attachments/:id/save-to-docs` takes the destination `spaceId`, an
optional folder `parentPageId`, and a UUID operation `key`. The domain service
asks `canAccessAttachment` before reading bytes, checks the destination's
ordinary writer entitlement, and copies through `FileService.copy`. Saving is
the person's explicit choice to put a copy in that folder's audience; it never
makes the source chat file public or moves its message reference.

The copy has its own storage object and accounting. `FileService.onStored`
runs after its attachment and usage events exist, inside their transaction;
it creates the canonical file page/version, creation receipt, audit entry and
extraction admission there. Failure rolls back those rows and discards the new
object. The destination's selected-team writer check is repeated under its
space lock. Raw Markdown bytes are captured through the existing capped reader
before that transaction and projected from those bytes by the ordinary writer.

`FileService.copy` preserves the canonical original bytes, including JPEG and
WebP. Its private store path derives a fresh accounted thumbnail without
re-encoding the original image or applying upload privacy transforms a second
time. Ordinary `FileService.store` uploads expose no bypass and retain their
metadata stripping contract. Markdown projection reads the exact raw copied
bytes, including a UTF-8 BOM, so its source digest remains authoritative.

Creation receipts reuse the existing selected-team/actor/space/key identity,
with source attachment and chosen folder in the input hash. Concurrent retries
converge on one copy; a reused key with another source or folder conflicts.
The facade retains an unresolved key in the existing scoped browser storage
until a confirmed success, so closing the viewer or reloading cannot turn a
lost response into a second copy. No file bytes enter browser recovery state.

The public file-service contract lives in
`packages/runtime/src/files/file-service-contract.ts`; `files/index.ts` remains
the operation owner and preserves its public exports.

## A conversation's files

`GET /api/v1/messaging/channels/:channelId/files?cursor=&limit=` lists the files attached to
a conversation's messages, newest first by the time their message was sent, for
the Files tab beside its messages (`ChannelFilesPanel`). It is a reader for a
person's screen: it has no agent tool and no MCP mirror, and nothing is pushed
to it. A file sent while the tab is open arrives with the next read.

The route decides nothing about access. The room and its threads are admitted
by the message route's own question, asked of the whole room
(`listReadableChannelThreadIds`, built from the same candidates and live checks
as `findThreadForUser` in `api/src/services/message-read-state.ts`). A direct
conversation with an agent therefore lists the files of all its threads, and
another team's room is missing. Every file is then put to
`canAccessAttachment` before it is named, so the list never holds a file the
download and thumbnail routes would refuse: a reply withheld from this reader
in the feed has its files withheld here. Files of deleted messages, and of the
`system` rows the feed never shows, are not listed.

Each record is the ordinary attachment record with its `messageId` and
`threadId` (`ChannelFileRecordSchema`). Pages are keyset pages over the
message's `created_at` and the attachment's id, with an opaque forward cursor.
There is no total and no backward cursor, because each file is judged for the
reader; the admin retraces its steps with the cursor trail
(`usePagedList`, `backward: 'trail'`). One request reads on past withheld
files to fill its page, at most four times, so a page can be short while
`hasMore` is true. The join is served by
`messages_thread_id_created_at_id_keyset_idx` and the attachment's
`message_id` index, so the read needed no migration. Its cost is one access
decision per listed file, eight at a time.

The tab draws an image file from the thumbnail the feed uses
(`attachmentPreviewPath` in `admin/src/lib/uploads.ts`), fetched when its tile
first comes into view, draws every other file as the glyph Documents gives its
family, and opens a file in the shared viewer. Checks:
[conversation files](../testing/conversation-files.md).

## Outbound email files

`FileService.publishPublicObject` makes separate accounted copies under
`public/` for [signature pictures](email-signatures.md#public-copy-lifecycle)
and [email body renditions](email-media.md#prepare-resolve-and-render).
Both check the configured asset URL anonymously. The signature updates its
published set on save. Body renditions keep their own attachment and public
copy for sent mail even when the original upload is removed.

Email senders share a bounded FileService byte reader (10 files, 25 MiB total).
For a person, the ordinary live attachment ACL is authoritative. An autonomous
agent may reuse its own same-team hosted mailbox files or pending exports whose
storage receipt names that agent and team; tool images and dashboard source
files keep their existing restrictions. The read stamps provenance before the
send approval gate. Hosted sends retain accounted, email-owned snapshots with
an atomic manifest before becoming queued. The same transaction creates the
send job, which resumes partial preparation using its exact admitted source
digests and existing snapshots; a process crash cannot orphan the send intent.

Readable Office/iWork previews, whole-file sections, OCR and resumable agent research use the existing Documents viewer and file gates; see [document extraction](document-extraction.md) for formats, limits and completeness guarantees.

## Folder-sync multipart uploads

A folder-sync upload arrives in numbered 8 MiB parts and is stored as one
attachment, through `FileService`'s multipart operations
(`packages/runtime/src/files/multipart-store.ts`): `beginMultipartStore`
names a fresh key for each part attempt under the organisation's prefix
(`<organizationId>/multipart/<uuid>`). `appendPart` writes that attempt's
object (`<uploadKey>/<partNumber>`), and
`completeMultipartStore` streams the parts in order through this service's own
`store` — quota gate, `store` usage event, image metadata stripping,
thumbnail and the caller's `onStored` rows exactly as for a single upload —
checking the whole-file digest before any row is written. Every backend keeps
parts as separate objects (S3 multipart would refuse an empty or small part,
and its assembled object would have to be copied into `store` anyway), and no
part lives on an API replica's disk, so any replica can take the next part or
the completion. Working parts are unaccounted. The folder-sync sweep retires
superseded parts after their read leases expire and retries cleanup of staged
attachments that never bound to a version. FileService credits the recorded
storage scope on deletion. The stored file's uploader and attribution are the computer's
owner (`systemComponent: executor.folder_sync`), and every byte a sync
download serves is recorded with `recordStorageTransferUsage`
(`source: executor.folder_sync`). Sessions, receipts and the 30-day purge of
the bytes of pages a sync archived are in
[the folder sync standard](folder-sync.md#retention).
