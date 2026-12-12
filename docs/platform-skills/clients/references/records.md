# Contacts and business records

## Work through DeepCRM

For CRM reads and changes, prefer the authorised DeepCRM operations over
driving the UI. `tool_catalog` exposes this run's permitted subset for one
signed-in person in one team; loading an operation does not widen that access.

1. List the available capabilities with `tool_catalog`. When `deep-crm` is
   present, open it with `action: "open"` and `capabilityId: "deep-crm"`.
   Read the capability brief to confirm the team and person. Inspect the
   returned groups and relevant DeepCRM help, templates or playbooks.
2. Open the relevant group using its returned `groupId`. Put the returned
   operation IDs in `operationIds` with `action: "load"`, then read the input schemas
   before calling them. Names are dynamically exposed; do not call an MCP
   name remembered from a different run or invent a `clients_*` record tool.
3. If the schema-read operation is available (DeepCRM's original name is
   `crm_schema_get`), load its returned operation ID and call it first.
   Reuse the schema by `schema_version` and read again when it changes.
   Select actual object types and attributes from that schema.
4. Use the available search or record reads to resolve the requested records.
   Take record IDs and current values from results. Clarify an unresolved
   match before changing it. For a create or update, use the loaded operation's
   actual arguments and only the requested fields.
5. Check the returned result and a suitable resolving read before reporting
   the change. Follow the result's error `next` guidance where supplied. A
   timeout does not prove a write failed; read the target state before retrying
   a creation or mutation that could have taken effect.

If DeepCRM requests approval or confirmation, Nessie opens the decision in
the conversation and pauses the run. Do not repeat that mutation while it
waits. If a call returns long-running work, use the catalog's offered follow-up
operations with its returned task ID rather than declaring completion from
the initial receipt.

An absent capability can mean the run has no person to act for, lacks a UOA
sign-in for this team, has no granted operations, or the instance is not set
up. Follow the specific refusal or setup state. A run without a person can
be initiated by that person directly or by a schedule they authorise; it
cannot substitute an administrator's identity. Use the available record UI
for a human workflow, not to bypass an explicit tool or record-access denial.

## Work in Clients

Open **Clients → Contacts** (`/comms/customers`). **Everyone** lists people
who wrote to a channel or were added; **Customer records** reads live records
from the team's configured CRM. Search by names, addresses or numbers. Use
the visible channel, stage and team filters deliberately and clear any that
exclude the requested person. A directory filter does not select a write
destination: confirm the selected team before adding or editing.

Open a contact by its name. Check the linked CRM record and channel identities
before changing fields. Edit the relevant value in the shared record form
and check the saved result. The **Fields** action manages field definitions;
changing a definition is a separate request from entering a client's value.
An inline field-access error may leave the base record readable: use its
Retry after the access issue is repaired rather than creating a duplicate.

Use **Add client** to create a record, then fill the offered fields for that
team's CRM. If Add or Import is missing because the selected team has no CRM,
use **Admin → Client tools → Customer records** to configure it first. The
presence of another team's CRM does not make this team's controls available.

Open **Clients → Businesses** (`/comms/businesses`) for companies and their
related records. Open **Locations** (`/comms/locations`) for business
locations. Follow a record's displayed related links instead of constructing
its provider, object and record identifiers.

**Merge suggestions** appears when a decision is waiting. Review its evidence
and both contacts before merging or linking; similar names alone do not prove
identity. Dismiss a suggestion when the evidence does not establish the same
person. Do not manufacture a second contact to work around unavailable access.

These customer records are distinct from Nessie's human user accounts.
UnlikeOtherAI remains the authority for the people using Nessie, their profiles
and team membership. CRM work does not authorize duplicating those identities.
