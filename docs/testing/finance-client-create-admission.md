# Finance client creation admission

Finance observes canonical CRM create policy through the existing current-viewer
provider. It does not infer permission from readable/configurable schema, copied
roles, ownership, an empty directory or a previous observation. This backend
prerequisite has no create form, record mutation, financial effect or agent
Finance reader. The parent integration owns the existing create-and-return host
and its UI query/callback wiring.

## Deployment boundary

The native contract was inspected with Git at DeepCRM commit
f5302f153f97a95b4fcb165ee1b60d8a63793a1e, in
packages/schemas/src/record-create-admission.ts,
api/src/services/record-create-admission.ts and api/src/mcp/tools/records.ts.
The native source is now merged in DeepCRM at
e908f7265cb03ce05df2c6e418cd293d2c886f17. Nessie consumes the published tool
contract rather than importing its source modules. Deployed availability and the
authenticated create-and-return journey remain unverified. Creation entry stays
unavailable unless the configured native destination serves the supported tool
for the current human and selected team; a successful mock or source probe does
not establish that deployment.

A signed-in Mac Kelpie production check on 8 November 2026 opened and cancelled the canonical Businesses create form. Production Finance still served the mock interface and the live-client route returned 404. This establishes the existing human CRM doorway, not deployment of this admission tool or Finance create-return/recovery. See the [authenticated boundary record](clients-finance-evidence.md#authenticated-mac-crm-boundary).

The native tool takes only { object_type: <slug> } and returns a strict
{ object_type_id: UUID, schema_version: nonnegative integer,
create: allowed | approval_required | denied, observed_at: ISO timestamp }.
It observes actual team/object record:create policy and requires schema view.
The native writer independently checks current policy, field/link admission,
origin, visibility and duplicates when values are submitted.

## Canonical provider and HTTP contract

CrmRecordProvider.createAdmission() is optional for provider compatibility.
Absence is unsupported. The DeepCRM implementation calls only
crm_record_create_admission through the existing signed human call, destination
pinning and payload/error classifier. It does not read records, send values,
follow elicitation, use a service identity or create a second metadata reader.
Existing provider methods and error classification retain their previous contract.

GET /api/finance/clients/create-admission accepts exactly:

- role: business or person;
- authorityBindingId: the exact active immutable Finance binding UUID;
- nativeObjectId: the role's exact current native object ID.

Organisation, selected team and principal come from the original human actor.
Ambient project context does not narrow or grant access. The route requires the
same current selected-team human admission as the existing Finance client reads.
No POST/create operation is registered.

The success body, inside the usual data envelope, contains binding, principalId,
role, nativeObjectId, objectType, schemaVersion (the canonical object fingerprint),
nativeSchemaVersion (the native integer generation), create, observedAt and
provenance. Provenance retains current-viewer visibility, the authority and
catalog revisions and financialRecords: unavailable. No names, contacts, record
values or financial amounts enter the decision. Responses use private, no-store.

Native create denial and approval are successful observations with create:
denied or approval_required. Schema denial returns the existing denied error;
schema approval errors/elicitation are not complete creation observations and
withhold admission. Structured TOOL_NOT_FOUND, UNKNOWN_TOOL and METHOD_NOT_FOUND
return 409 unsupported / FINANCE_CLIENT_CREATE_ADMISSION_UNSUPPORTED. A missing
provider method also returns unsupported. Transport/protocol failures, including
older servers whose unstructured missing-tool error is normalized by the shared
human transport, return unavailable. None of these cases implies allowed.

Before native admission, the service resolves the current role through the
canonical catalog/schema and rejects another object. It compares the native
result's UUID and schema generation with those observations, reads a fresh
canonical object schema, then rechecks catalog, local authority and immutable
binding before delivery. Changed observations refuse with source_changed,
schema_mismatch or binding_changed. They do not remap an old result to a new
object or binding. The original-human wrapper prepares before I/O/locks and
consumes the same receipt under existing metadata locks and before success or
error delivery. No refresh occurs to rescue a result that outlived its receipt.

## Reusable API example

First read GET /api/finance/clients/capabilities through the authenticated browser
session. Use its current binding.authorityBindingId and the ready role's
nativeObjectId. For example, with a current business role:

~~~http
GET /api/finance/clients/create-admission?role=business&authorityBindingId=00000000-0000-4000-8000-000000000001&nativeObjectId=00000000-0000-4000-8000-000000000002
Cache-Control: no-cache
~~~

A decision excerpt is:

~~~json
{
  "principalId": "00000000-0000-4000-8000-000000000003",
  "role": "business",
  "nativeObjectId": "00000000-0000-4000-8000-000000000002",
  "objectType": "company",
  "schemaVersion": "canonical-object-fingerprint",
  "nativeSchemaVersion": 7,
  "create": "allowed",
  "observedAt": "2026-11-08T12:00:00.000Z"
}
~~~

The full response also includes binding and provenance; the excerpt is not a
standalone schema-valid response. These UUIDs are placeholders, never authority
claims to copy into a real request.

The UI must measure any form-entry lease from its own request start, discard late
responses, and retire the observation on principal, selected team, role, binding,
object, authority or schema changes. A native timestamp, receipt time or policy
result must not extend that lease. This endpoint issues no token or durable
write grant, and its observation cannot authorize the later mutation.

## Verification and ownership

The existing focused commands remain unchanged. The parent runs test:crm-profiles
for API, then test:finance-clients for schemas/API through Turbo with DATABASE_URL
exported, TZ=UTC and --concurrency=1. The database must be the reserved exclusive
migrated clients_finance fixture database. See the
[Clients/Finance catalog](focused-gates/clients-finance.md).

Owned test paths:

- api/test/comms-crm-records-create-admission.test.ts exercises the actual canonical
  adapter, strict native output and compatible error classification.
- api/test/finance-clients-create-admission.test.ts exercises the actual HTTP
  registration, strict query, no-store, current human admission and unsupported response.
- api/test/finance-clients-create-admission-db.test.ts exercises the actual service,
  route, canonical provider and original-human fixture, including held delivery,
  source changes, expiry/revocation, principal/team changes and no foreign reads
  or writes.
- packages/schemas/src/__tests__/finance-clients.test.ts rejects
  forged scope, missing observations, values and invented grants.

The implementation worker is limited to syntax, exact-config changed-file lint
and direct pure source probes. Those checks do not establish PostgreSQL, signed
network transport, deployed-tool or authenticated UI behavior. The parent owns
those integrated checks, all shared gates and the central 117-case register.

## Integrated draft entry

The draft picker reads this endpoint through useFinanceClientCreateAdmission and the shared private page-read lifecycle. A current allowed or approval_required observation may open the canonical create dialog; denied, unsupported, malformed and unavailable replies withhold that action. The response must match the exact principal, binding, role, native object, object schema and authority/catalog observations. Old callbacks are retired when the selected source or role changes. The canonical form independently checks actual creation and handles approval and recovery.

The local-only finance-client-create-ui.test.tsx suite runs through test:ui:clients-finance; it covers decisions, mismatched observations, unavailable reads and late callbacks. It never runs in CI. Native endpoint publication and real authenticated create-and-return still require separate evidence.
