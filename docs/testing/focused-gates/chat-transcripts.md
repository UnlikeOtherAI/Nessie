# Chat transcript verification

Channel search uses `@nessie/admin test:e2e:channel-interface` against intercepted
HTTP reads. On iOS and Android, use a disposable channel with a root message and
a reply in a second conversation. Search for the root, select it and delay its
message read. Replace the query with a word from the reply. Release the first
read and check that the search stays open. Fail the second search once, retry
it and open the reply. Confirm the right conversation, parent and highlighted
reply. Repeat the delayed selection with Back and check that it stays closed.

Channel first-history rendering uses admin `test:chat-virtualization` (unit),
`test:ui:channel-history` (local rendering), and local headless
`test:e2e:channel-history-loading`. Run the first two through Turbo with
`--filter=@nessie/admin`. The browser gate covers 55 delayed initial messages,
newest-message positioning and cached Back/Forward at desktop/phone widths;
see [Channels menu loading](../channel-menu-loading.md). It uses a controlled HTTP
boundary and needs no database or native build. UI tasks never run in CI.

Saving a chat file to a selected Docs folder uses `test:chat-attachment-docs`
through Turbo on `@nessie/api` and `@nessie/runtime`, with an exclusive migrated `DATABASE_URL`, UTC
and the hosted test encryption ring. The local headless
`@nessie/admin test:e2e:attachment-docs` checks the shared viewer/folder-picker
flow; see [received file viewers](../attachment-viewer.md).

Chat attachment inventories, bounded text reads, PDF extraction and attachment
privacy use `test:chat-attachments` through Turbo on `@nessie/worker`, with an
exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring.
It includes a 4,000-line pasted file, Unicode ranges, stream closure, prompt
inventories without text/PDF bytes, and real attachment access checks.
Rebuild the worker after this gate; see [file storage](../../standards/file-storage.md).

Received chat, mail and Clients file pills share the local headless
`@nessie/admin test:e2e:attachment-viewer` journey for touch activation, inert
text/code, PDF zoom, stable long-document scrolling in Docs and attachments,
and header downloads; see [received file viewers](../attachment-viewer.md).
Document Share link and nested folder uploads use `test:document-link-share` and local `test:e2e:document-folder-upload`; see [mobile document actions](../mobile-document-actions.md). Admin preview units use `test:chat-attachments`; existing transfer controls and
preview lifetimes use local-only `test:ui:chat-attachments` through Turbo.

`@nessie/admin` uses `test:chat-virtualization` through Turbo for stable row and
scroll ownership contracts. Run the local-only `test:ui:chat-virtualization` and
headless `test:e2e:chat-virtualization` for measured scrolling, focus, streaming,
reset, long histories and first-message mail arrival. For a scoped mail/date
follow-up, run `node admin/e2e/chat-virtualization/scope-run.mjs`; its
`--date-focus` mode checks SVG ownership, same/earlier-day prepends and focus
scope reset. See
[chat virtualization](../../standards/chat-virtualization.md).

Exact agent-authored scheduled messages: `test:scheduled-messages` on
`@nessie/worker`, with an exclusive migrated `DATABASE_URL` and `TZ=UTC`.
Covers saved content, required recipient timezone/offset, DST, intrinsic tool
availability, ownership and fire-time admission, transaction recovery and the
message publishing outbox; no browser or native build is involved.
