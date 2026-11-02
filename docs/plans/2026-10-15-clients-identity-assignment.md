# Clients identity assignment

## Decision and scope

An observed email address, phone number, or provider-scoped sender ID belongs to
one Clients contact in one selected team. A Clients contact groups channel
identities and conversation history; it is not a sign-in account or a second
customer profile. The selected CRM owns person, business and location records. UOA
continues to own Nessie users, authentication, organisations, and teams.

Assignment is a decision about **one observed identity**, not every identity
on its contact. The interface calls it **linking** an email or number to a
record — "Not linked", **Link**, **Change**, **Unlink** — while the service,
its tables and its API keep the name assignment. It can point to a CRM person, business or location. A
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
| Clients → Inbox → conversation → Customer details | `casey@acme.example → Casey Morgan · Change`, or `→ Not linked · Link` | The record each exact sender address or number is linked to, and the link dialog |
| Clients → Contacts → contact → Emails and numbers | Link or Change on each row; Unlink in the row's … menu | All observed identities, their separate links, and the conversations they carry |
| Clients → person/business/location record | Linked emails and numbers → View contact | Reverse list of channel identities linked to this CRM record, with a route to the exact identity |
| Clients → business/location → People / person → Affiliations | Add affiliation | Multiple current and past CRM positions, each with role and dates |

The link dialog is one step, titled "Link casey@acme.example to…": a search
over the selected team's CRM people, businesses and locations, with the
contact's suggested person first while nothing is typed. Results name their
type ("Suggested match", "Person", "Business", "Location") and show
distinguishing context. Pressing a result is the decision: it links and the
dialog closes. Once something is typed, **New person "…"**, **New business "…"**
and, where the CRM maps locations, **New location "…"** sit under the results;
each opens the existing CRM form prefilled with the search text, and the
created record is linked at once. A contact with several addresses opened
without one (`?link=1`) first lists them; choosing one goes to the search, and
closing is the way back. **Unlink** sits in the address row's … menu beside
Move to a new contact and acts without a confirmation, because linking again
undoes it. Empty search, restricted CRM access, no CRM authority, concurrent
change and temporary provider failure have distinct visible states. The
selected team is already fixed by the session.

Every write carries the contact revision and the address's link as they were
when the address was chosen. A change made meanwhile — by another person, an
agent, or a live update that refreshed the screen — is refused rather than
overwritten: the dialog says "This contact just changed. Try again.", reloads
the contact, and the next press is judged against what it holds now. An open
dialog receives team-scoped WebSocket hints and refreshes the contact behind
it. The same hint refreshes a contact being viewed, its CRM reverse list and
the conversation customer panel.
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

The ordinary process is: observe a sender → see "Not linked" beside the
exact email or number → Link → search the current team's CRM → press the
person, business or location. Corrections select that same identity and
replace (Change) or remove (Unlink) its link. Suggestions can guide a human but cannot silently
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
viewing and editing, restricted and unavailable records, lack of
channel-manager standing, Unlink from the row menu, creation prefilled from
the search, and the choose-an-address step. The Admin's
`test:e2e:crm-affiliation` creates a native CRM affiliation for a named person
and business, then checks the business People and person Affiliations views for
HubSpot and DeepCRM at desktop and phone widths. The inspected screenshot gallery
is kept in [browser evidence](../testing/clients-identity-assignment/README.md)
and representative images are embedded in the PR.
The browser fixture proves rendered interaction and request construction; it
does not assert a write to a live CRM provider.
