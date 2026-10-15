# Clients identity assignment

## Decision and scope

An observed email address, phone number, or provider-scoped sender ID belongs to
one Clients contact in one selected team. A Clients contact groups channel
identities and conversation history; it is not a sign-in account or a second
customer profile. The selected CRM owns person, business and location records. UOA
continues to own Nessie users, authentication, organisations, and teams.

Assignment is a decision about **one observed identity**, not every identity
on its contact. It can point to a CRM person, business or location. A
business-only assignment is valid when the sender's name is unknown. Assigning
a business or location does not invent a person or an employment relationship.
When a person and workplace are known, each concurrent or past position is a
separate native CRM affiliation with its own business or location, role, title
and dates.

Contact merge remains a separate, reviewable operation. An assignment never
merges CRM records. If a person assignment moves one identity into an existing
contact group for that CRM person, its conversation follows that identity;
siblings keep their own assignments and history. A person record already linked
to a contact can still supply that contact's display name while old whole-contact
links are migrated or explicitly resolved.

## Where a person acts

| Place | Doorway | What the person sees |
| --- | --- | --- |
| Clients → Inbox → conversation → Customer details | Assign beside the exact sender address or number | Current owner, person/business chooser, and review before save |
| Clients → Contacts → contact | Assign or Change on each identity row | All observed identities, their separate owners, and the conversations they carry |
| Clients → person/business/location record | Assigned addresses and numbers → View contact | Reverse list of channel identities linked to this CRM record, with a route to the exact identity |
| Clients → business/location → People / person → Affiliations | Add affiliation | Multiple current and past CRM positions, each with role and dates |

The chooser searches the selected team's CRM for people, businesses and locations. Results
name their type and show distinguishing context. A suggested person is offered
as a choice, not silently accepted. The user can create a person, business or location
through the existing CRM form, then reviews the exact identity and destination
before confirming. Remove assignment uses the same review. Empty search,
restricted CRM access, no CRM authority, concurrent change and temporary
provider failure have distinct visible states. The selected team is already
fixed by the session. An open form receives team-scoped WebSocket hints,
refreshes the contact, preserves the draft and requires a new explicit review
before saving against the latest revision. The same hint refreshes a contact
being viewed, its CRM reverse list and the conversation customer panel.
Reconnection refetches these reads. Revoked team access stops event delivery
after a bounded entitlement recheck.
Email, SMS and Meta intake publish a content-free team hint after persisting
channel identity changes. A contact's language-policy editor keeps unsaved
changes when a live update arrives, shows the current saved policy and lets
the person use it or keep the draft before saving against the latest revision.

## One service for human and agent work

`CommsContactIdentityAssignment` records the identity, selected authority,
typed target, immutable provider/object snapshot, actor, and request receipt.
The write accepts `requestId`, `expectedRevision`, `expectedTarget`, and
`target`; a transaction checks current team, identity ownership, channel
grants, CRM authority, and target visibility before committing. A repeated
request returns its receipt; a changed identity or CRM authority refuses, so
neither browser nor agent can accidentally overwrite another decision.

The browser endpoint admits a human channel manager. The agent tool enters
through its own authorization boundary and calls the same service with a
verified sponsoring manager and current per-channel agent access. The agent
must search/read before writing, provide the exact identity and typed CRM
record, and pass the observed revision and target. Natural-language meaning
stays with the model; code only checks structural facts and authorization.
Agent writes are attributed to the agent and sponsor, not disguised as a
human click. A scheduled run without a live authorized requester cannot use
the human's CRM visibility.
SMS manager authority and email manager/monitor authority are prepared before
the assignment transaction and rechecked with current channel roles and grants
under its locks. Social channels use the current manager grant and membership.

## Pairing and correction

Provider intake creates a stable identity from transport facts, even before a
name is known. Email normalization does not strip plus tags or dots; phone
normalization requires a valid international number; provider-scoped social IDs
retain their account scope. Invalid or unavailable keys remain unresolved,
never guessed from message text. Existing streams are reconciled in bounded
pages without overwriting a known identity.
The post-migrate reconcile is rerunnable with `pnpm --filter @nessie/api reconcile`.
Public Meta comments currently feed triggers, not a Clients contact or
conversation screen; their author IDs need a separate comment-to-identity
migration and doorway if comments later become contact context.

The ordinary process is: observe a sender → see an unassigned identity →
search the current team's CRM → choose a person, business or location → review the exact
address and target → save. Corrections select that same identity and replace
or remove its assignment. Suggestions can guide a human but cannot silently
claim that an email and phone are the same person. The reverse CRM view makes
the result findable later. Employment and job history are handled in CRM relations, not in
channel identity or UOA membership.

## Verification

The API and intake use focused database/provider tests for team boundaries,
grant refusal, stale writes, idempotency, moves, and backfill. The Admin's
`test:e2e:identity-assignment` drives the real routed interface against
stateful test-only HTTP responses at desktop and phone widths. It checks the
submitted identity and target, person/business/location assignment, removal,
reverse lookup, conversation doorway, no match, conflict, live updates while
viewing and editing, restricted and unavailable records, and lack of
channel-manager standing. The Admin's
`test:e2e:crm-affiliation` creates a native CRM affiliation for a named person
and business, then checks the business People and person Affiliations views for
HubSpot and DeepCRM at desktop and phone widths. The inspected screenshot gallery
is kept in [browser evidence](../testing/clients-identity-assignment/README.md)
and representative images are embedded in the PR.
The browser fixture proves rendered interaction and request construction; it
does not assert a write to a live CRM provider.
