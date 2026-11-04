# HubSpot: agent connector only

DeepCRM is the only CRM store. HubSpot can be connected through the ordinary
agent connector mechanism. An authorized agent can read/write those tools and
orchestrate transfers to DeepCRM under each service's permissions. This change
adds no automatic transfer schedule, data migration or new agent instructions.

Nessie no longer accepts HubSpot as a CRM authority, exposes built-in HubSpot
imports, dispatches newsletter consent directly to HubSpot, or registers the
`/api/hubspot-sync` routes. Old settings URLs redirect to Apps. There is no
HubSpot CRM token form or provider selection in Clients.

Historical authority references, encrypted credentials, mappings and sync runs
are retained. They are not resumed, cancelled or deleted by this retirement.
A historical HubSpot authority refuses active CRM operations; migrating its
records and links requires a separate reviewed migration. Do not point existing
HubSpot record IDs at DeepCRM. A read-only production inspection on 2026-11-04
found three authorities, all DeepCRM, and one legacy HubSpot sync connection/run.
That observation is deployment evidence, not a universal migration assumption.
The same read-only inspection confirmed published public HubSpot entries in the
ordinary MCP catalogue. Connector authentication and real data transfer were not
exercised or changed.

The [retired design](done/2026-11-04-hubspot-sync.md) and
[retired checks](done/2026-11-04-hubspot-sync-testing.md) preserve the old
implementation's context. Current verification is [here](testing/hubspot-sync.md).
