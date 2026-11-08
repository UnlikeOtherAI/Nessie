# Session composition decisions, 8 November

Status: assigned implementation contracts, not qualified runtime bindings.
The parallel source checkpoints must now compose into one usable path. Missing
historical evidence must remain explicit; it must not become invented proof or
an indefinite requirement that existing T3 data can never satisfy.

## Retained import authority

The pinned T3 database does not bind every historical thread to an authenticated
human. Introduce a separate **prospective retained import grant**. It authorizes
reading and publishing explicitly selected local history from now on; it makes
no claim about past authorship, original ownership or original-copy attestation.
Keep any proven historical continuity pathway distinct.

Creating this product grant requires both current canonical UOA admission and
an explicit source-owner action through the executor's protected local management
boundary. Computer administration, a path, current login, pairing ownership,
or the server request alone cannot supply source-owner consent. The local action
must bind a finite challenge to the exact held source identity, executor,
environment, selected threads or explicit whole-source scope, recipient stable
subject/team, purpose, generation, expiry and accepted baseline. Replayed,
expired, substituted or revoked challenges fail. The source-owner action grants
read/import only, never execution, secret use or native writer takeover.

For existing V2 copies, the action explicitly accepts an unattested historical
baseline. Persist that provenance as unattested. A first digest proves only
subsequent consistency; do not relabel it as original-copy evidence. Recheck
local resource identity and current UOA/product grant before capture, publication
and reads. Current source-owner access must itself have a real native producer.
If that producer is absent, implement it in the protected local management path;
do not replace it with an arbitrary callback or success boolean.

The retained-owner worker owns this grant's production model, source-local
consent flow and lease. The physical producer supplies
`machineT3Sources(executorId).recognize(exactIssuedRecheck)` and its exact live
binding. Model the two authorization bases explicitly; do not make an import
grant implement a misleading claim of proven original ownership. Current
selected-team entitlement and independent per-thread sharing remain mandatory.

## Single owners and composition seams

| Owner | Required seam |
| --- | --- |
| Retained owner | Actual prospective import/read and publish-purpose grant consumption, physical recognition and current entitled thread selection. |
| Catalog publication/broker | Durable ordered catalog publication and canonical finite/stream/resource dispatch through the executor lane; original receipt reconciliation. |
| Environment authority | Durable one-use credentials, cryptographic proof verification, directory/connect and exact-thread admission/renewal. |
| Gateway | Adapt the preceding producers to `T3GatewayIngress` and `T3GatewayBinding`; preserve original raw HTTP and Effect RPC. |
| Catalog/read service | `createRetainedCatalogService` and `retainedCatalogSlots`; full generation fencing after outer producers finish. |
| Catalog UI | `listExecutorSessionCatalog` and `/api/executor-sessions/catalog`; source sections, cursors, native completeness and existing detail UUID routes. |
| Compatible client | Browser-safe original selectors, reducers and history controllers in a dedicated generated client entry; account/connection cleanup and bootstrap. |
| Runtime | One admitted engine graph and actual ProviderHost/turn/resource adapters, not just required-port declarations. |
| Custody | Protected native process/PTY/effect creation and lifetime clearance; candidate reconciled with installed security source before release. |
| MCP | Named operation codec inventory, internal/external bindings and explicit read/execute scope issuance/consent. |
| WebMCP | Current-page bindings to the same catalog and operation facades, with navigation retirement and secret-reference handling. |

The browser entry must expose the pinned mobile `buildThreadListV2Items`,
`buildThreadListV2ListItems`, `buildArchivedThreadGroups`, and required original
projection/history/thread state machinery. It must not import the Node engine
entry or recreate selectors. All original reads use Git objects at the pinned
revision; the reference checkout's working HEAD has moved.

Source query parameters never establish identity or access. Resolve canonical
detail UUIDs to original source identity on the backend; reject a mismatched
source hint. The native catalog must carry admitted native home and original ID
before claiming exact native completeness. Retain existing terminal rows in All
without calling them a fourth coding-session source.

## Schema ownership

Workers may implement their complete additive model, migration, tests and
registration in their own branch. The coordinator serializes integration and
resolves shared Prisma/manifest hunks. No worker edits or freezes preserved
draft `20261108004000` or another owner's model.

| Reserved migration prefix | Owner and product data |
| --- | --- |
| `20261108005000` | Broker: ordered catalog publication pages, immutable generation/watermark/selection, original membership and completion receipts. |
| `20261108006000` | Environment authority: hashed one-use bootstrap/access/socket credentials, finite family/scope/proof binding and atomic revoke/redemption. |
| `20261108007000` | Requests/secrets: metadata-only pre-write save claims and exact canonical vault reconciliation. |
| `20261108008000` | MCP: `coding_sessions_read` and `coding_sessions_execute`, no default or implicit grants; OAuth/device consent and translations. |
| `20261108009000` | Retained owner: prospective source-owner import grants/challenges and explicitly unattested baseline provenance. |

Persist only stable UOA references and product-specific authority metadata.
Do not add human/profile/membership copies, secret values or duplicate durable
transcripts. Define foreign keys, immutable target bindings, revocation and
retention/org-deletion behavior with each migration. A passing schema check
does not qualify admission or publication.

## Qualification and source review

Source-only checkpoints remain unqualified. Combine compatible engine exports
and patch families before a single normal producer build; do not prepare twenty
independent identical dependency trees. Authoritative hashes and family manifests
must describe the combined source. Then qualify dependent services and user/tool
flows on that exact integrated base.

The catalog/read owner fixes the review's outer-return generation fence and
late opener failure invalidating a newer generation. The requests/privacy owner
fixes the structurally sensitive attachment-context label edge. Preserve the
review's eight regression cases and qualify them through the normal engine.

Heavy work remains serial, with fresh Maxis headroom of at least 12 GiB, compiler
heap at most 5120 MiB and test heap at most 512 MiB. Existing UOA services and
other owners' processes remain untouched. Small explicitly granted builtin
source checks are separate from engine or live qualification.
