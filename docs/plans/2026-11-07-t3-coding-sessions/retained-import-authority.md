# Prospective retained import: enrollment and live read authority

This is a product delegation to export, read and publish an explicitly selected
source. It proves neither original authorship nor original-copy provenance.
`legacyCopyProvenance` remains `not_attested_by_original_source`. The historical
`RetainedOriginalOwnerPort` still refuses absent original-human evidence; its
preflight and negative fixtures remain intact.

## Actual trust path

The protected source owner produces a candidate Ed25519 public key and a local
possession proof after its source-owner ceremony. Daemon offer intake is only
discovery. A current exact UOA subject/team requests enrollment from an offer ID,
reviews that exact source and key fingerprint, and completes UOA action
verification bound to the immutable enrollment digest. The approve service
performs this UOA request itself. It rejects agent credentials, non-user actors,
missing UOA linkage, missing local proof, expiry, revoked or changed bindings.
There is no `humanConfirmed`, approval callback or caller-provided consumption key.

The server stores public product issuer metadata and stable UOA references, not
profiles, factors, roles or membership copies. The private native key remains
with the physical worker's protected signer. This explicit human-approved key
enrollment is the trust anchor; a signature is not remote binary attestation.
Replacement enrollment revokes prior approved delegations for that same
recipient/source. Revocation permanently cascades to grants and finite leases.

A request derives the source tuple from that enrollment. Whole-source import
allocates a new product capture generation; selected-thread import requires the
current admitted generation and fails if none exists. A new generation is not a
ready-state claim: the original importer must materialize it. The native approval signs the complete challenge
and online receipt. Consumption also needs a server-issued one-use nonce and
an enrolled-key-signed live native transition. The backend verifies and consumes
both within the same transaction as grant activation. A daemon signature only
authenticates transport; it cannot manufacture native consent or liveness.

V1 enrollment/consent/grant lifetimes are at most five minutes; a grant cannot
outlive its enrollment. Read leases expire within 60 seconds and never extend
their deadline. A signed native recheck consumes another exact nonce before the
lease is usable. A signed native revoke or explicit recipient revoke closes it.
Issuer death, source replacement and native revocation prevent another live
proof; existing remote admission expires within its fixed deadline. No online
receipt persistence extends the native lifetime.

## Canonical actions and tool boundaries

All endpoints below use `/api/retained-t3-import`. Responses use the ordinary API
data envelope and `Cache-Control: no-store` on sensitive reads. All operations are
finite. UI and tools share these services; tools must not implement bypasses.

| Operation | HTTP suffix / input | Canonical export in `@nessie/executor-manage` | Result / retry |
| --- | --- | --- | --- |
| Discover issuer proposals | `GET /issuers?executorId=` | `discoverRetainedImportIssuers(db,actor,executorId)` | `RetainedIssuerDiscoverySchema`; current selected-team executor access, no enrollment inferred. |
| Request review | `POST /issuer-enrollments`, `{offerId,requestId}` | `createRetainedIssuerEnrollment(db,actor,input)` | `RetainedIssuerReviewSchema`; same request/source/key reconciles, conflicting reuse refuses. |
| Read review/status | `GET /issuer-enrollments/:enrollmentId` | `readRetainedIssuerEnrollment(db,actor,id)` | Same exact recipient; pending-local, pending-human, active, revoked or expired. |
| Revoke issuer | `DELETE /issuer-enrollments/:enrollmentId` | `revokeRetainedIssuerEnrollment(db,actor,id)` | Idempotent permanent withdrawal, same recipient only. |
| Start human step-up | `POST /issuer-enrollments/:id/verification` | `startRetainedIssuerVerification` | Existing `ExecutorVerificationChallengeSchema`: challengeId, expiresAt, twoFactorRequired. **Human-only; no tool.** |
| Affirmative enrollment | `POST /issuer-enrollments/:id/approve` | `approveRetainedIssuerEnrollment` | Exact keyId, delegation `prospective-source-issuer`, and `ExecutorSsoVerificationSchema`. **Human-only; no tool.** |
| Request import | `POST /challenges`, `RetainedImportChallengeInputSchema` | `createRetainedImportChallenge(db,actor,input)` | Full native challenge; `grantId = challengeId`; same request reconciles exactly. |
| List/read import status | `GET /grants?executorId=` or `/grants/:grantId` | `listRetainedImportGrants` / `readRetainedImportGrant` | `RetainedImportGrantReviewSchema[]` / same scalar; no lease tokens. |
| Revoke import | `DELETE /grants/:grantId` | `revokeRetainedImportGrant` | Same recipient; idempotent `{grantId,status:'revoked'}`. |
| Issue finite lease | `POST /leases`, `RetainedImportLeaseInputSchema` | `createRetainedImportReadLease` | New finite descriptor each call, token stored hashed; creation alone is not a native live check. |

Import request input is only requestId, issuerEnrollmentId, selection,
acceptedBaseline and grantExpiresAtMs. People never type physical keys or invent
capture generations. Selection is whole_source or ordered, unique original
threadIds/projectIds (at most 64 of each, each at most 256 UTF-8 bytes for native
review). Larger explicit selections refuse without truncation. Whole-source
capture keeps the complete original catalog. Partial transcript reads refuse
unproven inherited closure. Original IDs, order and grouping remain unchanged.

The shared Computer Sessions source list owns the review doorway, using existing
computer/environment labels and current UOA profile/team display. The source
contract has no independently attested human-readable source name; do not invent
one or treat a friendly label as identity. The native tray owns local OS
affirmation. Neither semantic tools nor generic page automation may approve
enrollment, obtain/submit UOA codes, or perform the local source-owner ceremony.

Signed `POST /api/executor-daemon/retained-import` reuses daemon signature type
`retained_import`. Operations: `issuer.offer`, `issuer.pending`, `issuer.proof`,
`verification.issue`, `consent.commit`, `lease.check`, `consent.withdraw`.
`issuer.pending` returns exact pending enrollment/import challenges for that
machine. Offer/proof reporting never approves enrollment. Nonces bind operation,
grant and optional lease; exact proof replay reconciles, altered replay refuses.
Wire schemas live in the public protocol's `retained-import{,-issuer}.ts`.

## Backend consumers and first-insert isolation

`ownership/import-read-grant.ts` exports `consumeRetainedT3ReadGrant(tx,
{grantId,executorId,environmentId,physicalRootKey,captureGeneration,
scope:'whole_source'|'exact_thread',threadId?},actor)`. It requires the current
recipient, generation and a native-checked capture/read lease. It returns
grantId/generation/subject/org/team/user/selectionKey/basis/provenance,
grantExpiresAt, leaseExpiresAt and expiresAt (the minimum current deadline).

`ownership/import-resolution.ts` exports `resolveRetainedT3ReadGrants(db,actor,
{executorId,environmentId,threadId?,projectId?})`; projectId is the **original T3**
project ID. It does not invent a Nessie workspace/resource association. Root
exports also include `retainedImportSessionAccessWhere` from
`ownership/import-session-access.ts`. The current grant is included in the final
source-row query, including permanent withdrawal and issuer state.

`ownership/import-publication.ts` exports `consumeT3CatalogPublication(tx,
{grantId,executorId,environmentId,physicalRootKey,captureGeneration,selectionKey,
threadIds,purpose:'catalog-publish'},actor)`. Only a native-checked **publish**
lease qualifies. It returns selectionScope, expiresAt and, for an explicit
selection, expectedThreadCount and selectedThreadIds (bounded at 64). Completion
must verify durable distinct entries cover that exact set; only whole_source
may certify root completeness. The caller keeps the transaction open through
publication and checks the returned deadline before final commit.

`consumeT3CatalogCaptureTransition` has the same input/result and requires a
whole_source selection plus every current issuer/human/native publish check.
It deliberately permits a new target generation before root admission. T07 may
call it only for page zero/entry zero or empty completion, under its root lock,
then CAS the root generation and call the strict publication consumer again
before mapping/page writes. The migration revokes **pending and active** grants
whose generation differs; restoring an old root generation cannot revive them.
The ordinary read and publication consumers require the exact current root
generation independently of that permanent SQL fence.

`admitRetainedT3SessionMapping` writes the initial HostSession with immutable
importGrantId and an ownerKey derived from product grant/source identity, never
the current pairing owner. `sessionGrantWhere` excludes imports from old native
reads/control/realtime before any source relation can be inserted. A different
recipient's independent native-approved same-source grant can reuse the same
app identity without changing first-import provenance. Ordinary native shares
or machine administration do not supply that grant.

Consumers lock executor advisory then grant FOR SHARE. No credential-family
lock is taken. `prepareRetainedImportGrantActor(db,humanAuthority,{executorId,
grantId})` refreshes the saved exact subject using the canonical factory; call it
only after authenticating the enclosing daemon request. UOA transport failures
propagate. Scope/withdrawal failures use `SCOPE_ENTITLEMENT_DENIED`; offline,
missing finite lease and temporarily unavailable source use
`RETAINED_IMPORT_UNAVAILABLE`, not a false revocation classification.

## Local composition, migration and verification

Public `withRetainedImportLocally` holds the real source/native lease through
the whole callback. Its context provides the real source, exact issued recheck,
captureGeneration, active grant status and authority(serverLeaseDescriptor).
That authority implements prospective read, catalog read and distinct catalog
publication scopes. Use `RetainedCapturePorts.importRead`; the original-owner
port remains historical only. The callback must encompass the actual graph
operation/stream. It cannot lend native execution/control authority or return a
ready graph after the native lease has been revoked at exit.

Migration `20261108009000_t3_prospective_import_grants` adds product issuer,
grant, offer, nonce and lease records plus the immutable session marker. SQL
fences preserve one-use consumption and permanent revocation across key,
subject/team/org, executor and capture-generation changes. No data is backfilled
as historically owned. Parent owns schema/config integration and the executor
gitlink; this worker does not advance it.

Authored fixtures cover real signature/domain/tuple rejection, exact retries,
nonce-consumption races, immutable keys and subject replacement/restoration.
Previous original-owner negative/race fixtures are preserved. Only bounded Node
builtin syntax parsing and Git whitespace checks ran on Maxis. No install,
compiler, Prisma generation/migration execution, Turbo, test suite, server,
browser or native process ran. Tests are **authored, unrun**. Parent-integrated
qualification must exercise actual tray enrollment, UOA step-up, native online
consume/revoke, source replacement, first-insert isolation and broker/catalog
read flows. The tray-to-runtime callback registration and protected signer must
be integrated before any positive import or manual-journey claim.
# Operation-bound catalog issuance

`ownership/import-operation-leases.ts` exports
`consumeT3OperationCatalogLeases(tx, opaqueAdmission)` from executor-manage. It
consumes T08's registered `consumeT3OperationReadGrantLedger` directly; callers
cannot pass a structural actor, source binding or grant list. The broker calls it
after the canonical relay exists and after its operation/policy prelocks, before
publishing the signed offer. Each returned `RetainedImportLease` has purpose
`catalog`, the exact consumed grant/generation/root/capture/selection, and an
immutable `operationBinding`:

```ts
{ requestDigest: string, relayRequestDigest: `hmac-sha256:${string}`,
  correlationId: string,
  scope: { kind: 'environment' } | { kind: 'thread', threadId: string } }
```

The first digest is T08's canonical original-operation digest. The second is the
actual relay's keyed spool digest. The issuer compares the protected relay
authority wrapper `{version:1, credential:captureT3OperationReference(admission),
initiation:admission.initiation}` and exact epoch/runtime. T07 stores descriptors
inside the existing encrypted request spool. Same-operation retry reuses those
descriptors verbatim; it does not mint new ones or extend their deadline. Each
deadline is the minimum of 60 seconds, current human/grant/read-scope admission
and relay expiry. Multi-grant support must retain separate scopes; it cannot
borrow the tray recipient's consent or union authority implicitly.

Both `verification.issue` and `lease.check` require the persisted operation
binding for an operation lease. The immutable verification row binds its nonce
to that lease; the existing native signature therefore authenticates that
server-selected operation without adding a native signing opcode. Rechecks
validate live relay state, the negative-only T08 reference-status reader, the
current human/grant/root, exact native consent and fixed expiry. Source checks
never acquire credential-family/policy locks; T08 and the broker independently
consume actual authority in their canonical lock order.
Signed lease checks hold the grant row for share under the executor lock until
commit, fencing concurrent revocation and capture-generation cascades without
taking a credential-family lock. The agreed T08 ledger returns an ISO outer
expiry and `Date` source-grant expiries; its status input is protected JSON
(`unknown`), never an asserted admission.

Migration
`20261108009001_t3_operation_import_leases` adds only immutable product lease
metadata. It leaves committed 09000 intact and inherits its all-fields fence.

`consent.commit` now returns `RetainedImportActivationSchema`, containing the
existing grant result plus `bootstrapLeases`. These are issued in the same
transaction only after genuine enrolled native consumption and refreshed UOA
admission. Whole-source activation receives capture/publication; thread-only
activation receives read/publication. Commit reconciliation may replace opaque
bootstrap tokens but cannot extend consumedAt + 60 seconds or the initial native
proof deadline. The held callback performs signed verification of both before
exposing `local.bootstrapAuthority('capture'|'publish')`. A scoped read bootstrap
does not read source rows or prove shared-history closure.

No new HTTP or tool transport is added. These machine-only descriptors are carried
by the existing signed retained-import and lane operations; affirmative UOA and
OS-owner approval remain human-only. Tests for forged admissions, operation and
epoch substitution, immutable binding and late native replies are authored under
`test:retained-t3-owner`; original historical-owner refusal fixtures remain.
SOURCE/TINY validation parses syntax only. Full compiler, database race fixtures,
native consent and the UI → native → capture → publication → lane read journey
remain unrun until parent-integrated qualification.
