# T14 file transport and remaining admission

Status: source implementation only. No live file capability is advertised. The
executor owns original file operations and bytes; the private API owns the
selected-team route and calls the signed broker. The broker is unbound in this
base, so requests return 503 before reading bytes. See the
[public contract](../../../executor/docs/t3-session-files.md).

The UI home is the shared session screen's composer, queue editor, question
attachment controls and generated file/image viewer. The UI tranche owns those
entry points and native export. This source adds their canonical operation and
resource path; it does not claim connected controls or visual verification.

## Canonical operations for UI, WebMCP and MCP

Every surface calls `@nessie/executor-manage` `callSessionFiles` or
`transferSessionFile`. No tool may bypass them with a path reader, construct
`FileAccess`, fetch an arbitrary URL or store a second server copy of the blob.

| Operation | Input/result | Authority and recovery |
| --- | --- | --- |
| `attachments.createUploadUrl` | Finite original descriptor and original result; retained `commandId` | Owner control and destination upload grant; broker receipt replays the same issuance. |
| Raw resource `PUT` | Opaque resource ID, octet-stream body, finite upload outcome | Uploader/source/expiry checked throughout bytes; original length/hash; identical retry versus conflict. |
| `attachments.delete` | Finite original pending attachment descriptor | Same uploader/destination; claimed attachments cannot be removed through this operation. |
| Claim | Existing message/queue/question command and attachment arrays | Original `ThreadMessageIntake` owns dispatch/replay; every attachment requires exact authority before claim. No separate tool operation. |
| `assets.createUrl` | Finite original resource/result; metadata retained, URL remapped to an authenticated handle | Current read plus exact attachment/item/workspace grant; credentialed source-control media unavailable. |
| Resource `GET`/`HEAD` | Opaque handle, optional Range/If-Range, binary status/headers/body | Current read, signed epoch/generation and expiry/revocation throughout streaming; cancellation closes the descriptor. |
| Native export | Same authenticated download into the existing shell export capability | No native bearer URL/path bridge; existing 64 MiB ceiling and unsupported-shell behavior apply. UI hookup/device proof pending. |

Internal/external tools preserve effective human authority and original source
identity. Parsing uses original Effect descriptor schemas. Operations use
`POST /api/executors/:executorId/coding-sessions/:sessionId/files/operations`.
Resources use `PUT|GET|HEAD` on the same prefix plus `/resources/:resourceId`.
Resource IDs are opaque 32–256 character tokens; path/URL queries are refused.
Asset handles may have a relative filename/dependency suffix, retaining the
original scoped HTML resource flow. Fastify decodes it once; the broker encodes
its segments once before calling the original asset resolver. Traversal, drive,
absolute and backslash suffixes are refused; the suffix never widens its handle.
Tool results remain finite metadata and handles, never giant base64.

## Signed broker dependency

`SessionFilesTransport` is the T08/T09 seam. `call` takes the canonical actor,
exact `SessionFileTarget`, correlated operation and cancellation signal.
`transfer` adds the purpose-bound resource ID, method, range headers and optional
`AsyncIterable<Uint8Array>` body. It verifies original codecs, receipts, source,
actor, epoch and generation at the actual executor boundary. It remaps original
URLs to `sessionFileResourcePath`, retains metadata and streams bounded chunks.
A successful callback is not this proof.

Private resolution preserves original environment/thread IDs and the host UUID
independently. It uses existing session authority and refuses unavailable,
conflicting or deleted sources; every byte boundary rechecks that mapping and
authority. This predicate cannot replace T03C original-human continuity or native
resource proof. There is no current-owner backfill, native identity collapse,
local UOA profile or membership store.

Bytes remain on the executor; these routes do not use server blob storage. A
future explicitly requested save to Nessie Docs must use `FileService` with its
ordinary accounting/access checks.

## Qualification and integration

See [focused gates](../../testing/focused-gates/t3-sessions.md#session-files-t14).
Only bounded source-manifest composition, Node syntax and diff checks ran. No
install, compiler, Turbo/test suite, database, server, browser, native build or
provider ran. A serial qualification window has been requested.

Shared hunks: public file-layer export, authored inputs, patch-family order and
test task; private dependency/test scripts, Turbo task, executor-manage barrel,
route dependency and production registration. The existing locked Effect 4.1.2
resolution is reused. Parent owns integration, conflicts and gitlink advancement;
this tranche does not advance the executor pin.
