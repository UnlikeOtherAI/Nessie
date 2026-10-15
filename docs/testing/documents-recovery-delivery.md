# Documents recovery delivery contract

This server tranche starts at first-batch checkpoint `826ba8af8507afc605962dce9140680ef5aaf675`.
It combines N51 attachment ownership, N61 atomic core updates, N63 native source
lock ordering, N60/N62/N68 receipt/CAS contracts and bounded N02 document-stream
recovery. Historical donor test results do
not establish acceptance of this newly assembled tree. Runtime gates remain
unrun pending integration review and resource allocation.

## API and schema dependency note for the Admin consumer

- Native `POST /api/knowledge-base/spaces/:spaceId/pages` accepts an optional UUID
  `Idempotency-Key`, preserving the normal PageRecord response. The receipt is
  atomic with the page, initial version and hooks.
- `GET /api/knowledge-base/spaces/:spaceId/page-creations/:key` waits for the
  original write and returns `{page,creation:{key,contentHash,parentPageId,
  createdRevision,createdVersionId}}` under current actor/team/space/page access.
  Original proof remains immutable. A missing receipt is 404; retained deleted
  page proof is 410; changed exact input on key replay is 409 after authorization.
- Apply immutable migration `20261014224000_knowledge_page_creation_receipts`
  and generate Prisma before compiling or running the focused database gate.
  It adds only the receipt model/relation; no identity migration is included.
- A location-only retry uses the existing move endpoint with `If-Match` and
  omitted `position`: append under the tree lock, or same-parent no-op after
  revision checks. Explicit reorder keeps its existing meaning.
- Human publication still requires the current-main strict
  `{expectedVersionId: UUID}` body. Optional `If-Match` adds revision CAS; exact
  version admission and idempotent same-version publication remain. Existing
  actor attribution, provenance, body-sharing grants and public readers remain.

The real shared editor and standalone window must persist the original UUID and
exact submitted body before sending, resolve an unknown outcome through the
receipt, retain newer typing and the original revision/version, and never treat
a current GET as permission to overwrite a different writer. Draft cleanup and
closing must belong to the exact mounted editor and submitted words. Pending
move/publication commands preserve their own baseline and require an explicit
retry. Platform Skills uses the shared editor but its separate provider contract;
native reload receipts must not be invented for that provider. Preserve current
publication-menu expectedVersionId and published-body sharing controls.

## Locking and focused gate

Native writers acquire source policy locks before page and attachment locks.
Core updates lock the union of every mapped owner before any page; attachment
claims use sorted row locks shared with chat claims. The public native page-lock
helper retains SHARE serialization for existing source readers. Its write arm
uses policy-before-page ordering for published-body grant writes, preserving
their serialization against native version/publication writers.

The focused Turbo task is `test:documents-recovery` on API and knowledge, with
normal `^build`, exported exclusive migrated `DATABASE_URL`, UTC and the hosted
fixture encryption ring. It includes receipt/append/CAS/attachment and real
core/native overlap scenarios. The same task includes strict exact publication
after receipt replay, original publication attribution, existing published-body
grant HTTP admission, the reconciled source-reader/write lock protocol and
original-proof/TTL/EOF recovery through the real HTTP/client parser. A
document-specific organization gate asks canonical live authority before page
access using the connection's original assertion and selected team. User/thread
replay and their admission remain unchanged. Denial or authority outage ends
the old document lane so existing reconnect/REST catch-up can recover without
a later event.
No runtime, compiler, database or browser operation was performed to assemble
this source checkpoint. Parent integration owns combined verification and PRs.
