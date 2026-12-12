# Astra review: rich client profiles

Reviewed 2026-09-30 against integration base `725cb76a8`, the proposed
`2026-09-30-rich-client-profiles.md`, and the current uncommitted
Businesses/fields dependency. This is a source and design review; no builds,
servers or tests were run. The dependency must be audited again after its
verified revision lands.

## Initial verdict

**Revise before building.** The scope covers the user's requested addresses,
businesses, venues, people, hours, turnover, socials and custom information.
The authority boundary and shared-editor direction are sound. The blockers
below are implementation contracts the current plan leaves ambiguous or
promises beyond the inspected provider APIs. None requires adding sales
pipelines, enrichment, billing, or a local customer database.

## Required amendments

### 1. Use editable affiliation records, not mutable edge metadata

DeepCRM's `packages/schema-engine/src/links/mutate.ts`, `linkRecords`, returns
an existing active link unchanged when the same relation/from/to triple is
submitted again. New `data` does not update that edge. Its
`packages/schemas/src/tools-links.ts` exposes link, unlink and list, but no
edge-metadata update or expected-version parameter on link/unlink.
A many-to-many edge therefore cannot fulfil the planned ordinary editing of
title, dates and primary status. One active triple also cannot represent two
concurrent roles or repeated employment episodes independently.

Amend the default new model to use provider-native affiliation records on
both providers: stable record identity, one person, one business or location,
role/title, start date, end date and optional primary designation. A dated
closed affiliation remains readable. Several affiliations between the same
endpoints are valid. Define primary as a scoped preference (for example one
current preferred business affiliation and one current preferred location
at a business), or omit the uniqueness promise; never implement it as an
unprotected global boolean rewrite. Ending an affiliation updates its dates;
unlinking a relationship and deleting a record are different actions.

Read legacy `person_works_at` links alongside new affiliations with their
origin and read-only metadata limit visible. Do not silently copy, migrate,
deduplicate or claim that changing a new affiliation updated the legacy link.
If native edge editing is later implemented upstream, that is a separate
verified capability. Unlink/relink must not impersonate an atomic edit.

### 2. Give every object and reference an explicit authority-scoped identity

The dependency's `CrmRecordKindSchema` is only contacts/businesses;
`resolution.ts` hardcodes business to `company`; HubSpot's `KIND` hardcodes
contacts/companies. Adding only `locations` leaves related custom records and
financial/affiliation records unreachable. `CrmRecord` itself also lacks its
object and connection identity.

Specify a scoped record reference containing authority/connection revision,
team, provider, live object identifier and record ID. Human-facing roles
(person, business, location, affiliation, financial observation) map to live
objects through configuration; a generic allowed custom object uses the same
API, editor and route, not another hardcoded kind per customer schema.
Resolve object IDs server-side against the current authorized schema; a
client-supplied type is never permission. Route navigation, React keys, query
keys, reference selections, continuations and receipts use the full scope.
Do not alias equal record IDs across providers, teams or custom objects.

Merged/deleted/archived objects and records need an explicit behavior. A
provider canonical redirect is followed only after reauthorizing its target;
a hidden survivor must not leak a name or ID. Stale mappings invalidate writes
and offer a configuration repair state without inventing a replacement.

### 3. Preserve raw typed values before extending the editor

The dependency's DeepCRM `record()` currently applies a personal-name parser
to **every value**, then replaces any matching object with a string. This can
flatten a custom JSON object containing `first`, `last` or `full`, and it
already discards structured personal-name parts. The planned preservation
cannot be achieved by adding controls above that adapter.

Keep provider values lossless in the transport and normalize only according
to exact live field type. Personal names retain all supplied parts; a display
label is a separate projection. Extend the value validator as well as the
field enum. Composite editing must preserve unchanged nested members and
unknown supported-provider metadata; if a partial/redacted composite cannot
be safely round-tripped, make it read-only rather than replacing it with the
visible subset. Keep unsupported values readable without raw JSON editing.

DeepCRM's `CurrencyValue` is an amount **string** with at most four fractional
digits plus a supported ISO currency. The HubSpot adapter currently converts
all numeric properties with `Number(value)`. Money must bypass binary floating
point in both directions, respect the provider's scale and bounds, reject
unrepresentable input without rounding, and retain the original value when
untouched. Test large amounts and four decimal places. Do not infer currency
from a symbol, user locale, or an unrelated account default.

Define repeated addresses/contact methods as typed labelled entries (billing,
registered, delivery, other/custom) or related records when provider fields
cannot carry labels. DeepCRM's native location shape has no address-use label;
an array of raw locations alone does not meet “typed addresses.”

### 4. State actual HubSpot authorization and capability limits

`resolution.ts` resolves one connection token and passes only `accessToken`
to the HubSpot adapter. It does not propagate the requesting human's identity
to HubSpot. Accordingly, the plan's blanket statement that reads/writes happen
“as the actual current human” and the service comment claiming independent
provider enforcement cannot describe that path accurately.

Specify the security contract for HubSpot: current Nessie entitlement gates
the configured team connection, and provider API access is bounded by that
connection's granted access. Do not promise per-human HubSpot record ACLs or
redaction unless separately verified and implemented. If those ACLs are
required for the installation, refuse the affected operation until supported;
never assume connection visibility equals the human's visibility.

Capability discovery must separate unavailable, unauthorized, unconfigured
and unsupported. A 403 does not prove a subscription limitation. A compatible
existing object may be usable when object creation is unavailable. Define
which operations require schema write, object write, association metadata and
association write; show only supported setup actions. Server validation must
reject forged unsupported operations even when controls are hidden.

The official HubSpot pages linked in the proposal could not be retrieved by
this review's browser tool. No additional subscription or scope claim is
certified here. Verify current primary documentation and the configured
connection before committing to exact capabilities.

### 5. Make setup resumable across ambiguous outcomes

“Structural receipts” needs a concrete workflow because schema APIs are
multi-step and the next request can fail after a successful upstream write.
Define a versioned proposal with scope, source schema fingerprints, exact
object/field/relation IDs or proposed keys, dependencies, compatibility
criteria and per-step state. Store only structural configuration/receipts,
never record data or copied field definitions.

Re-read upstream before each step and after timeouts. Match an already-created
definition by exact identity and compatible type/cardinality/configuration,
not just its label or existence. Resume by skipping verified completed steps;
stop with a reviewable conflict for incompatible definitions. Serialize setup
per authority or use provider idempotency where available; two administrators
must not produce two models. No destructive rollback of objects that may now
contain records. Each continuation binds to actor, scope, proposal and current
schema/authority revisions and rechecks administrator rights. Completion means
all required definitions and mappings have been re-read successfully.

### 6. Specify relationship side effects and graph limits

The inspected DeepCRM link mutation ends competing links on cardinality
replacement. A new parent link can therefore remove a previous parent; “link”
is not always additive. Define operations for add, replace parent, end and
unlink; preview the displaced visible link and require explicit replacement.
Fail safely if authorization cannot establish the affected endpoints. Never
replace the legacy employment relation to satisfy a new affiliation action.

Choose and document cardinality for legal parent/subsidiary, physical parent,
owned-by and operated-by; ownership and operation are distinct, and partner
relations are not a hierarchy. Legal entities and physical places must not be
merged because they share an address. Keep links type/direction-specific.

Bound ancestor reads by depth, node count and pages; if traversal is incomplete,
reject a parent mutation whose visible cycle safety cannot be established,
with no restricted-record detail. Existing cycles render a bounded link list
or a labelled truncation, without recursion failure or fabricated roots.
Do not imply an atomic global cycle guarantee. Relation mutation retries need
idempotency or reconciliation after timeout, including when one operation
succeeded and the next failed. Both endpoints are rechecked at confirmation,
not only when the picker opened.

### 7. Define hours and financial observations precisely

Opening hours need an explicit distinction between unknown, closed and
24-hour; an empty schedule must not mean closed by default. Define interval
end semantics, overnight ownership by the starting local date, overlaps that
cross into the next day/week, and whether an exception replaces the complete
local day's regular hours. Specify how a dated closure cuts an overnight
interval from the preceding day. Validate IANA zones and calendar dates;
store local times, not UTC conversions. Changing the zone retains wall times
unless the user explicitly chooses otherwise. No “open now” calculation is
needed to satisfy this request.

Financial observations need metric (turnover/revenue), amount/currency,
period start/end, entity/scope, source, observed date and reported/estimated
status. “Current turnover” must name the observation/period being edited;
editing it cannot overwrite a different year's fact or silently derive a
consolidated total. Allow competing observations, and label their source and
period rather than selecting an arbitrary latest-written row.

### 8. Make extensibility reachable and verification executable

Custom related records need an object/schema administration doorway and a
related-record directory/detail using the shared editor. Otherwise “anything
custom” becomes an API-only capability. Pick and document the supported
bounded JSON Schema subset (nesting/array/item limits, supported scalar types,
required/enums); deny remote reference resolution and unsupported constructs.
Opening hours is a dedicated domain control for its explicitly mapped schema,
not a heuristic based on the field's label.

Document empty, loading, permission-denied, unavailable and partially
configured states. Unsaved create/edit data and an in-flight mutation must
not carry into a switched account, team, authority or record; existing drafts
must follow the navigation framework. Definition failures should remain in
the configuration flow; ordinary users receive an actionable setup state.

## Feasible build sequence after amendments

1. Land and verify the Businesses/fields dependency. Pin its revision and
   audit contract changes, including the name-flattening behavior and money
   conversion. Preserve its existing creation, import and field management
   tests as regression requirements.
2. Extend shared contracts and adapters for scoped object/reference identity,
   capabilities, lossless composite values, precision, groups and constraints.
   Add provider-shaped fixtures before building new surfaces.
3. Implement proposal, mappings and resumable additive setup. Establish
   provider-native location, affiliation and observation objects; prove retry,
   concurrency, confirmation expiry, revocation and incompatible-map behavior.
4. Extend the existing form/control/field-administration components. Ship
   labelled repeated addresses, names, money, references, mapped hours and the
   bounded custom schema subset. Keep create and edit on the same controls.
5. Add shared related-record lists and editing, business/place hierarchies,
   generic custom record routes, current and historical affiliations, and
   observation lists. Wire directories, detail doors, direct links and Back.
6. Run the complete product journey, regression suites, required CI and the
   exact-provider smoke coverage available. Report unavailable real-provider
   verification rather than substituting fixture success for it.

These are implementation stages within the authorized feature, not permission
gates or separate speculative projects. Prefer a bounded relationship list
with parent/child navigation to a new interactive graph editor.

## Minimum acceptance additions

- Round-trip a structured personal name and unrelated JSON with a `full` key;
  change one address component without erasing untouched components; changing
  an unrelated field preserves redacted/unsupported/archived-option values.
- One person has two concurrent roles at one place, another place and another
  business. Edit a role, close one period and rejoin later without duplicates
  or lost history. Legacy employment remains unchanged and identifiable.
- Same record ID in different authorities/objects never aliases. A stale or
  unauthorized reference, reverse relation, merged hidden target and changed
  authority fail safely, including during a confirmation continuation.
- Parent replacement names its effect; self-cycle, longer cycle, bounded
  traversal exhaustion and an existing upstream cycle have tested behavior.
- Hours cover overnight into a closure, Sunday-to-Monday, leap day, overlapping
  exceptions, DST boundaries, unknown versus closed and time-zone changes.
- Money covers zero, missing, negative/provider-invalid values, unsupported
  currency, very large decimal strings, excess precision and distinct periods.
- Setup covers failure after each step, timeout after success, two admins,
  schema drift, revoked admin, capability denied and successful resume without
  duplicates or customer-data rollback.
- Headless browser proof covers real directory and contextual doorways,
  create→detail, references, reload, Back, custom object/field creation,
  responsive layout, denied refetch and account/team switches. Include an
  assertion that the prior private name disappears immediately on switch.
- Native provider reads after the browser writes verify persistence and
  semantics when credentials are available. Record exactly which provider
  journey was observed; HubSpot capability limits remain visible and tested.

Approval can follow once the proposal explicitly incorporates these decisions
and the implementation sequence starts from the verified dependency. No
additional user confirmation is required for these amendments.


## Follow-up review: ACCEPT FOR BUILD

Reviewed the exact plan revision `20d5b8afd` on 2026-09-30, read-only from
`clients-menu-sections`. Its working plan matches that commit. This follow-up
changes the initial verdict: **ACCEPT FOR BUILD**. No rich implementation has
been reviewed or certified by this approval; it approves the amended design
and build sequence. The verified Businesses/fields dependency remains the
first implementation prerequisite.

All eight blocking areas have concrete resolutions:

| Initial finding | Resolution in the revised plan |
| --- | --- |
| Edge metadata cannot be edited | New editable provider-native affiliation records on both providers; repeated/concurrent roles and dated history; legacy links remain labelled and unchanged. |
| Closed kinds cannot identify custom records | Full authority/team/provider/object/record references, semantic role mappings, a generic record route and object directories, plus reauthorized merge redirects. |
| Lossy composite and money adapters | Remove shape-based flattening, retain raw typed values and unknown members, deny unsafe partial writes, use decimal strings, reject excess precision, preserve address labels. |
| HubSpot human authorization overclaim | Explicit connection-token boundary and refusal for installations requiring unsupported per-human ACLs; operation-specific capability states and server enforcement. |
| Ambiguous setup outcomes | Versioned actor/scope-bound proposals, structural journal, per-authority serialization, exact schema reconciliation, continuation expiry handling and no destructive rollback. |
| Relationship side effects and cycles | Explicit cardinalities, separate replacement/unlink/end commands, displaced-parent review, endpoint rechecks, bounded traversal and refusal on incomplete safety checks. |
| Hours and financial ambiguity | Local half-open intervals and exception precedence, unknown/closed distinction, wall-time-preserving zone changes, and separate period/source-specific observations. |
| Extensibility without a doorway | Shared custom object/schema administration and directories, bounded JSON Schema subset, explicit schedule mapping, identity-fenced drafts and concrete acceptance cases. |

The amended acceptance section incorporates this report's minimum cases as
binding, so they are not optional examples. The request's actual scope is
covered without adding unrelated CRM workflows. The custom-object model also
provides a path for future customer-specific information without another
local customer store or one new hardcoded object kind per use case.

### Implementation clarifications, not additional approval gates

- Build-order step 4 still says “extend ... with the required kinds.” Read that
  under the more specific Scoped objects contract: extend the shared service
  for mapped and allowed generic object identities, not a closed enum of every
  custom object. The more specific contract resolves the older wording.
- A setup step that changes upstream schema necessarily changes its schema
  fingerprint. Reconciliation must advance the journal to the verified new
  fingerprint before the next step, while rejecting unrelated incompatible
  drift; it must not invalidate its own successful setup indefinitely.
- Starting a request in one account and switching accounts cannot cancel an
  already accepted upstream mutation reliably. Keep that mutation bound to its
  original authenticated scope, hide its late private response from the new
  account, and reconcile only after the original scope is reauthorized. Do
  not describe client cancellation as rollback.
- The plan properly names HubSpot concurrency limits without claiming atomic
  compare-and-swap. A preflight timestamp comparison plus a changed-fields
  patch is not an atomic conflict guarantee. Tests and product behavior must
  retain that distinction.

No further design approval is needed before proceeding in the specified
order. If the verified dependency or provider capability discovery contradicts
these contracts, resolve that concrete contradiction before its dependent
implementation. This follow-up ran no builds, servers or tests and makes no
claim of real-provider runtime verification.
