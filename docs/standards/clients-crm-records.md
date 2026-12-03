# Client profiles and native CRM schemas

Clients → Businesses opens `/comms/businesses`. The directory reads the selected team through its live membership and CRM
permissions. An optional team filter must name that same selected team; it
never widens the boundary to other memberships.
Add business creates a record in the authenticated current team's DeepCRM
and opens it. A directory filter never silently redirects creation to another
team, and the creation dialog has no redundant team selector.
Discovery failures show the shared retry state in creation and field management.
Contacts has the Fields doorway for native data definitions; non-person records also expose it in their header. A CRM person's record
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

Definitions and values live exclusively in DeepCRM. Contacts use
the configured customer object. Businesses use its standard `company` object. DeepCRM's live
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
The type picker offers DeepCRM's native types, including plain text without a
separate textarea definition. Archiving hides the field; existing values remain
in DeepCRM. Definition writes require the current team's UOA-aware CRM
administration rule. DeepCRM applies the actual caller's record and field redaction.

The API home is `/api/comms/crm-records/:kind/:provider/:localTeamId`, with
`schema`, `records`, `fields` and `continue` routes. Shared contracts are in
`packages/schemas/src/comms-crm-records.ts`; provider-neutral workflows and
adapters live in `api/src/services/comms/crm-records`. The DeepCRM human-call boundary is reused by the original
contact-summary adapters. Historical HubSpot references refuse active access;
see [the connector-only contract](../hubspot-sync.md). New writes require a human, the existing CSRF gate,
live team entitlement, the selected authority revision and schema fingerprint.
Patches include only changed keys. DeepCRM requires `expected_version`.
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
details use `/comms/records/:provider/:teamId/:objectId/:recordId`. Fields are available from directories and non-person details. Record types
are reachable from the Fields screen and non-person record details. Native custom objects use the same directory,
form, authorization and field editor.

Relationships uses a bounded, labelled picker. The closed field, menu row and
confirmation use one canonical source → relationship → target sentence, with
the current record named and the other endpoint using its catalog label. The URL retains the exact relation ID
and direction; identical labels never collapse distinct definitions or self-link
directions. Self-link paths mark which end is this record. Colliding labels
also show cardinality and available field/inverse labels. If those still coincide, the screen states that the CRM has not
distinguished them. A null endpoint permits a catalog record-type choice; an
endpoint missing from the catalog stays visible with an explanation and no new
record picker. Polymorphic selections and saved rows retain the human
record-type label. Association-write denial hides mutation controls. The shared
record picker requests the selected object type in the current team and filters
returned rows by provider, team, object and authority. Choosing a record shows
the exact link before the existing explicit action and continuation flow.
The relationship variant shows one chosen record with Change, a type-specific
search and Cancel below the results. Cancel preserves the previous choice and
writes nothing. Changing a relationship or starting another choice dismisses
only completed success feedback; pending/partial/confirmation outcomes retain
their existing continuation rules. Unlink explicitly keeps the record. The
record directory remains available on Details and through the original list
doorway; Relationships does not repeat that unrelated navigation action.

Profile roles map person, business, location, affiliation, address, financial
observation and social profile to actual upstream object IDs. Mapping stores
only references and presentation choices, never copied definitions or customer
values. DeepCRM remains the sole schema/record authority. CRM people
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
{time}" or "No conversations linked yet". Overview opens first, followed by
Timeline, Details, Follow-ups and Relationships. Conversations and History appear
once a contact is linked; Affiliations appears when that native object is mapped. Details is the record form, then **Emails and numbers**
(the addresses `GET /api/comms/contact-assignments` names, with Change and
Unlink), then **Languages**, then the newsletter block. Creating a person —
Add contacts, the Contacts plus, or Create a person on a contact not in the
CRM yet — opens this page. The generic record address of the mapped person
object draws the same parts. Business and location records keep their
reverse **Linked emails and numbers** list with View contact.

## Structure, affiliations, hours and observations

Legal business parent and physical location parent are separate many-to-one
relationships. Owned-by and operated-by are distinct many-to-many links.
The standard `person_works_at` relationship is editable from Relationships without
profile setup. Company remains protected in the record form; an explicit native
link or unlink changes it. The provider's `nativeRelationWritable` metadata
distinguishes that link operation from a direct field write. Derived or redacted
references stay protected. An existing employer must be unlinked before linking
another; no generic link silently displaces it, and required references cannot
be cleared. DeepCRM retains the ended link's history and enforces the caller's
current permissions.
Parent replacement previews the displaced visible parent. Traversal is bounded
at 20 levels, 500 nodes and 20 pages; hidden or incomplete evidence fails closed
before mutation. This is cooperative, not a provider-wide atomic cycle guarantee.
DeepCRM replaces through its native link write. Selected turnover uses the same
native relationship machinery.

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
Read-only typed hours show the same schedule as weekday names and clock times,
with the time zone, next-day closings and dated exceptions. Redacted values stay
restricted; arbitrary native JSON is never interpreted as opening hours.

Financial observations retain metric, exact decimal amount/currency, period,
observed date, source and reported/estimated basis. Zero and absent differ;
several periods/sources coexist. Entity and metric are immutable on an existing
observation. Current turnover explicitly selects a turnover observation for
that same business; it never picks the latest-written row or aggregates
currencies, venues or businesses. Socials and labelled addresses are additional
native related records.

## Advanced profile definitions

The machine-only profile setup API reads the live catalogue and offers a reviewable proposal
for native objects, fields, typed relations and presentation choices. Approval
of that proposal is explicit. Conflicts stay visible; setup never overwrites a
conflicting definition or deletes objects that may hold records. Mapping checks
unique actual objects, relation direction/endpoints/cardinality and compatible
native fields; direct mapping writes use those same checks.

Setup persists actor-bound steps, compatibility fingerprints, receipts and
encrypted continuations before writes. Every step is re-read before completion.
Expiry, revoked administration, schema changes, policy approval and unknown
outcomes stop for fresh review or explicit resume; no automatic rollback or
blind retry is performed. DeepCRM reference definitions create their backing
relation atomically; hours use a bounded native JSON schema. Generic object
definition retains native confirmation.

Completed object definitions, model setup/mapping and relationship writes emit
structural audit events without record values. Repeatable provider, PostgreSQL
and browser coverage is in [the testing guide](../testing/clients-crm-records.md).

### Standard record types are installed automatically

DeepCRM's `standard_crm` template holds people and companies only. Locations,
affiliations, addresses, financial observations and social profiles are
Clients objects (`nessie_location` and the rest in `profile-definitions.ts`),
so a team gets them from Nessie, not from the template. The team's own CRM
administrator installs them without doing anything: their first Clients read
(`GET /api/comms/crm-authorities`, a role directory such as Locations, or a
profile catalog read, from the page or a public MCP tool) runs
`createCrmProfileProvisioning().ensure` as that person. New teams and teams
that predate a record type are handled the same way. The products list does
not run it, so the shell read stays quick.

It only adds. Every object and field is read from the live schema first;
existing objects are reused by key, an existing role mapping is kept, and a
conflicting definition is left alone. Each write carries a stable idempotency
key, and the outcome is always read back from the live schema, so a rerun
after a lost response or a failure part-way finds what was already created and
adds nothing twice. The mapping it saves passes the same checks as an
administrator's own mapping, and the installation is audited as
`comms.crm.model_installed` with `automatic: true`.

Authorization is unchanged. Only a person acting directly who passes
`canConfigureTeamCrm` for the team provisions; a member, an agent's run
carrying a person, a HubSpot team and a team whose administrator is running a
manual setup are skipped without a CRM call. DeepCRM still applies that
person's own policy. A native confirmation or policy approval is never
answered automatically: the attempt stops there. `profileSetup.automatic`
records the model version, the time and the outcome (`complete`, `partial`,
`conflict`, `approval_required`, `refused`, `failed`). A stopped attempt is
tried again by the next administrator read after 10 minutes for a failure and
6 hours for a conflict, approval or refusal; a `partial` attempt (the 25-second
budget ran out) continues on the next read. Writing that marker never moves
the authority revision, so open drafts stay valid; a changed mapping does.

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
DeepCRM; existing record values remain intact. Other
provider option metadata and previously archived options are preserved.


Contacts → People owns its lifecycle children directly, has the shared row's
right-hand disclosure ("Show lifecycle stages") and starts collapsed. Its
expansion choice is retained across reloads in the cookie Records' fold used,
so a choice made before People replaced All and Records still holds. There is
no nested Lifecycle subsection. A stage row opens People in that stage
(`/comms/customers?view=people&stage=<key>&team=<team>`), as the Dashboard's
lifecycle tiles do ([one People list](../plans/2026-10-16-clients-people-list.md)).

Stage labels, links and dropdowns read `GET /api/comms/overview/stages`, whose
explicit response contains definitions and styles without customer counts.
The DeepCRM adapter reads live stage metadata under the current viewer;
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

## Person overview and timeline

Contacts opens each person's Overview by default. It shows permitted contact
fields, job title and lifecycle stage, the latest DeepCRM note or interaction,
open follow-ups with their due and reminder times, and current typed relationships.
Overview links to Details, Timeline, Follow-ups and Relationships on this same
record. Add note opens the inline Timeline editor directly through a consumed
`entry=note` navigation intent. Failed writes preserve the draft and its idempotency
key for retry; native confirmations keep the frozen draft readable. Dates follow
the interface locale, and overdue follow-ups carry a text label as well as colour. Generic records whose native type is `person` reuse the same surface.

Timeline reads `crm_record_timeline` with `hops: 0` and activity/note kinds only.
Add note and Log interaction write through `crm_note_add`/`crm_activity_log`;
logging an email records an interaction and does not send mail. DeepCRM remains
the only durable store for these values. Its native policy filters every read
and mutation; attribute redaction is retained and never filled from a display
name or another source. Pages follow upstream cursors and cannot imply that an
inaccessible or failed read is empty. Nessie conversations remain in their
existing Conversations tab; this is not a claim to ingest every channel.

The journal facade binds the current UOA caller, selected team, authority, native
object and record. Writes recheck the authority and schema revision, re-read the
anchor record, and use an idempotency key. Native confirmation is sealed to that
caller, team, record, authority and schema with a fourteen-minute expiry; a
confirmation reauthorizes before replay. No CRM contents are copied into Nessie
identity or task records. Relationship context uses native directional labels,
visible linked records and cursor pagination; standard person/company links
work without installing a second profile model.

Follow-ups reuse [client tasks](client-next-steps.md), including their recipient-
private in-app reminders. The preview has its own record-scoped query and never
inherits another tab's filters. Add follow-up opens the existing task editor;
completion, rescheduling and reminder history remain in that one task surface.

There is no CRM storage or profile-model onboarding screen or Admin Customer records setup entry. The standard schema,
the standard Clients record types and the exact UOA team link are automatic. Old `/comms/crm-settings` bookmarks redirect
to `/admin/apps/deep-crm` for connection repair; old profile-model bookmarks redirect
to Contacts. Fields still edits native custom data definitions. Advanced profile
installation APIs remain for deliberate machine-only schema administration, not
as a prerequisite for reading or creating people.

Personal record watches and their eye control follow [CRM record watches](crm-record-watches.md).

## Agent and public MCP adapters

Internal `clients_crm_read`, `clients_crm_record_write` and
`clients_crm_schema_write` call the canonical Clients catalogue/record/field
services through the typed internal Clients boundary. This matters for typed
hours: the product field writer creates the native data definition and saves
its hours presentation. Calling only native `crm_attribute_define` would leave
that product presentation unset. No CRM values are stored in Nessie.

Schema writes require the existing frozen per-call human approval and current
CRM administration; record writes keep native policy, authority/schema/record
versions and source-disclosure guards. Product DTO reads conservatively add
the requesting person's private basis because they do not retain every native
visibility marker. That basis cannot be silently treated as team-public.
An explicit live request may authorize a single structured record write, or a
typed Hours field definition/update, from the person's own private sources.
The worker judges the original human request against the exact proposed action
after the ordinary registry, policy and human-approval gates. Unknown or other
private authors, delegated triggers, unattended runs and unrelated private
scopes refuse before that judgement. The exception carries scalars and typed
opening hours; it does not export attached files or arbitrary JSON documents.

### Reads

An agent on a Clients channel reads what is on it in scheduled runs as in a
person's ([reading and writing](clients-meta-channels.md#agents)).
`clients_crm_read` is `safe` and needs no live person; it keeps its explicit
grant. In a scheduled run it reads as the private trigger's current owner.
The worker refuses a run that carries nobody, including a team-wide schedule
(`clientsReadPerson`). The API admits the carried person only when the run is
the fire of an active scheduled or interval trigger of this agent into this
thread, the trigger's saved launch origin names this person in this team, and
the agent holds a Clients channel row there that still stands
(`carriedClientsReader`); the bound-conversation and grant checks are
unchanged. Their UOA authority is then admitted afresh on every call, never
only when the schedule was saved. A person UOA refuses is answered
`CLIENTS_CARRIED_PERSON_REFUSED`; the worker fails the run once as a
requester-identity refusal and moves the trigger to `needs_reauthorization`
with one health alert (`readClientsAsPerson`). The person carries only the
work they approved: a digest of the schedule's instructions and destination,
named for them (`config.carriedAuthority`, `trigger-carried-authority.ts`), is
stored when they create, edit or reauthorise the private schedule on their own
live request. Making a team-wide schedule private also records approval of
its current work and destination. A change without the owner's live approval,
such as a paired agent's edit, leaves the old digest. The schedule keeps
running, but its next carried read finds it does not match, is refused
`CLIENTS_CARRIED_PERSON_REFUSED`, and the trigger moves to
`needs_reauthorization`. The private schedule's owner can reauthorise the
current work explicitly. Without that approval the schedule cannot read
Clients records. Only reads take this arm. Every
record, schema and profile write keeps needing a live person. A record read
keeps stamping `user:<person>`, so a reply built from it stays restricted in a
room with other readers. A customer's wake and an untrusted event's wake never
hold the read.

Authorization is a non-serializable, one-use worker capability, expiring after
30 seconds on a monotonic clock. It binds the original human request and
running invocation, selected team/DeepCRM authority, actor and UOA request,
tool call, operation, values, authority/schema/record revisions and full current
source basis. Immediately before API dispatch it rechecks the original raw
human author/content and non-deletion, invocation, authority and unchanged
call/source binding. It also calls the context controller's current-receipt
capture/admission, which revalidates retained message/document access and
versions through `authorizeContextSources`. Canonical `clients_crm_read` resolves
the native object schema and, for updates, the permitted record display name,
id and current revision. Those server-read facts enter the judgement and are
read and compared again on consumption. A model-supplied target label cannot
substitute for that anchor; a revoked read grant closes the write path too.
The API still rechecks live human authority and native policy/conflicts. No
general team-write exemption, message-sharing flag or durable grant is minted.
The same one-use exact-request/source proof covers canonical template, outreach
preparation/settings and reviewed profile writes. It resolves each family's
current target through that family's canonical read grant, then compares it
again at dispatch. Templates/settings require no CRM binding. Template wording
and HTML retain their canonical limits rather than the photo-write scalar or
16 KiB proposal cap. Profile actions still consume their exact per-call human
approval before this proof; internal native self-confirmation remains refused.
Batch cancellation binds the batch identity/revision, without unrelated
delivery counts, recipient progress or provider timestamps. Canonical service
permissions and customer Send/Resume decisions remain separate. Missing target
read grants, changed evidence or a failed/oversized model judgement refuse;
this mechanism grants no future or general sharing permission.

Advanced profile setup remains machine-only and deliberate.
`clients_crm_profile_read` reads catalogue/status/review; the separately approved
`clients_crm_profile_write` requests install/mapping/safe advance. Public
`nessie_clients_crm_profile_status_get/profile_review/profile_install/`
`profile_mapping_update/profile_advance` expose the same services beside the
ordinary public catalogue. Installation binds the exact reviewed proposal hash
and authority/schema revisions and keeps the canonical administrator check.
The public human-device-grant `profile_advance` may explicitly accept only its
existing reviewed native confirmation through the canonical setup owner/admin
checks. The internal PA adapter cannot self-confirm. No profile setup UI is
restored, and a single typed custom field needs no whole-profile installation.

Directory failures distinguish an unconfigured record type, incompatible live
schema and conflicting setup. A team owner or admin is pointed to the existing
assistant for review, not a removed setup page. Anyone else is told that a team
owner or admin finishes it (`fields.memberErrors`): an unconfigured record type
completes automatically when one of them opens Clients, and a mismatch or
conflict needs their review. A failed empty read never claims there are no
records; the empty-state action returns only after a successful empty read.

### Exact create attempts and lost responses

The public `nessie_clients_crm_record_create` requires a caller-generated UUID
`record.idempotencyKey`. The browser persists that UUID with the exact original
body before dispatch. A retry keeps its authority/schema revisions, values and
target; it never silently substitutes a new key or edited payload. Internal
record creates accept no model-supplied key. The worker seals canonical create
arguments in its committed `RunToolEffect.argumentsHash`; the API verifies that
hash and its running run/dispatched tool, then uses the server-generated effect
row id as a separate attempt namespace.

`CommsCrmCreateAttempt` is product operation metadata, not a CRM record copy: it
stores principal/team, immutable input hash, original authority/native object
anchor, state and resulting native record id. These fields contain no CRM
values or human profile. A pending confirmation additionally retains encrypted
operation intent as described below. Receipts survive authority changes and are deleted only
with their owning tenant/team. A known exact attempt rechecks the current human
and native schema/visibility and may reconcile the same native idempotency key
despite a cache-only authority revision bump. Fresh writes still require the
current authority revision. Changed values, targets, key collisions, actual
authority switches, revoked access and expired uncertain attempts refuse.

Completed attempts read the original native record; they do not call Create
again. Pending attempts replay only inside a conservative 23-hour bound within
DeepCRM's documented 24-hour contract. A native network miss gets one exact-key
reconciliation; worker/API connection loss gets at most one identical retry.
After unresolved losses the outcome remains unknown. The ordinary effect ledger
never blindly replays an unknown dispatch or mints a second key; generic crash
recovery is not claimed by this bounded transport behavior.

Only an explicit `error.details.createAttemptState: "not_applied"` proves the
attempt never reached native dispatch and lets a form release its frozen body.
Ordinary status/error codes are not that proof. Native approvals/confirmations
remain human decisions; a retained continuation carries the create receipt id.
After an uncertain confirmation response, retry the original create body first
to read/reconcile its accepted result. No automatic confirmation is performed.

An initial native-confirmation response can itself be lost. The receipt keeps
the already sealed product token with its original 14-minute expiry. That
encrypted pending-operation intent contains the original arguments, including
values, solely to finish this exact requested operation; it is never a record
authority, cache or value-read surface. Exact-body recovery rechecks current
rights, authority/native anchor and schema, then returns the same token and
message without another native mutation/challenge or renewed expiry. A known
create confirmation tolerates only cache revision drift, with that same exact
receipt and sealed original input hash; actual authority/schema changes refuse.

Successful finish clears the pending token immediately. Its original expiry
ends all use; the existing cluster-locked API approval maintenance pass clears
expired ciphertext every 60 seconds while the API/database are available.
During downtime it remains encrypted and unusable until the next successful
pass. Only the token is removed; the attempt and unresolved outcome remain.
An expired challenge gives a named refusal and never starts a fresh create.

Typed field presentation is staged in that exact operation until native success.
Failed or still-pending Hours definitions do not change the saved presentation
or authority cache revision. Successful direct or confirmed definitions save
the native definition and then its typed presentation through the same finish.

Hours-schema equality uses canonical JSON object keys, since JSONB may reorder
them. A changed contract stays ordinary JSON. If a native Hours definition
committed but its response was lost, a fresh reviewed schema request can finish
presentation only when the existing stored custom field exactly matches its
key, label, description, multiplicity, required/default/unique state and Hours
JSON contract. It never redefines, deletes or adopts a mismatched field.

An uncertain recorded human Confirm is reconciled with that same sealed
continuation, original expiry and native idempotency key, not an unconfirmed
Create whose preflight could issue another challenge. The recorded exact human
decision remains mandatory; no first-time automatic confirmation is introduced.

### Native decisions through public MCP

`nessie_clients_crm_record_confirm` passes only the explicit confirmed sealed
product continuation to this same service. The separate
`nessie_clients_crm_object_confirm/relation_confirm/journal_confirm` tools use
their own canonical sealed continuation families. Each requires an explicit
human confirmation and rechecks the original actor/subject, selected team,
native target, current authority/schema and expiry. They accept neither raw
native invocation nor interchangeable tokens. The separate
`nessie_clients_crm_decision_list/get/answer` adapters read and answer only
`deepcrm.tool.continue` requests through the canonical approval service. They
keep selected-team visibility, current human UOA role, exact original person
for confirmation and required different admin/owner for approval. The model
cannot substitute frozen arguments or raw request state. Generic tool,
publication and customer-send decisions are outside this surface; no internal
assistant can use it to self-approve.

Ordinary record creation persists a caller/team/authority/object-scoped draft
before sending. Its attempt holds the original authority version, schema
version, values and UUID idempotency key. Cache-only authority revision changes
and remounts retain that exact attempt; the details stay locked and Retry
replays the original body. A blocked local recovery write prevents dispatch.
Only a completed record result clears it. An error releases it for correction
only with explicit `details.createAttemptState: 'not_applied'` proof, never by
status or error-code inference. Unknown outcomes and pending human approval
remain frozen. Dismissing confirmation retains its continuation for reopening;
it never confirms or creates a new attempt automatically.

Before an explicit native Confirm, the same draft durably marks the attempt as
requiring reconciliation. If that confirmation's response is lost, the form
and a later remount offer Retry of the original create body/key before another
Confirm. A recovered done result opens the original record; a still-pending
human decision retains the original continuation. A transport error alone
cannot authorize a second native confirmation.

The Add contacts → By hand host uses the same recovery state for its existing
footer button: it says Retry while the submitted create remains uncertain.
List-choice validation does not block reconciliation of an already submitted
native record; list membership remains a separate post-create step.

A failed required local draft write keeps the entered values editable and sends
no create. Its message tells the person to keep the window open and try again;
it never claims those unsaved values will survive closing or shows an exception.


## Soft deletion and restoration

The same Clients directory and record detail own active and deleted records.
People has a Deleted action into its native person directory. Every generic
record directory uses URL-backed `state=active|deleted`, and note/activity
Timeline entries link to their native object/record detail. Deleted details are
read-only and offer Restore. There is no erase or local CRM-value store.

The human record API accepts `recordState=active|deleted` on a directory and
`includeDeleted=true` on a detail. Defaults remain active. The DeepCRM adapter
uses exactly `crm_records_query.record_state` and `crm_record_get.include_deleted`;
deleted rows must return `deleted_at`, mapped to optional nullable `deletedAt`.
Upstream cursors bind record state. No search, history or guessed-id fallback
substitutes for this contract. Deploy the upstream contract first.

Record `/delete` and `/restore` writes require explicit confirmation, current
authority/schema/record revisions and an exact visible native record UUID.
Both use fresh human UOA delegation under the selected local team's actual
external organisation/team. Delete sends `expected_version`; Restore uses the
native `{ id }` contract. The native policy remains authoritative for permissions,
relationship restriction/cascade and restore conflicts. Independent notes are
not erased with their person.

Native continuation tokens bind caller/subject, local scope, native object,
record version, authority configuration (including external organisation/team),
schema and expiry. Continuations reauthorize and reread the exact record before
accepting. The record schema carries a value-free authority-configuration fingerprint,
including the actual external organisation/team, in `authorityBinding`. Browser
recovery keys include that fingerprint, native object, record UUID and reader;
a changed source cannot reconcile a previous source’s unknown outcome. The
reconciliation response must carry that same authority fingerprint and local
team/provider/object identity before its state can resolve the pending action.
The browser tab retains only operation metadata and the sealed token;
closing a pending card does not claim cancellation or success. A lost response
freezes further mutations and offers a fresh include-deleted read of the same
record. Only the observed requested state resolves it. An unchanged, failed or
denied read leaves the outcome unknown; it never resends the mutation. A
browser storage failure prevents dispatch.
Deleted detail reuses the record's typed field renderer in read-only mode,
including redaction, opening hours and named reference links, without mutation
controls or raw native reference identifiers.


### MCP

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_crm_record_list` | `clients_read` | List active records by default. Set `recordState: "deleted"` to list deleted records. |
| `nessie_clients_crm_record_get` | `clients_read` | Read the record and its revisions. Set `includeDeleted: true` to read a deleted record or verify the outcome of a lifecycle change. |
| `nessie_clients_crm_record_delete` | `clients_write` | Soft-delete an active record with `confirmed: true` and its current authority, schema and record versions. |
| `nessie_clients_crm_record_restore` | `clients_write` | Restore a deleted record with `confirmed: true` and its current authority, schema and record versions. |
| `nessie_clients_crm_revisions_get` | `clients_read` | Read only the authority and schema revisions a write needs. |
| `nessie_clients_crm_records_bulk_upsert` | `clients_write` | Queue 1–10,000 rows matched on a unique field as one write. |
| `nessie_clients_crm_records_bulk_status_get` | `clients_read` | Read a bulk upsert's task and, once completed, its per-row result. |

A person can use `nessie_clients_crm_record_confirm` to answer a sealed native
confirmation. Use `nessie_clients_crm_decision_answer` for a native decision
returned by `nessie_clients_crm_decision_list`. If the provider only returns a
blocked approval state, review it in the CRM. For a lost delete or restore
response, read the record with `includeDeleted: true` to check its state.

### Write revisions and bulk upsert

Every record write moves the team's `authorityVersion` on, so a writer needs
fresh revisions before each write. `nessie_clients_crm_revisions_get` (REST
`GET …/revisions`) returns only `authorityVersion` and the object's
`schemaVersion`, with its team, provider, object and authority ids; the object
schema stays the read for fields and value rules.

`nessie_clients_crm_records_bulk_upsert` (REST `POST …/records/bulk-upsert`)
queues 1–10,000 rows of one object (at most 8 MiB of values) as DeepCRM's
`crm_records_bulk_assert`, upserting on one `matchField`: a unique, writable,
single-value field that every row carries. It is one write under one
authority/schema revision: the same team visibility, authority lock, revision
checks and `clients_write` scope as a record create, and it moves the revision
on once. Only a person acting directly may run it; an agent actor and a HubSpot
team are refused (`CRM_UNAUTHORIZED`, `CRM_BULK_UNSUPPORTED`). Every row is
checked against the live schema and the profile rules before anything is sent;
the first refused row names its `rowIndex` and nothing reaches the CRM.
Linked-record (reference) fields are refused in bulk
(`CRM_BULK_REFERENCE_UNSUPPORTED`), because each linked record needs its own
visibility check; link them with `nessie_clients_crm_relation_write`. DeepCRM's
native policy then decides each row. The UUID `idempotencyKey` replays the
same task for an identical body; a changed body under that key is
`CRM_BULK_ATTEMPT_CHANGED`. The audit entry
(`comms.crm.records_bulk_upserted`) names the task, row count, match field and
field keys, never values.

`nessie_clients_crm_records_bulk_status_get` (REST
`GET …/records/bulk-upsert/:taskId`) reads the task as the same person
(`tasks/get`, then `tasks/result` once completed, signed as a human request with
no tool binding): created and updated counts, `failedCount` and up to 500
failed rows by index. DeepCRM answers a task outside the team as not found
(`CRM_TASK_NOT_FOUND`). DeepCRM has no bulk update by native record id, so a
bulk change to existing records matches them on a unique field.

### Human approval limit

Native `confirm` continuations are supported and sealed as above. Native
`approval` elicitation is **unsupported in the human record UI**: the existing
provider boundary returns `approval_required` and discards its `requestState`.
The browser retains only the truthful blocked result after reload. It cannot
resume, approve or reject that upstream approval, and Check record only reads
the actual record state. A matching observed deleted/active state is not proof
that this approval was accepted. The UI directs the person to a different
eligible CRM administrator for a separate review of the record.

Canonical Nessie ApprovalRequest currently requires an agent or agent-access
credential requester. Supporting ordinary human requesters and delivering their
native approval to the eligible different administrator is a future canonical
extension. Do not invent an agent requester, transfer a confirmation's authority,
add local CRM authority or use a privilege fallback. An opaque sealed approval
state could be retained as operation intent, but that alone would create no
eligible recipient or approval doorway; this change does not add that contract.

Native schema errors use the same canonical DeepCRM payload classifier as record reads: policy denial remains denied, a missing native object remains not found, and unknown upstream failure remains an upstream error. Finance context does not reinterpret all schema errors as an outage.

## Name search and primary-field redaction

The canonical DeepCRM adapter queries the explicit scalar text or personal-name primary attribute with the native contains operator. That attribute participates in native query policy admission and record-set visibility. Unsupported primary types refuse search. Full-text index membership is not used for the CRM directory or its Finance consumers. Browsing keeps the native page/cursor contract. A primary-redacted record projects its permitted native ID as its derived label; protected primary values cannot reappear through display_name. The shared picker also masks cached labels/callbacks and fences catalog authority revisions.
