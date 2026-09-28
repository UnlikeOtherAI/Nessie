# Customer facade implementation

Clients stores one selected `CommsCrmAuthority` per Nessie organisation and team,
bound to the exact UOA organisation/team IDs when that team uses UOA. An
unbound installation uses its local organisation/team IDs for a dedicated
HubSpot portal. DeepCRM requires the UOA binding. Switching a provider after
customer links exist is refused pending a reviewed migration.

`/comms/crm-settings` lets a team owner or admin select DeepCRM or HubSpot.
DeepCRM asks for the live customer object type and display-name attribute
mapping, prefilled from DeepCRM's standard CRM template (`person` / `name`)
and checked against the server's key pattern before anything is posted, then
each reader connects their own account through Nessie's user-scoped MCP OAuth
flow. The page is the save and sign-in mutations' only failure surface: it
names each refusal (connector not installed, UOA binding missing, linked
customers, a mapping field) instead of the admin's generic mutation toast. The seeded public `deep-crm` catalog endpoint is
the instance's `NESSIE_DEEPCRM_MCP_URL`, defaulting to
`https://api.deepcrm.live/mcp`. Its direct UOA OAuth token must name the exact
selected UOA organisation and team; DeepCRM verifies the token and record
visibility on each tool call. Direct human calls carry no invented agent/run
identity. DeepCRM must enable direct OAuth clients and register Nessie's
callback before the connection can complete. Its existing app-key/delegation/
provenance path remains a separate future agent integration.

DeepCRM remains a separate service. Hosted Nessie uses the existing hosted
endpoint; a self-hosted Nessie operator installs DeepCRM separately and sets
the trusted, instance-level HTTPS `/mcp` URL before seeding the connector.
The chosen URL is checked at authority selection and at every customer call;
no request can supply another endpoint. Re-seeding after an endpoint change
returns existing user OAuth connections to setup, clears their old credential
references and pending authorization states, and requires new authorization
for the new OAuth resource. Connector reseeding locks the affected instance while
invalidating credentials and changing its catalog URL in one transaction.
Callback credential promotion and probe capture/settlement take that same
lock. Both manual and callback probes capture the instance, catalog, and
credential reference together, release the lock for the network call, then
recheck the binding before writing either an active or error state. A stale
probe therefore cannot restore an old connection or overwrite the new one's
health. Callback probes additionally check the OAuth-start endpoint and token
reference before resolving a secret or opening a network connection.
Callback state also binds its starting transport
URL, so an in-flight authorization cannot complete against a changed service.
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

`/comms/customers` lists/searches and creates customers in the selected CRM.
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
`POST /api/comms/crm-authorities/:teamId/deepcrm/connect`,
`GET|POST /api/comms/customers`,
`GET /api/comms/customers/:provider/:teamId/:recordId`, and
`GET|POST /api/comms/conversations/:id/customer-links`. Reads intersect live
Clients/team access with the selected provider's access path. DeepCRM applies
the current person's record visibility. HubSpot applies the team's dedicated
portal/service-token scope. Hidden linked DeepCRM records render as restricted
references without leaking their labels.

The adapter tests use mocked public provider contracts and the entitlement
test uses an isolated PostgreSQL database. They do not prove a production
DeepCRM OAuth registration, a live HubSpot portal, or customer data migration.
DeepCRM keyword search returns a bounded first page without an upstream cursor;
the UI does not present it as an exhaustive result set.

Creating a DeepCRM customer first reads the object's live attributes with
`crm_schema_get`, then writes each mapped value in the shape DeepCRM stores:
a `personal_name` attribute receives `{ full }`, and a multi-valued attribute
receives a one-item list. Other attributes receive the plain string. A mapping
naming a missing or archived attribute is refused before any record is written.
Nessie does not cache the schema, so a DeepCRM schema change applies to the
next create.
