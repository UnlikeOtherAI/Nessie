# Public MCP catalog

The discovery and curation authority is the public
[UnlikeOtherAI/nessie-mcp-catalog repository](https://github.com/UnlikeOtherAI/nessie-mcp-catalog).
Its README explains the collection's purpose, selected sources, attribution and
contribution workflow. Public PRs own source selection, identity corrections,
editorial metadata, approval evidence and Nessie authorship claims. Nessie keeps
the operational projection in its existing `McpCatalogEntry` table, alongside
the existing accounts and local administration decisions.

The first complete publication contains 43,042 canonical components from the
official MCP Registry, punkpeye/awesome-mcp-servers, wong2/awesome-mcp-servers,
punkpeye/awesome-remote-mcp-servers, jaw9c/awesome-remote-mcp-servers and
TensorBlock/awesome-mcp-servers. The source repository retains sanitized inputs,
pinned revisions, licenses, normalized observations and unresolved candidates.
Stars guide source selection; they confer no endorsement. These counts are an
initial measured snapshot, not a permanently fixed catalog size.

## Homes and doorways

Members use Apps (`/admin/apps`), its existing cards and app detail pages.
The existing compact trust slot carries approval/authorship; the same shared
badge appears in the detail hero. A current approval adds its test/expiry dates,
limitations and a link to review evidence. A catalog entry without current
approval says so on its detail page. No extra curator screen is added.

Library and personal-assistant discovery query the same authorized projection.
`GET /api/v1/integrations/mcp/library?search=...` makes no upstream Registry request.
`curatedOnly=true` selects current Nessie approvals. Search results include the
stable operational `catalogEntryId`; selection uses
`POST /api/v1/integrations/mcp/library/import { catalogEntryId }` and resolves it server-side.
It reuses the global row, retaining its provenance and current endorsement.
Unknown fields, including caller-supplied endorsement flags, are refused.
Explicit pasted-URL discovery and private/custom creation remain available.

Source maintenance lives in the public repository's README and PRs. Runtime
refresh controls are deliberately machine-only: the existing `sync:registry`
CLI, `POST /api/v1/integrations/admin/mcp-registry/sync {}` and
`GET /api/v1/integrations/admin/mcp-registry/sync-status`. Both global API controls require
platform super-admin authority; organization administration does not grant it.

## Publication and transport admission

`src/wire.ts` and generated v1 JSON schemas in the public repository define the
wire. The consumer mirrors their strict objects and retains publisher fixtures
in `packages/mcp-manage/test/fixtures/owned-catalog/` to check compatibility.
The manifest names a complete artifact, sequence, count, digest and source
snapshots. The consumer checks the entire artifact, unique IDs, declared source
references and every material digest before projection writes.

The default manifest is
`https://raw.githubusercontent.com/UnlikeOtherAI/nessie-mcp-catalog/main/dist/manifest.json`.
`NESSIE_MCP_CATALOG_URL` may name another credential-free public GitHub
`<owner>/<repo>/<ref>/dist/manifest.json`; v1 refs cannot contain slashes.
Both artifact files are fetched at one resolved immutable commit. Reads use
the pinned transport, a 20-second request deadline, a 256-KiB metadata/manifest
limit and an 80-MiB decoded artifact limit, with at most 100,000 components.
The commit-list API resolves the ref without downloading a full commit diff.

Endorsement requires the official repository name and immutable GitHub numeric
repository ID `1417714962`. A fork or replacement repository cannot confer it
by copying the publisher string. Custom feeds can provide community discovery;
effective approval and authorship are false.

Nessie projects supported concrete HTTPS HTTP/SSE remotes. Package-only records
remain publicly discoverable in the source repository; this change does not
introduce executable package installation. Unsupported templates and API-key
declarations without a header are excluded from connection offers. Unknown auth
stays undeclared: the existing read-only connection probe learns requirements,
and the UI/assistant do not claim that an undeclared method needs no sign-in.

Discovery admission reuses the dialer's structural local/private hostname and
literal-IP rules. It does not contact the roughly 19,450 advertised origins in
the initial snapshot. Every connection still resolves DNS and pins the vetted
addresses through the existing SSRF transport boundary. Importing a listing is
neither a connection test nor a security review.

## Reconciliation and recovery

Migration `20261013190000_owned_mcp_catalog` is in the existing deploy drain
manifest. A measured read using the previous generated Prisma client failed on
the new `nessie_catalog` enum value, so old API and worker replicas must stop
before migration and new ingestion. Additive columns do not make that reader
compatible. Rollback retains a catalog-aware client and uses a new publication;
an old binary cannot serve already adopted rows.

The API, worker and CLI call `syncOwnedCatalog`. The worker attempts an initial
due refresh at startup, then checks every 30 minutes (the existing
`NESSIE_REGISTRY_SYNC_SWEEP_MS` controls that tick). A complete successful
application advances the six-hour freshness watermark. Failed/contended runs
do not; abandoned attempt rows cannot block a future attempt. The retired
partial-page CLI/API options and interval/stale-run overrides are removed.

All projection writes and the successful watermark use one Prisma transaction
client under `pg_try_advisory_xact_lock(hashtextextended('mcp-registry-sync',0))`.
The stable key also excludes old session-lock workers during rolling deployment.
This differs from the retired transaction wrapper: that wrapper ran its body
through an outer Prisma client after its lock transaction expired. Here loss or
the 15-minute deadline rolls back the actual writes, and an orphan callback has
no usable transaction client. Acquisition is nonblocking. New rows are batched
in groups of 250; a write failure retains the whole previous projection.

Lower sequences and same-sequence/different-digest publications are refused.
Reapplying a publication preserves local edits. Existing rows are adopted only
by exact Registry namespace or an explicit migrated curation key; endpoint and
display-name similarity are never identity. Organization/private rows are not
adopted. IDs, names, slugs, accounts, locks and moderation decisions survive.

Explicit field ownership includes empty overrides. A database trigger records
same-publication edits and invalidates approval on connection material changes.
Mapped values retained in public-safe evidence let later publications identify
unchanged feed-owned fields. Legacy adoption conservatively preserves existing
values. Seeds insert fixed IDs without taking an occupied global public name;
they never adopt another identity by name. Updates are fenced to unadopted,
ownerless, instance-global rows at write time, so concurrent adoption retains
catalog authority. A missing canonical DeepCRM entry is not linked to a product.
When material would change, the importer locks
the parent row and recounts instances; its FK lock excludes concurrent account
creation while checking. Existing accounts freeze inherited transport/auth
material, so source updates cannot repoint their credentials.

Explicit deprecation/withdrawal prevents new connections in both presentation
and the generic server gate. Existing accounts retain their management surface.
Unsupported/admission-refused offers lose approval and become unavailable.
An absent component is retired only after two complete publications at least
24 hours apart; failed publications never count as absence. Nothing deletes
account records to reconcile the catalog.
The detail contract separately exposes availability for new connections, so
returning users retain Accounts management without a misleading add-account
button or a new-connection dialog from an old link.
Reconnect and retry doorways open Accounts and recover the selected existing
account, including an expired account on a withdrawn entry.

## Independent endorsement facts

`nessieApproved` and `madeByNessie` are separate booleans, initially false for
all imported components. Legacy publisher confirmation remains a different fact.
Approval requires passed compatibility, harmless functional, auth-scope and
security review evidence, exact material digest, tested remote IDs, dated
results, a reviewing decision, and stated limitations. The digest covers all
identity/remote/package material; the chosen remote must additionally be in
`testedRemoteIds`, with known auth. Local conflicting material cannot inherit it.
Read-time expiry prevents a stale flag between refreshes: remote reviews last
at most 30 days, package-only reviews at most 90 days.
The badge and review object share one read-time result, including at expiry.

Instance-local app curation remains available through its existing Edit dialog.
Its classification is separate from public repository evidence: it cannot set
the public approval/authorship flags or substitute for their badges. The owned
importer respects the local curated-field mask, including same-value saves,
and changed projected content revokes local review/endorsement evidence and
increments the curation revision to fence saved candidates.

Authorship must identify the precise component, repository revision and public
review evidence. It does not imply approval, and approval does not imply
authorship. Public refresh automation cannot edit curation or review policy.
The source repository's [approval policy](https://github.com/UnlikeOtherAI/nessie-mcp-catalog/blob/main/docs/approval-policy.md)
is the review procedure. No synthetic fixture or popularity ranking is promoted
into a production approval.

## Verification

Export a dedicated migrated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption
ring, then run `pnpm exec turbo run test:owned-catalog --filter=@nessie/runtime
--filter=@nessie/mcp-manage --filter=@nessie/worker --filter=@nessie/api --concurrency=2`.
The PostgreSQL journey covers identity preservation, explicit empty overrides,
material invalidation, atomic rollback, rollback/equivocation rejection and a
real peer session holding the rolling-deploy lock. Source parsing/provenance,
repository trust, byte bounds, expiry and variant coverage have focused tests.

Run `pnpm --filter @nessie/admin test:e2e:owned-catalog` locally and headless,
after building admin workspace dependencies through Turbo (not an admin bundle).
`AGENT_STORE_SHOTS_DIR` selects a durable artifact directory. The real shared
card/detail components cover the four flag combinations, publisher-only
confirmation, expiry, withdrawal, existing-account management and explicit
connection review at desktop/phone sizes. This UI journey never runs in CI.
Phone screenshots cover all seven locales.

Measured consumer verification on Maxis used isolated migrated PostgreSQL on
Fedora: publication 2 (43,058 components) projected 27,280 remote entries, and
an exact-publication retry changed no entries. Public refresh publication 3
passed both validators and automatically merged the preserved refresh PR.
All actual imported approval/authorship flags remained false. The local
headless screenshots and boolean-positive responses are synthetic UI evidence.
The available Astra reviewer substituted for the UI skill’s unavailable Opus
model; its trust distinction, withdrawal wording and locale recommendations
were applied. Unrelated fixture capability-count inconsistencies were not
changed because they predate this source integration.
