# Finance client references and P1 API

This foundation exposes current-viewer CRM selection and exact client resolution for
the pilot. It stores immutable reference metadata, not customer profiles or
financial documents. The existing Finance mock remains fictional and unchanged.
The UI wave must consume these interfaces in its separate live components.

Source baseline: `802a91497cda6111eaefcaee78974f288d3742fe`.
Owner branch: `t3/finance-client-api`. This guide is also the scoped implementation
handoff. It does not complete any central acceptance checkbox.

## Authority and namespace proof

The source chain is:

1. `loadVisibleCustomerAuthority` calls `visibleCommsTeamIds`. That function
   admits only the selected `actor.tenant.teamId` after the canonical live team
   membership check. It never unions memberships or narrows by ambient project.
   This is the current behavior, also documented in
   `clients-crm-records.md`.
2. `ensureDeepCrmTeamLink` binds stable UOA organisation/team references. Finance
   additionally checks the authority against the selected local team's existing
   external bindings and the admitted viewer's UOA organisation/team.
3. `createCrmAuthorityAccess.providerFor` uses `customerViewer`,
   `resolveCrmAuthorityProvider` and `createDeepCrmHumanCall`. Every source call
   uses the actual viewer, their subject/token version, the authority's exact
   UOA org/team, and the configured MCP endpoint. It cannot borrow the sync
   identity, administrator or service account.
4. DeepCRM resolves that verified UOA tuple through
   [tenancy.ts at 7ab7ca7](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/api/src/services/tenancy.ts).
   Its organisation `externalOrgId` and team `externalTeamId` are unique;
   an existing team's conflicting organisation schedules reconciliation and
   refuses the read. Reconnecting normally finds the same tenant.
   [context.ts](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/api/src/services/context.ts)
   derives the request scope from those tenant IDs.
5. The native
   [schema presenter](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/api/src/mcp/schema-presenters.ts)
   exposes immutable native object IDs and a schema version.
   Nessie's authority adapter resolves an exact object ID to its current native
   key, then checks the per-object schema ID/key again. Record reads must return
   the requested record ID. The canonical adapter can follow native merge aliases;
   Finance refuses a changed returned ID rather than silently remapping it.

The source proof establishes routing by authenticated UOA namespace at a trusted,
configured DeepCRM endpoint. It is source inspection, not a live-account probe.
The native schema response does **not** expose a workspace incarnation/restore
epoch. An unannounced destructive upstream reset restoring the same native IDs
cannot be detected from those reads. Such a reset must record a fresh endpoint
namespace generation before serving Finance again. Do not claim otherwise.

## Immutable binding lifecycle

`FinanceClientBinding` contains only its UUID, local org/team references,
authority UUID, endpoint namespace UUID, a namespace commitment, creation and
retirement timestamps. There is deliberately no authority FK: deleting an
authority retires the generation and preserves its history. Owning org/team
deletion may cascade reference metadata under that namespace's lifecycle.

The commitment includes exactly the authority ID, local org/team IDs, provider,
connection reference, provider-account reference, external UOA org/team IDs and
persisted endpoint namespace ID. The endpoint namespace stores the exact canonical
HTTPS URL, including its path, in the existing installation setting
`finance.crm-namespace`. Credentials, query strings and fragments are rejected.

For DeepCRM the connection reference is the product catalog binding, not a
refresh token. Neither that reference nor the endpoint changes on normal token
refresh. Authority `updatedAt`, profile/role mapping, display/email/phone field
mapping, schema revisions, record revisions, labels and token versions are
excluded from durable identity. Ordinary edits refresh observed versions.
Changing a role mapping does not reinterpret an old native object as another one.

The migration installs these database invariants:

- One active binding per org/team, enforced by a partial unique index.
- Authority namespace-field updates and authority deletion retire the generation
  directly, including A→B→A with no Finance read between writes.
- Identity fields and completed retirement are immutable.
- Installation namespace changes retire every active binding in the same
  transaction. Old namespace IDs cannot be reused while their binding history
  exists. Deleting or renaming the namespace setting is refused.

Bookkeeping uses `withCustomerAuthorityLock`, the authority row's shared lock,
and the installation namespace advisory lock. Two replicas cannot create two
active generations. Network I/O does not run inside those locks. An exact cold
link checks the active generation before source catalog/record reads; it never
creates a replacement generation on behalf of the old link.

Initial GET bookkeeping may establish the installation namespace once and
idempotently create a binding. It changes reference metadata only. Namespace
mismatch never silently rotates configuration. No CRM schema/template, record,
identity, document or financial value is written.

## Endpoint configuration transitions

Endpoint history is persisted through an explicit machine-only operator operation.
It is not inferred from URL hashes, process startup, timestamps or labels.

Before changing `deepCrmMcpUrl` from A to B:

1. As a currently admitted platform super-admin in a live selected team, read
   capabilities and retain `binding.namespaceId`.
2. POST `/api/finance/clients/namespace-transition` with
   `{ expectedNamespaceId, endpoint: "<exact target HTTPS MCP URL>", confirmed: true }`.
   Use the normal authenticated browser origin and JSON CSRF rules.
3. The operation compares the expected persisted generation, records a new UUID
   and exact endpoint, and retires all current bindings atomically. It performs
   no provider request. Old-config replicas now refuse Finance reads.
4. Apply the matching deployment endpoint configuration and verify the CRM
   service before allowing new Finance reads. The target must be a reviewed
   DeepCRM endpoint; this metadata operation does not install or verify one.
5. B→A requires another explicit transition with B's namespace ID, even if no
   client was read at B. A deliberate reset at A also requires a new generation
   with the same endpoint.

A lost transition response can be reconciled by retrying its unchanged body and
expected ID. A committed transition refuses the stale CAS and returns the current
namespace ID without a CRM read, including during a CRM outage. This recovers
current metadata; it does not prove that another operator has left the target
configuration unchanged. Inspect the intended deployment state before a new CAS.
Capabilities also include the namespace ID on an endpoint mismatch. Transition configuration remains installation-owned and
super-admin-only; ordinary CRM permissions never grant it. It has no member UI
or assistant tool. API-origin checks are shared with existing metadata mutations.

An A→B→A edit of external configuration that bypasses this protocol leaves no
persisted evidence of B. The API cannot observe that history, and this
implementation makes no such guarantee. Finance never admits B while it differs
from the persisted namespace. Deployment/reset operators must record every
namespace transition, including a destructive reset at an unchanged URL.

## Eligible CRM roles and data

| Role | Exact native source | Failure behavior |
| --- | --- | --- |
| Business | Explicit `profileModel.objects.business`, or canonical standard `company` only when no profile mapping exists | Missing mapped role is unconfigured; absent/incompatible native schema refuses |
| Person | Explicit `profileModel.objects.person`, or the authority's configured customer object when no profile mapping exists | No name/email-based search or implicit employer/parent substitution |
| Other objects | Not eligible | Locations, affiliations, observations and arbitrary native objects cannot be resolved through this API |

A malformed saved mapping is incompatible; it cannot activate the standard
defaults. A mapping that assigns one object to both eligible roles refuses.
The object's actual primary field must exist, be scalar, and be text or a
personal name. Reads never create a template or repair schema implicitly.

Selection/detail returns an exact reference, permitted display name, validated
email/phone fields, redacted field keys and observed record/schema revisions.
A redacted primary field produces `displayName: null`; the provider's display
label cannot fill it. No arbitrary record values, relationships, addresses,
turnover/currency observations or financial amounts are returned or persisted.
Homonyms remain distinct by native record ID and permitted contact context.

Native record denial and absence share the same 404 response. Schema/catalog
denial remains a distinct denied capability; outages remain unavailable.
Unsupported legacy HubSpot configuration never becomes DeepCRM or a mock result.
The coordinator owns the canonical adapter correction that lets per-object native
schema errors reach `deepCrmPayload`: 403 `CRM_UNAUTHORIZED`, 404
`CRM_RECORD_NOT_FOUND`, and 502 `CRM_UPSTREAM_ERROR`. The Finance tests rely on
that correction. Finance adds no parallel native error parser.

## Shared schemas and service interface

`packages/schemas/src/finance-clients.ts` exports the strict schemas, explicitly
re-exported from `@nessie/schemas`:

- `FinanceClientRefSchema` / `FinanceClientRef`:
  `{ organizationId, teamId, provider: 'deepcrm', authorityBindingId, nativeObjectId, nativeRecordId }`.
- `FinanceClientBindingSchema` / `FinanceClientBinding` adds the current
  authority and endpoint namespace IDs, without record/object fields.
- `FinanceClientRoleSchema`, `FinanceClientRoleCapabilitySchema`,
  `FinanceClientCapabilitiesSchema` and their matching types.
- `FinanceClientRecordSchema`, `FinanceClientContactFieldSchema`,
  `FinanceClientProvenanceSchema`, `FinanceClientPageSchema`,
  `FinanceClientResolutionSchema` and matching types.
- `FinanceClientSearchQuerySchema` / `FinanceClientSearchQuery`,
  `FinanceClientResolveQuerySchema` (the exact reference schema).
- `FinanceClientFailureStateSchema`, `FinanceClientErrorDetailsSchema`
  and matching types; `FinanceClientNamespaceTransitionSchema`,
  `FinanceClientNamespaceSchema` and the transition input type.

`createFinanceClientService(CrmProfileDeps)` exports
`capabilities(actor)`, `search(actor, query)`, `resolve(actor, reference)`
and the machine-only `transitionNamespace(actor, input)`.
HTTP entry points reuse the existing `requireActorContext`,
`requireUserActor` and live `requireSuperAdmin` guards. Pilot eligibility is
checked again before delivering a read. The service reuses canonical selected-team
and current-viewer CRM authorization; it does not manufacture an agent as a human.
Future structured interfaces must retain their actual actor/disclosure admission
and the live pilot guard before using this service.

## HTTP handoff

All responses use the existing `{ data: ... }` envelope and
`Cache-Control: private, no-store`.

| Method and path | Input | Output |
| --- | --- | --- |
| GET `/api/finance/clients/capabilities` | No query parameters | Ready binding, exactly business/person role capabilities and provenance; or a typed unavailable/denied/etc. result |
| GET `/api/finance/clients` | Required `role=business|person`, `authorityBindingId`; optional `query`, opaque `cursor`, `limit=1..100` (default 25) | Bounded records, binding, next cursor, page/exhausted coverage, provenance |
| GET `/api/finance/clients/resolve` | All six exact reference fields | Exact permitted client, current binding and provenance |
| POST `/api/finance/clients/namespace-transition` | Prior namespace ID, exact target endpoint, `confirmed: true` | New namespace ID; local reference metadata only |

Example sequence (IDs below are placeholders):

```text
GET /api/finance/clients/capabilities
GET /api/finance/clients?role=business&authorityBindingId=<binding UUID>&query=Harbour&limit=25
GET /api/finance/clients?role=business&authorityBindingId=<same binding UUID>&query=Harbour&limit=25&cursor=<opaque encoded cursor>
GET /api/finance/clients/resolve?organizationId=<org UUID>&teamId=<selected local team UUID>&provider=deepcrm&authorityBindingId=<binding UUID>&nativeObjectId=<encoded object ID>&nativeRecordId=<encoded record ID>
```

Do not put names, contact values or revisions in reference URLs. The UI's proposed
`/finance/live/clients/:provider/:teamId/:bindingId/:objectId/:recordId`
must reconstruct organisation scope from authenticated context, validate its
selected local team, and send this exact reference. Never substitute the latest
binding for a copied binding ID. Existing canonical CRM navigation stays with
the shared CRM route helper owned by the UI wave.

Authority/schema/record versions are observations, outside identity.
Provenance explicitly says `source: 'deepcrm'`, `visibility: 'current_viewer'`,
`observedAt`, `authorityVersion`, `catalogSchemaVersion` and
`financialRecords: 'unavailable'`. Empty CRM results are not zero invoices or debt.

Cursors are sealed with the existing encryption ring and a Finance-specific
purpose. They bind actor, UOA subject, org/team, immutable binding, role, query
hash, limit and observed authority/object schema versions, with a 15-minute
expiry. A changed query/principal/scope is invalid; changed source observations
require restarting paging. Native cursors are never exposed directly. No
cross-request server cache or privileged result store exists. Exhausted coverage
means the native query reached its last page, not a financial completeness or
frozen-population claim. Native cursor snapshot semantics are not independently
verified here; future aggregates cannot treat these directory pages as a coherent
financial input snapshot.

Service failures use `error.code` and typed `error.details.state`.
States distinguish unconfigured, unsupported, denied, unavailable,
schema_mismatch, binding_changed, not_found, source_changed and invalid_cursor.
Capabilities represent source failures in their typed data union. HTTP rollout
and authentication failures use the existing guard errors. The UI must retire
old protected content after denial/revalidation and implement the existing
visible-view lease; this backend foundation does not claim those UI checks.

## Verification and remaining evidence

Added suites:

- `packages/schemas/src/__tests__/finance-clients.test.ts`: strict identity,
  bounded role/query scope, no money/profile output and explicit transitions.
- `api/test/finance-clients.test.ts`: namespace inputs, redaction, scoped sealed
  cursors, exact object checks, live pilot admission/retirement and CSRF.
- `api/test/finance-clients-db.test.ts`: actual Fastify entry points and canonical
  CRM adapters over controlled native responses; selected-team/viewer scope,
  homonyms, pagination, foreign references, revision/token stability,
  hidden/missing equivalence, redaction, schema failures and HubSpot refusal.
- `api/test/finance-clients-binding-db.test.ts`: actual PostgreSQL triggers,
  authority deletion/history, authority/endpoint A→B→A, immutable retirement,
  namespace reset, overlapping replicas and the single-active SQL constraint.

The two database files deliberately require an **exclusive migrated database
whose name contains `clients_finance`**. Endpoint transitions affect installation
metadata, so these tests must never mutate a shared development/test namespace.
They explicitly skip without that database. A skip is not coverage.

The coordinator owns focused Turbo gate wiring and runs package checks through
Turbo with `DATABASE_URL`, `TZ=UTC` and the supported test encryption ring.
The new Finance tests also require the coordinator's canonical adapter correction.
Prisma generation, migration/upgrade validation, package test execution, lint,
typecheck and real supported-API use remain unexecuted in this worker environment.

Lightweight worker evidence on Minis/Windows, Node 24.17.0: TypeScript syntax
transformation via Node's built-in stripper and `git diff --check` were run.
These checks do not resolve dependencies or prove types/SQL/runtime behavior.
The root migration-immutability/test-glob invocation timed out without returning
a result; those gates remain unclaimed. Existing committed migrations have no
diff against the assigned base. Test-file placement matches each package's
existing ordinary test glob by source inspection.
There is no `node_modules` directory in the assigned worktree. Heavy workloads,
servers and DB suites were not started. No UI, native application, real provider
account or customer mutation was exercised. No screenshot or durable test data
was written into the worktree.

Self-review covers query scope, current actor, no-cache behavior, role allowlist,
redaction, cold-link binding checks, immutable history, replica locks and
sanitized errors. PostgreSQL trigger/race results and all user journeys remain
unclaimed. All 117 central acceptance boxes remain unchanged.

## Canonical search security refinement

Client query matches the native scalar primary name through an explicit attribute/contains filter; personal names use the supported full-name value shape. The same canonical CRM adapter serves both CRM and Finance. At the inspected DeepCRM revision, record-query.ts includes explicit filter attributes in preauthorization, and compileRecordSet applies attributeReadAccess to row membership. This avoids the broader text index whose content can include a protected primary name. Native attribute denial remains denied; no unfiltered or full-text fallback runs. This is a source-contract proof and controlled adapter regression, not a live-provider permission claim.

Sources: [native query admission](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/api/src/services/record-query.ts), [record-set compiler](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/packages/schema-engine/src/query/compile.ts), and [row/attribute visibility](https://github.com/UnlikeOtherAI/deepcrm.live/blob/7ab7ca7809fa13bff921edb739bbe0480c9219be/packages/schema-engine/src/records/visibility.ts).

## Forward database hardening

Migration 20261108015000 preserves the original binding migration. An installation-setting CHECK covers both INSERT and UPDATE, requires exactly the namespace/endpoint shape, a canonical UUID and a bounded HTTPS endpoint shape. Runtime URL canonicalization remains authoritative for accepted configuration; the database does not verify a remote endpoint. The operator transition reads the UUID separately, so a valid-generation malformed endpoint can be repaired without a provider read. The transition locks the setting row before its advisory lock, matching direct SQL update triggers. Missing settings cannot be initialized by this mutation.

A binding DELETE trigger preserves active and retired IDs while their owning organisation and team exist. PostgreSQL owner-lifecycle cascades remain permitted. No maintenance deletion can make an old ID available for a new namespace. Added exclusive PostgreSQL cases cover a deliberately overlapped direct-row writer, stale-CAS recovery during source outage, INSERT/UPDATE shape rejection, duplicate-barrier retention and team cascade. These cases are authored and syntax-checked; SQL execution remains pending.

## Namespace transition projection

Transition recovery deliberately projects only namespaceId from the stored namespace document before its CAS. The stored endpoint remains a legitimate field, and a changed/malformed endpoint must not cause the namespace-ID projection itself to reject. The endpoint replacement is separately canonicalised and subject to the forward database constraint. Focused PostgreSQL endpoint ABA, overlapping writer and lost-response tests cover this supported interface.
