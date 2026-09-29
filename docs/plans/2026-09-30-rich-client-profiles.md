# Rich client profiles and structures

Status: proposed for Astra review before implementation.

## Outcome and scope

Clients must describe the real customer, rather than stop at a name and email.
A person can have several addresses, communication methods, jobs and places.
A business can have legal and trading identities, a parent and subsidiaries,
and multiple venues or offices. A place has its own address, people, contact
details and opening hours. Revenue, social profiles and other facts must be
editable, and each team can add typed custom fields and relationships.

This extends the Businesses and shared CRM field work in
`docs/plans/2026-09-29-clients-businesses-fields.md`, being implemented in the
separate task “Explain DeepCRM companies vscontacts”. That task owns the
initial directory, provider-neutral record/schema API, primitive field editor
and field administration. This change builds on its tested final contracts;
it does not introduce another record editor, discovery API or customer store.
The ongoing spreadsheet import uses that same schema and typed-write seam.

The existing Clients menu and active-team popup correction stay in this run.
The user requested a separate Sol PR for other redundant team selectors.

## Authority and placement

The selected CRM remains the sole durable authority for customer businesses,
people, places, their data, custom schemas and relationships. Nessie reads and
writes it as the actual current human. No customer profile, field definition,
field value or relationship graph is copied into a Nessie database.

A customer business is a CRM record, distinct from the UOA organisation that
owns the product tenant. Customer people are external CRM contacts. Internal
Nessie handlers retain UOA references; customer affiliations never become UOA
membership or an app-local identity hierarchy.

Creation uses the active authenticated team's configured CRM, without another
team picker or a first-accessible-team fallback. Record detail edits use the
record's verified scope. Directories still span entitled records unless the
person explicitly filters them. Two endpoints of a relationship must be
visible records in the same authority and team; route IDs grant no access.

Nessie may retain product configuration that points at provider object,
attribute and relation IDs and a structural installation receipt. This names
the roles those CRM definitions play in Clients; it never contains customer
values or a second copy of the definitions.

## Customer model

| Record or relationship | Required behavior |
| --- | --- |
| Person | Personal name, multiple emails and phones, job details, typed addresses, websites/social URLs, lifecycle, notes and custom fields. |
| Business | Legal and trading names, registry/tax identifiers with jurisdiction, website/domains, sector, size, lifecycle, description, addresses, socials and financial facts. |
| Location | One model for venue, office, shop, warehouse or a team-defined kind; its own name, addresses, contact methods, time zone, opening hours, description and custom fields. A location is not a new UOA team. |
| Business structure | Explicit parent/subsidiary links between business records; separate relationship types for partners, brands and other relationships. Never derive parentage from similar names or domains. |
| Business locations | Explicit ownership/operation links; a location can have a parent location when the physical structure needs it. Location moves retain provider history. |
| People and places | Many-to-many affiliations to businesses and locations. A person can work across several venues and businesses without duplicate person records. Roles, title, start/end dates and a primary affiliation belong to the affiliation, not one global job-title field. |
| Financial facts | Decimal amount and currency, reporting period/year, observed date, source and whether reported or estimated. Current turnover is editable; repeated period observations remain distinct CRM facts. Never combine currencies or present a missing value as zero. |
| Custom information | Typed fields, multiple values and related custom records, using the authoritative live schema. Unknown or derived types retain their values and show a precise read-only state. |

The standard DeepCRM `person_works_at` relation is many-to-one. Do not change
its cardinality or discard existing employment links to satisfy this model.
Add a separate many-to-many affiliation model and include existing links in
the related-record view. Where the provider cannot store affiliation edge
data, use a provider-native affiliation record linked to the person and place.

Hierarchy views must tolerate cycles, missing parents and restricted records
already present upstream. A bounded graph renderer names only visible records
and offers paging/continuation. Parent mutations reject self-parentage and a
visible ancestor cycle; do not claim a universal atomic cycle guarantee from
an API that does not provide one. Preserve arbitrary relationship graphs.

## Field controls and schema

Extend the shared `CrmField` metadata and `CrmFieldControl` rather than parsing
labels or guessing types. Provider metadata carries type, constraints,
requiredness, default, choices, groups, editability and relationship targets.
The same controls serve create and edit. Custom definitions remain in the CRM.

- Structured address: address lines, locality, region, postal code, ISO
  country and optional coordinates. Preserve partial international addresses;
  do not require a UK/US shape or invent coordinates.
- Money: decimal input and an explicit supported currency. Preserve precision
  and currency metadata and send the provider's typed shape.
- Personal name: preserve its structured parts and full-name representation.
- Record references: visible-record search and selection, typed by live target
  objects; support multiple references and remove/replace explicitly.
- Opening hours: a named IANA time zone, closed/24-hour states, several
  intervals per weekday, overnight intervals, and dated exceptional hours or
  closures. Keep local wall-clock schedules separate from UTC event times.
  Validate ranges, overlap and exception dates before writing.
- Social and web links: typed URLs with optional provider/network labels and
  multiple values. No scraping, automatic enrichment or account credentials.
- Custom JSON: a structured form only when the provider supplies a supported
  bounded JSON Schema. Unsupported schemas stay read-only; people can model
  richer repeatable data as related custom objects instead of editing raw JSON.

Use provider display groups in the shared form. Name and required fields are
immediately reachable; optional groups expand in place, and existing populated
details are visible on the record. Avoid an empty wall of every possible field.
Clear, unchanged and empty-list values retain distinct meanings. Patch only
changed writable keys and preserve unseen, restricted and unsupported data.

## Provider capability and setup

DeepCRM already has live generic objects, `location`, `currency`, JSON Schema,
record references, relation edge attributes, links/history and schema tools.
The existing `standard_crm` template has person/company/deal, company revenue
and headquarters, but no venue object or many-to-many employment model.
Use those existing tools through the shared human-call and confirmation relay.
No DeepCRM database access or new generic schema engine is needed in Nessie.

A team administrator can review an additive Clients profile model proposal
against its current CRM schema. Reuse compatible fields/objects and ask for an
explicit mapping when existing definitions differ. The proposal names each
new object, field and relation and explains its purpose. Installation never
renames or changes the type/cardinality of an existing definition, overwrites
values, or runs during a read. Respect the provider's real confirmations and
policy approvals. If a multi-step setup stops, preserve its structural receipts
and rediscover the live schema before resuming; never announce full completion
after only some steps succeeded.

HubSpot uses its live properties and association labels/types. Custom objects
and schemas have account capabilities, scopes and limits; see the official
[Schemas API guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/schemas/guide)
and [association limits](https://developers.hubspot.com/changelog/introducing-custom-association-limits-for-associations-api).
Discover capability and existing schema before proposing location, affiliation
or financial-observation objects. Reuse compatible mapped objects. A portal
that lacks a required capability gets a specific setup explanation and no
write; it never stores a substitute customer model in Nessie or quietly moves
that team to DeepCRM. Basic contact/business fields remain usable. Provider
limits are explicit in the model proposal and capability result, not implied
parity. Association IDs come from live metadata, never translated label text.

Field administration gains the supported composite/reference controls and
their configuration, keeping immutable keys/types immutable. Reuse the
existing schema fingerprint, authority revision and sealed confirmation flow.
Any new object/relation setup uses the same administrator rule and provider
policy. It must be possible to add a team-specific field without a code change.

## Home and doorways

Businesses owns businesses and their structures. Its directory opens business
details and offers creation. A business detail has the shared Details editor,
its business structure, locations and people, with inline add/link actions.
Contacts retains people and communication identities; a CRM contact detail
uses the same editor and exposes every business/location affiliation.

Locations has a directory reachable from the Businesses section and from a
business's Locations list. A location opens its own details, hours and people.
Each related-record row opens the same owning detail surface. Related records
can be selected from existing visible records or created in the current scope;
linking and unlinking name the action and preserve authoritative history.

The plus and Add client actions open the same schema-driven creation form in
the active team. More details are reachable in the popup, and successful
creation opens that record's full editor. Fields and profile model setup are
reachable from both the owning directory and a relevant detail/setup state.
All routes, overlays and Back use the navigation framework. All controls,
section headers and layouts reuse the design system and all seven locales.

## Implementation and verification

1. Integrate the Businesses/field foundation after its own tests and PR land.
   Audit the final `CrmObject`, `CrmField`, `CrmRecord`, `CrmMutationResult` and
   `/api/comms/crm-records/...` contracts before extending them.
2. Add provider capability, model-role mappings and typed field/relationship
   contracts. Extend the existing service and transport seam. Every read and
   mutation rechecks current entitlement and provider scope; definition writes
   also require the current administrator. Preserve DeepCRM redaction and
   expected-version checks and HubSpot's actual concurrency limits.
3. Add composite field controls, grouped create/edit forms and the reviewable
   additive model setup. Verify provider shapes, clear/unchanged semantics,
   partial setup/resume and permission/approval refusals.
4. Add location/structure/people surfaces and relation writes. Extend the
   existing object API with the required kinds rather than copy its routes or
   forms. Preserve the existing contact identity/link and import contracts.
5. Verify a real headless product journey: create a business with address,
   socials and turnover; add two venues with hours and a dated closure; create
   one person linked to both venues and a second business; edit a custom field;
   reload and revisit every record through its directory/contextual doorway.
   Run the same controls at phone, tablet and desktop widths with screenshots.
6. Add provider and database route coverage for foreign scope/type/provider,
   missing/readonly/redacted fields, multiple affiliations, deletion/unlink
   history, stale schema/record versions, hours edge cases and capability
   failures. Include denied refetch and account/team switching so old private
   details cannot paint under a new identity. Test through Turbo with the run's
   DATABASE_URL exported and an appropriately isolated database when needed.
7. Run relevant existing Clients and import/browser evaluations, required CI,
   and document exactly which real provider flows were observed. Fixture
   coverage is not a claim of production provider or migration verification.

Before implementation, Astra must review request completeness, authority,
provider capability differences, data semantics, reachable surfaces and the
verification matrix. Record corrections here and resolve blockers first.
