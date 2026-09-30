# Businesses and CRM field management

Clients → Businesses opens `/comms/businesses`. The directory reads every CRM
team the person is entitled to see, with an explicit team filter for paging.
Add business creates a record in the authenticated current team's selected CRM
and opens it. A directory filter never silently redirects creation to another
team, and the creation dialog has no redundant team selector.
Discovery failures show the shared retry state in creation and field management.
Each record has Fields; Contacts has the same doorway, and a linked contact's
Edit record action opens the shared editor. The contact group remains only a
set of channel identities and handling history.
The navigation registry composes the Clients route family from
`admin/src/navigation/clients-surfaces.ts`, including each record's Back target.

Definitions and values live exclusively in the chosen provider. Contacts use
the configured DeepCRM customer object or HubSpot contacts. Businesses use
DeepCRM's standard `company` object or HubSpot companies. DeepCRM's live
`primary_attribute` names the display field; a missing/archived business schema
refuses visibly, and reads never apply a template. Business routes use local
team IDs. Contact record routes also resolve existing UOA-external team URLs
when they name one entitled authority; ambiguous legacy URLs refuse visibly.
Import result links open the same contact editor. If field/schema access is
refused, the independent basic contact read remains visible beside inline Retry;
no second read-only field view is maintained.

One `CrmRecordForm` uses the live `CrmObject` field metadata for both kinds.
Text, long text, numbers, booleans, dates/times, email, phone, URLs and choice
fields have typed controls. Multiple values have individual typed controls or
a multiple-choice selector. `personal_name` uses the CRM's full-name shape.
Unknown, structured reference, location, currency and derived fields are
preserved and read-only. Rich composite and affiliation surfaces extend this
same provider/editor seam; there is no arbitrary JSON editor.

Custom fields are defined, relabelled, described, given additional/relabelled
choices or archived from `/comms/fields/:kind`. Keys, types and multiplicity
are immutable. System and mapped identity definitions are protected. Choice
updates retain provider-specific metadata and hidden/archived options.
An edit to a label or description leaves the choice configuration untouched;
adding or relabelling choices also preserves existing choices absent from the form.
The type picker offers the provider's native types: HubSpot email and URL
custom properties are native plain text, and DeepCRM has plain text without a
separate textarea definition. HubSpot record detail uses a batch read so a
large property schema cannot overrun a GET URL.
Archiving hides the field; existing values remain with the provider. Definition
writes require the current team's UOA-aware CRM administration rule, and all
provider permissions still apply. HubSpot exposes the token's team-wide
visibility; DeepCRM applies the actual caller's record and field redaction.

The API home is `/api/comms/crm-records/:kind/:provider/:localTeamId`, with
`schema`, `records`, `fields` and `continue` routes. Shared contracts are in
`packages/schemas/src/comms-crm-records.ts`; provider-neutral workflows and
adapters live in `api/src/services/comms/crm-records`. The existing HubSpot
request boundary and DeepCRM human-call boundary are reused by the original
contact-summary adapters. New writes require a human, the existing CSRF gate,
live team entitlement, the selected authority revision and schema fingerprint.
Patches include only changed keys. DeepCRM requires `expected_version`; HubSpot
checks the read revision before writing but has no atomic compare-and-swap.
A successful write advances the authority's revision, invalidating bounded
contact-summary caches across API replicas. Audit entries contain actor,
team, provider, object kind and changed field keys, never values.

A DeepCRM `confirm` elicitation remains pending with its own impact sentence.
The explicit human response relays its exact frozen arguments and MRTR answer
with fresh UOA delegation. The encrypted, purpose-bound continuation is pinned
to the human, tenant, local team, kind, authority and schema and expires after
14 minutes. Another challenge stays pending; a declined confirmation sends
nothing. A policy approval requiring another administrator is a named refusal
with zero writes, resolved in the authoritative CRM before a manual retry.
No run or competing approval surface is manufactured for these form writes.
Mutations never automatically retry; a transport error after a create must be
checked in the provider before creating it again.

HubSpot tokens need `crm.objects.contacts.read/write`,
`crm.objects.companies.read/write`, `crm.schemas.contacts.read/write` and
`crm.schemas.companies.read/write`. A permission refusal links to existing CRM
settings to rotate a token for the same portal. Nessie cannot grant token scopes.

Verification uses provider contract tests, PostgreSQL-backed route/service tests
and `pnpm --filter @nessie/admin test:e2e:crm-records`. The browser suite uses
the real router and components with intercepted HTTP fixtures for both providers,
both kinds, desktop and phone, and saves screenshots outside the checkout.
This is rendered integration proof; it does not assert a write to a live CRM.
