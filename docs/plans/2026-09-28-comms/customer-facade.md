# Customer facade implementation

Clients stores one selected `CommsCrmAuthority` per Nessie organisation and team,
bound to the exact UOA organisation/team IDs when that team uses UOA. An
unbound installation uses its local organisation/team IDs for a dedicated
HubSpot portal. DeepCRM requires the UOA binding. Switching a provider after
customer links exist is refused pending a reviewed migration.

`/comms/crm-settings` lets a team owner or admin select DeepCRM or HubSpot.
DeepCRM asks for the live customer object type and display-name attribute
mapping, prefilled from DeepCRM's standard CRM template (`person` / `name`)
and checked against the server's key pattern before anything is posted. There
is no per-person connection: every reader reaches DeepCRM with their own UOA
sign-in, carried as Nessie's app key plus a UOA delegation for the selected
UOA organisation and team and a signed context attesting a human caller
([MCP connectors](../../standards/mcp-connectors.md), "DeepCRM endpoint").
Saving runs the first DeepCRM call as the saving owner or admin: it
provisions the team's DeepCRM tenant, applies the `standard_crm` template when
the chosen object type is one of its types and missing, and refuses a mapping
that names an object or attribute the tenant does not hold, on that field. The
page is the save mutation's only failure surface: it names each refusal
(DeepCRM not set up on this instance, UOA binding missing, linked customers, a
mapping field, a refused sign-in) instead of the admin's generic mutation
toast, and a DeepCRM refusal is never worded as a HubSpot token problem. The
seeded public `deep-crm` catalog endpoint is the instance's
`NESSIE_DEEPCRM_MCP_URL`, defaulting to `https://api.deepcrm.live/mcp`.
DeepCRM verifies the delegation and applies that person's role, record
visibility and redaction on each tool call. Direct human calls carry no
invented agent/run identity.

DeepCRM remains a separate service. Hosted Nessie uses the existing hosted
endpoint; a self-hosted Nessie operator installs DeepCRM separately and sets
the trusted, instance-level HTTPS `/mcp` URL before seeding the connector.
The chosen URL is checked at authority selection and at every customer call;
no request can supply another endpoint. An endpoint change needs no
reconnection: readers carry their own UOA sign-in to whichever endpoint the
instance names. (The catalog entry's generic OAuth instance lifecycle —
reseeding, callback promotion, probe settlement — is unchanged and described
in [MCP connectors](../../standards/mcp-connectors.md); Clients no longer uses
it.)
Nessie never owns DeepCRM's customer database.
The current MCP egress policy rejects local, private and special-use addresses,
including LAN hostnames; a self-hosted DeepCRM must presently be reachable at
a public HTTPS address. Private-network support needs a separate, reviewed
operator allowlist design.

HubSpot setup probes the entered service token, then stores it in Nessie's
encrypted MCP secret store. The administrator confirms that this token belongs
to a dedicated portal for the selected team. HubSpot access is shared by that
team and limited by the portal/service-token permissions; it does not supply
per-reader record ACLs. The adapter calls HubSpot's
2026-09 contacts search/list/get/create API. Neither provider's customer
profile is copied into a Nessie customer table. The current read projection
contains the provider record key, display name, optional company/lifecycle/
owner labels, source version and fetch time. It is read live; outages and
missing per-person credentials show unavailable state rather than a stale
private profile.

HubSpot setup also reads the portal ID through the public account-info
contract. If a linked team's token expires or is revoked, an administrator
may rotate it after the new token passes a contacts probe and identifies the
same portal. A different portal remains a CRM authority change and is refused
while links exist. The token itself never becomes a customer identity.

`/comms/customers` has a top-right **Add client** action. Its shared dialog
asks for a name and optional email (when the active team's mapping supports
it), writes through the existing provider create route and opens that exact
CRM record. Creation uses the session's active UOA team without a second team
picker; directory filters do not change that placement. A different team's CRM
is never selected as a fallback. No CRM on the active team gives the existing
CRM settings doorway for that team's administrators or an
ask-an-administrator explanation.
Pending/error states stay in the dialog. No channel identity or CRM profile is
persisted locally to make a newly created record appear as a channel contact.

The Contacts submenu's **CRM records** doorway opens
`/comms/customers?view=records`. It uses the same Contacts table with live CRM
rows across every entitled configured team, including teams without connected
channels. Search asks the CRM, and further provider pages require an explicit
team selection. This is the return doorway for clients added before they send
a message; ordinary **All** still lists people who have written to channels.
`test:e2e:comms` covers desktop/phone creation, validation, inline refusal,
pending controls, record navigation/reload and no-authority states.

`/comms/customers?view=records` lists/searches customers in the selected CRM.
When opened from a conversation, the customer chooser is limited to that
conversation's endpoint teams. The directory shows the first page across
all entitled team scopes, then offers each scope's continuation through an
explicit team selection; a selected team's next cursor loads further pages.
The public customer keys, summaries, authority and link projections use the
shared `@nessie/schemas` contracts at both API and admin boundaries.
`/comms/conversations/:id/client` reuses the
customer context panel to show currently entitled linked records. A manual
link checks both conversation access and a live CRM read, and receives
`linked` verification only. It cannot authorize automatic private replies;
that requires separate identity proof and the plan's `verified` state.

The facade routes are `GET /api/comms/crm-authorities`,
`PUT /api/comms/crm-authorities/:teamId`,
`GET|POST /api/comms/customers`,
`GET /api/comms/customers/:provider/:teamId/:recordId`, and
`GET|POST /api/comms/conversations/:id/customer-links`. Reads intersect live
Clients/team access with the selected provider's access path. DeepCRM applies
the current person's record visibility. HubSpot applies the team's dedicated
portal/service-token scope. Hidden linked DeepCRM records render as restricted
references without leaking their labels.

The adapter tests use mocked public provider contracts and the entitlement
test uses an isolated PostgreSQL database. They do not prove a production
UOA delegation mapping to DeepCRM, a live HubSpot portal, or customer data
migration.
DeepCRM keyword search returns a bounded first page without an upstream cursor;
the UI does not present it as an exhaustive result set.

Creating a DeepCRM customer first reads the object's live attributes with
`crm_schema_get`, then writes each mapped value in the shape DeepCRM stores:
a `personal_name` attribute receives `{ full }`, and a multi-valued attribute
receives a one-item list. Other attributes receive the plain string. A mapping
naming a missing or archived attribute is refused before any record is written.
Nessie does not cache the schema, so a DeepCRM schema change applies to the
next create.

## Businesses and custom fields

Clients → Businesses manages records from the team's selected CRM. Contacts
and Businesses share a live record editor and custom-field administration.
The original summary adapter remains the contact-link/lifecycle projection;
record values and schemas are read and written by the cohesive
`api/src/services/comms/crm-records` boundary. Neither persists CRM profiles.
The routes, typed fields, authority revision, permissions, DeepCRM confirmations
and HubSpot token requirements are defined in
[CRM records and fields](../../standards/clients-crm-records.md).
