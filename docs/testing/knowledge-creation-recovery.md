# Document creation and move recovery

The Documents editor and folder tree remain the home and doorway. The server
contract lets their existing durable draft resolve an unknown creation outcome
without generating another page. It does not grant permission to overwrite a
later writer: recovery retains the revision and version originally submitted.

## Scoped immutable creation proof

`POST /api/knowledge-base/spaces/:spaceId/pages` accepts an optional UUID
`Idempotency-Key`. The response remains the current authorized PageRecord.
The key belongs to one organization, selected team, actor type/reference and
space. A concurrent or later identical request returns the same page; it never
repeats initial version events. Different parsed input receives
`409 KNOWLEDGE_CREATION_CONFLICT`, with `{ pageId, creation }` only after the
caller passes the current page's ordinary access and disclosure checks.

`GET /api/knowledge-base/spaces/:spaceId/page-creations/:key` returns
`{ page, creation: { key, contentHash, parentPageId, createdRevision,
createdVersionId } }` inside the ordinary API data envelope. `page` is current;
the creation fields are immutable original proof. Initial revision is zero.
Folders have null `createdVersionId`; documents have an initial version even
when their body is absent. No result is `404 KNOWLEDGE_CREATION_NOT_FOUND`.
A known result that was deleted or became missing is
`410 KNOWLEDGE_CREATION_GONE`. Receipts have no expiry, and hard deletion keeps
a tombstone. Neither response is authority to create a replacement.
Recovery GET acquires the same scoped transaction lock as POST. An in-flight
initial creation therefore settles before GET reports its committed receipt or
absence after rollback; POST's fast precheck does not acquire a second lock.

The full input fingerprint is SHA-256 of
`canonicalExecutorJson(JSON.parse(JSON.stringify(parsedCreateBody)))`.
`contentHash` uses that same parsed body after removing only `parentPageId` and
`position`. Strings, nulls, array order and supplied optional fields remain
exact; absent fields are absent. Unknown fields are removed by the existing
Create schema. The client must durably persist the key and original input
before POST and recover the receipt before applying newer words as an update
to the known page. Local storage failure cannot acknowledge that persistence.

Page, initial version, labels, disclosure, native hooks, receipt and creation
audit use one transaction. Native creation follows the canonical writer:
source-policy locks precede page and attachment claims, and the inherited space
owner is revalidated while the space is held. Caller-supplied page IDs are not
part of the API. Non-native providers that lack transactional receipts refuse
the optional key rather than pretending to support it.

## Known-page writes

Update and move retain their `If-Match` revision guards. A successful update
increments revision by one; a document update with body present creates exactly
one version, even for equal bytes. A real move increments revision by one.
Move `position` is optional: a new parent with no position appends at the highest
live sibling position plus one under the shared space tree lock. Same parent
with omitted position is a no-op after revision, ownership and required core
document guards. Explicit positions remain explicit.

Human publication accepts optional `{ expectedVersionId }` and `If-Match`.
Both are checked under the same page write lock as version writers. A stale
revision receives `409 KNOWLEDGE_PAGE_REVISION_CONFLICT`; a superseded version
receives `409 KNOWLEDGE_MUTATION_CONFLICT`. Publish does not increment revision.
Publishing an already-published exact version does not repeat native publication
hooks. A lost publish response can therefore be resolved through the existing
page read's `publishedVersionId`, without adopting a fresh revision to overwrite
someone else's draft. Shares do not confer owner-only move or publish authority.

## Verification

Run `test:workflow-recovery` through Turbo with an exclusive migrated
`DATABASE_URL`, `TZ=UTC` and the documented hosted fixture encryption ring.
The API leg includes `knowledge-creation-recovery.test.ts` and existing
knowledge route tests. It covers concurrent same-key requests, UUID casing,
lost response replay, original receipt versus newer revision, rollback after
version hook failure, permanent soft/hard deletion tombstones, selected team
and current-page authorization, exact-version publication and concurrent append
moves.
The gate additionally runs a deferred creation/GET commit-and-rollback barrier
and real native creation against an existing writer holding inherited source
policy while both reference the same attachment. Creation must wait at policy
before inserting a page or claiming attachment ownership, and both writers
must finish. Retain the package's real native/core overlap test when changing row
locks; `FOR NO KEY UPDATE` still serializes writers while permitting parent FK
key-share checks. Admin consumer and headless rendered-flow verification belong
to the integrated editor tranche; server tests alone do not complete that flow.
Missing or foreign-organization private owner references are refused before
page insertion, attachment claims or source-policy acquisition, preserving the
staged bytes. A valid owner row remains held during the creation transaction.
The locked owner read rechecks existence and organization after any policy wait;
a deterministic deletion-before-lock test refuses before writing a page.

At `b7b1b1a9d`, compilation passed 36/36 on Windows Maxis, with PostgreSQL in
the exclusive Fedora database. All seven document HTTP cases passed, including
GET/POST commit and rollback barriers, concurrent creation, immutable proof,
tombstones, current authorization, exact publication and simultaneous moves.
The knowledge gate passed 15/15 with no skips, including the real source-policy,
attachment and native/core overlap cases plus invalid/deleted owner preservation.
Source lint, whitespace and test discovery passed. The full API gate's one
unrelated approval-backlog fixture failure was corrected and its narrow gate
passed 12/12 at `773d0fdce`; see the workflow validation record for exact runs.
Admin consumer/rendered-flow verification remains pending integration.
