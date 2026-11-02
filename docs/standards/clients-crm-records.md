# Client profiles and native CRM schemas

Clients → Businesses opens `/comms/businesses`. The directory reads every CRM
team the person is entitled to see, with an explicit team filter for paging.
Add business creates a record in the authenticated current team's selected CRM
and opens it. A directory filter never silently redirects creation to another
team, and the creation dialog has no redundant team selector.
Discovery failures show the shared retry state in creation and field management.
Each record has Fields; Contacts has the same doorway. A CRM person's record
is the one page about that person: its fields beside every email and number
linked to it, the linked contact's languages, conversations and history, and
a second linked contact named as a possible duplicate (see
[the person page](#the-person-page)). The contact group remains only a set of
channel identities and handling history.
Addresses and numbers are assigned individually to a CRM person or business;
business-only assignment is supported before a person's name is known. CRM
Affiliations express employment or other person-business roles, separately
from channel assignment. See [identity assignment](../plans/2026-10-15-clients-identity-assignment.md).
For a DeepCRM team without a newer profile mapping, the link picker uses that
team's configured customer object as its person target. A target without a
mapping does not leave the search waiting indefinitely.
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

One set of record fields (`CrmRecordFields`) uses live `CrmObject` field
metadata for every native object, both where a record is added
(`CreateCrmRecordForm`) and where it is edited (`CrmRecordForm`).
Text, long text, numbers, booleans, dates/times, email, phone, URLs and choice
fields have typed controls. Multiple values have individual typed controls or
a multiple-choice selector. `personal_name` uses the CRM's full-name shape.
Names, addresses, exact decimal amount/currency values and opening hours use
structured controls. References select visible records with actual native
object IDs. Bounded JSON Schema produces a typed form in DeepCRM; unsupported
schemas, malformed original values, derived fields and redacted values remain
readable where authorized and cannot be round-tripped. Editing one composite
member retains unrelated native members. There is no raw JSON editor or remote
schema fetch. Required profile fields cannot be cleared through a value edit
or a relationship unlink.

An existing record saves as it changes ([design system](design-system.md));
the record page has no Save button and keeps no draft. A select, a yes/no or
a linked record saves when it is picked; typed and multi-part fields (a name,
an address, an amount, opening hours, a list of values) save once the person
rests, leaves the field or presses Enter in it. Each write sends only the
changed keys through the record PATCH with the record, authority and schema
versions last read; the form reads them again after its own write moves them
on. A value that breaks its field's rule — a required field emptied, a
malformed email — is held, with the rule under that field, and sent once it
holds. A refused write draws its fields back to what the CRM holds, except a
long text, which keeps what was typed for Retry; a refusal because somebody
else changed the record, the authority or the schema reloads the live record
and the one status line says "Updated by someone else just now". A DeepCRM
confirmation, a policy approval or a half-done replacement shows above the
fields: Confirm sends the frozen write, Cancel sends nothing and puts the
field back. Fields the person is not editing follow the live record, and a
field stays where it was placed while the page is open. Adding a record keeps
its draft and its create button.

Custom fields are defined, relabelled, described, given additional/relabelled
choices or archived from `/comms/fields/:kind`. Keys, types and multiplicity
are immutable. System and mapped identity definitions are protected. Choice
updates retain provider-specific metadata and hidden/archived options.
An edit to a label or description leaves the choice configuration untouched;
adding or relabelling choices preserves historical option metadata; options
removed from the form are archived or hidden rather than deleted.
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

## Owning surfaces and record identities

Clients has standalone Dashboard, Businesses, Locations and Channels items.
Inbox and Contacts are uppercase disclosure sections with independent chevrons;
only their child rows navigate. The Contacts plus opens the same current-team
creation form as Add client. Directory team filters are explicit read filters.
An in-context creation reauthorizes its originating record's scope, names that
record and retains its draft under a stable parent/relationship key.

Businesses exposes Details, Structure, Locations, People and Relationships.
Locations exposes Details, Structure, People and Relationships. A CRM person's
Affiliations panel lists accessible affiliations. People/Affiliations and
Locations panels offer creation of those records; unrelated creation actions
belong to Relationships. Every related row and typed
reference opens the same owning detail. The Locations directory and
`/comms/objects/:provider/:teamId/:objectId` are additional doorways; generic
details use `/comms/records/:provider/:teamId/:objectId/:recordId`. Fields and
Client profile setup are available from directories and detail. Record types
are reachable from both surfaces. Native custom objects use the same directory,
form, authorization and field editor.

Profile roles map person, business, location, affiliation, address, financial
observation and social profile to actual upstream object IDs. Mapping stores
only references and presentation choices, never copied definitions or customer
values. The selected CRM remains the sole schema/record authority. CRM people
are customer records, separate from UOA's sign-in identities and memberships.
Query keys, drafts and mutation results are fenced by signed-in identity, team,
authority/revision, object and record. A newly selected identity cannot reuse an
old private response or submit its old draft. Two deliberate exceptions keep a
record editable across the revisions its own saves create: while a record is
read at a new revision, the same reader's read of the same record at the
previous one stays on screen, and the record form's write results are fenced
by everything except the revision.

## The person page

`/comms/customers/:provider/:teamId/:recordId` is a CRM person's record and
who they are in Clients ([People list](../plans/2026-10-16-clients-people-list.md) §2,
[surfaces](../plans/2026-09-28-comms/contact-identities/surfaces.md) §3a).
Its title row carries the linked contact's tile (the record key's when none
is linked); under the rule, "Reached through {n} channels · last active
{time}" or "Not reached yet"; its tabs are Details · Conversations ·
Affiliations · Relationships · History, Conversations and History only once a
contact is linked. Details is the record form, then **Emails and numbers**
(the addresses `GET /api/comms/contact-assignments` names, with Change and
Unlink), then **Languages**, then the newsletter block. Creating a person —
Add contacts, the Contacts plus, or Create a person on a contact not in the
CRM yet — opens this page. The generic record address of the mapped person
object draws the same parts. Business and location records keep their
reverse **Linked emails and numbers** list with View contact.

## Structure, affiliations, hours and observations

Legal business parent and physical location parent are separate many-to-one
relationships. Owned-by and operated-by are distinct many-to-many links.
Parent replacement previews the displaced visible parent. Traversal is bounded
at 20 levels, 500 nodes and 20 pages; hidden or incomplete evidence fails closed
before mutation. This is cooperative, not a provider-wide atomic cycle guarantee.
DeepCRM replaces through its native link write. HubSpot replacement persists a
scoped structural intent: a confirmed unlink advances the revision, ambiguous
results are re-read, and an incomplete replacement exposes Resume replacement
after reload. Resume rechecks actor, authority, schema, both targets and parent/
observation semantics. It does not repeat an unlink already observed complete.
The short-lived journal contains IDs/status, never record values. Unrelated
native labels are retained. A new operation cannot overwrite a live pending
replacement. Selected turnover uses the same replacement machinery.

An affiliation is a native record with one person and a business or location,
role/title, optional start/end dates and preference. Concurrent and repeated
affiliations are allowed. End affiliation sets an end date, preserving its
record and links. People lists open the position for correction and offer Add
affiliation; they do not offer generic Link or Unlink controls for its required
person, business or location relationships. The affiliation form shows the
linked person, business or location, role, title and dates. Its editable record
name starts with the selected person's name alone; changing that label does not
rename the linked person. Agent creation accepts an optional affiliation name
and uses the same default. Recording a past position does not require
opening More fields. Unlink cannot clear a required
person or the last business/location. Date ordering is validated.

The CRM person's Affiliations tab reads every mapped person-affiliation relation
in the selected team, then reads the linked native records with the viewer's CRM
permissions. It shows the business and location, title, role and date range,
grouped as current, upcoming and past. A past end date never removes the record
or its link. The tab offers Add affiliation and each position opens its native
record for correction. An inaccessible record's values are never rendered; a
partial read is stated instead of presenting the visible subset as complete.
The agent's affiliation create action accepts optional title, role, location
and calendar start/end dates. It permits another period or role for the same
person and business, while refusing an exact duplicate of the same position.
The Clients agent affiliation tool checks the exact person-business pair and
refuses a current duplicate; the manual CRM relationship surface still permits
distinct concurrent roles when a person intentionally records them.

Hours retain IANA zone, local weekday intervals, unknown/closed/24-hour states,
overnight end-day offsets and dated full-local-day exceptions. An exception
replaces the complete local date, including the preceding overnight tail.
Overlaps, invalid calendar dates and malformed zones are rejected. Changing
zone retains wall times. This surface does not infer open-now.

Financial observations retain metric, exact decimal amount/currency, period,
observed date, source and reported/estimated basis. Zero and absent differ;
several periods/sources coexist. Entity and metric are immutable on an existing
observation. Current turnover explicitly selects a turnover observation for
that same business; it never picks the latest-written row or aggregates
currencies, venues or businesses. Socials and labelled addresses are additional
native related records.

## Additive profile setup

Client profile setup reads the live catalogue and offers a reviewable proposal
for native objects, fields, typed relations and presentation choices. Approval
of that proposal is explicit. Conflicts stay visible; setup never overwrites a
conflicting definition or deletes objects that may hold records. Mapping checks
unique actual objects, relation direction/endpoints/cardinality and compatible
native fields; direct mapping writes use those same checks.

Setup persists actor-bound steps, compatibility fingerprints, receipts and
encrypted continuations before writes. HubSpot association pair, user label and
limit are separate steps, including companies-to-companies. Composite intent
is saved before native property creation so restart can verify its encoding.
Every step is re-read before completion. Expiry, revoked administration, schema
changes, policy approval and unknown outcomes stop for fresh review or explicit
resume; no automatic rollback or blind retry is performed.

HubSpot custom objects/associations depend on actual portal permissions and
capabilities. Unauthorized, unsupported and temporary failures are distinct;
there is no local schema fallback. Composites use explicitly encoded native
string properties. Unrepresentable primitive arrays and arbitrary new JSON/
reference property definitions are not offered as native field types. Typed
relations use association setup and the relationship surface. DeepCRM reference
definition creates its backing relation atomically; hours use a bounded native
JSON schema. Generic object definition retains native confirmation.

Completed object definitions, model setup/mapping and relationship writes emit
structural audit events without record values. Repeatable provider, PostgreSQL
and browser coverage is in [the testing guide](../testing/clients-crm-records.md).

## Lifecycle stages

Contacts' Lifecycle stage dropdown filters the list and offers **Edit those
lifecycle stages** to team CRM administrators. The same control is used for a
record's lifecycle field. The shared dialog lists the live stages, one row
each: its mark, its name, its colour swatch and Remove. Pressing a name starts
inline text editing, pressing its mark opens the icon choices (the existing
signpost remains the default), and the swatch opens the OS colour picker. The
stages save as they change ([design system](design-system.md)): a rename when
the name is left, on Enter or once typing rests, an icon or colour as it is
picked, an added or removed stage at once. Each write sends the whole stage
list with the authority and schema versions it was judged against, re-read
after the dialog's own write; a refusal because the CRM changed meanwhile
reloads the live stages and says "Updated by someone else just now". A list
with no stage or an unnamed stage is held, with its rule shown, until it
holds. A provider confirmation shows inline with Confirm. The dialog has only
Close.
Creating a record keeps schema administration on the directory's dropdown.

Stage keys stay stable through renames. Removing an option archives it in
DeepCRM or hides it in HubSpot; existing record values remain intact. Other
provider option metadata and previously archived options are preserved.
HubSpot's option permission is independent of its protected property definition;
lifecycle writes send only options, and presentation-only changes need no CRM write.
At least one stage remains and the lifecycle reader supports at most 30.
Names and record assignments live only in the CRM. Nessie's existing
`profileModel.optionStyles` stores only product presentation keyed by object,
field and option, with validated icon identifiers and hexadecimal colours.
These styles reach the sidebar and Inbox pills through the stage-definition read;
completed saves advance the authority revision across replicas and invalidate
CRM, Contacts, lifecycle, conversation and stage-count reads in the browser.
The normal team schema-administration and revision gates also cover this editor.

Contacts → People owns its lifecycle children directly, has the shared row's
right-hand disclosure ("Show lifecycle stages") and starts collapsed. Its
expansion choice is retained across reloads in the cookie Records' fold used,
so a choice made before People replaced All and Records still holds. There is
no nested Lifecycle subsection. A stage row opens People in that stage
(`/comms/customers?view=people&stage=<key>&team=<team>`), as the Dashboard's
lifecycle tiles do ([one People list](../plans/2026-10-16-clients-people-list.md)).

Stage labels, links and dropdowns read `GET /api/comms/overview/stages`, whose
explicit response contains definitions and styles without customer counts.
Both provider adapters read their live stage metadata under the current viewer;
this operation never queries or counts customer records. The Dashboard and
expanded Contacts People branch separately read the counted lifecycle summary.
Counts are supplementary: stage links appear while those counts are pending.
Inbox stage counts remain open-conversation counts, not CRM totals. Folded
Lifecycle and People branches keep their disclosure doorway but do not start
hidden stage/count reads. A cold expanded branch uses the shared menu loading
state; a cold provider failure offers Retry instead of an empty stage list.

Definition and counted-summary readers have independent, bounded 60-second
memory caches with concurrent-request coalescing. Keys include the viewer,
selected team, organisation, authority and its revision. Every hit rechecks the
current visible authority; no CRM data is added to the browser reload snapshot.
Inbox list contact/stage enrichment runs beside independent database reads;
selected-stage filtering still waits for the CRM's visible matching contacts,
and delivery status still waits for the latest-message read. A normal background
refresh keeps current rows; a transient refresh failure retains those rows with
an explicit refresh notice and Retry. Inbox and Contacts place that notice
outside their scrolling lists so it remains visible on long lists. Cold errors
still say the list could not be loaded. A provider's typed `unavailable` answer
is a failed stage read, so it
does not overwrite the query's last valid definitions. Removed configuration
or a team-choice requirement replaces old choices. An access refusal hides
old choices in every consumer, including dropdowns. A metadata 401, 403 or 404
shows an access-denied note without Retry, while preserving the disclosure
doorway. Transient stage failures distinguish a failed refresh from a cold read.

Operational next steps and their person assignments, optional reminders, history,
Tasks home and per-record doorway follow [client next steps](client-next-steps.md).
CRM record values remain provider-owned.
