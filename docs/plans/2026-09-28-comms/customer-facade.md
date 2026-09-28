# Customer facade implementation

Clients stores one selected `CommsCrmAuthority` per Nessie organisation and team,
bound to the exact UOA organisation/team IDs when that team uses UOA. An
unbound installation uses its local organisation/team IDs for a dedicated
HubSpot portal. DeepCRM requires the UOA binding. Switching a provider after
customer links exist is refused pending a reviewed migration.

`/comms/crm-settings` lets a team owner or admin select DeepCRM or HubSpot.
DeepCRM asks for the live customer object type and display-name attribute
mapping, then each reader connects their own account through Nessie's
user-scoped MCP OAuth flow. The seeded public `deep-crm` catalog endpoint is
`https://api.deepcrm.live/mcp`. Its direct UOA OAuth token must name the exact
selected UOA organisation and team; DeepCRM verifies the token and record
visibility on each tool call. Direct human calls carry no invented agent/run
identity. DeepCRM must enable direct OAuth clients and register Nessie's
callback before the connection can complete. Its existing app-key/delegation/
provenance path remains a separate future agent integration.

This integration calls the existing DeepCRM service at that pinned endpoint.
Nessie's deployment does not bundle or operate DeepCRM, and the current
connector does not accept an arbitrary DeepCRM deployment URL. Running the
service alongside Nessie would be a separate deployment change; it would not
move CRM records into Nessie's database.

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
