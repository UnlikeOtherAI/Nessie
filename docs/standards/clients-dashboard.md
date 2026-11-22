# Clients dashboard

Open **Clients → Dashboard** for the team queue, assignment counts, conversation
trend and CRM lifecycle summary. The Clients menu shows open conversation counts
and connected accounts that need attention. The
[dashboard contract](../plans/2026-09-28-comms/dashboard.md) describes these reads.

## MCP

`nessie_clients_overview_get` uses `clients_read` and reads one section for the
selected team, using the same endpoint and CRM access as the dashboard.

| `section` | What it reads |
| --- | --- |
| `queue` | Inbox rows for the `open`, `assigned` or `unassigned` tab. Use `page` for more rows. |
| `team` | The team roster and visible open assignments. |
| `trend` | Opened and closed conversations. Pass 7, 14 or 30 `days` and an IANA time zone as `tz`. |
| `lifecycle` | Customer counts by CRM lifecycle stage. |
| `stages` | CRM lifecycle stage names and display styles. |
| `counts` | Open conversation counts from the Clients menu. |
| `stage_counts` | Open conversation counts by their contact's CRM stage. |
| `account_attention` | Connected account attention counts visible to the caller. |
