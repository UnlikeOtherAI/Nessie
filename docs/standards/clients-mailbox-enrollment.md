# Clients mailbox enrollment

From **Clients → Channels → Add channel → Email**, a live team member can
connect an address they control. Provider verification happens before the
connection is saved. This creates a Clients-only mailbox and enrollment grants
the person who connected it channel manager access. The channel, its
conversations and each message attachment require a current channel grant
inside the selected team. The mailbox stays outside ordinary connected Mail,
newsletter sender lists and shared CRM contact discovery. Existing shared
mailboxes keep their team audience.

## MCP

Use `nessie_clients_channel_disconnect` with `clients_write` and `confirm: true`
to disconnect a Clients-only email channel you manage, as in its channel details.

Use these tools in the selected team. The same access checks apply as on the
channel page. Channel management requires a manager grant and, for a
team-visible channel, an organisation administrator.

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_read` | `nessie_clients_channel_list` | Lists visible channels and your role, sync health, history and permissions. |
| `clients_read` | `nessie_clients_channel_get` | Reads one channel, including sync times, replies and provider connection state. |
| `clients_read` | `nessie_clients_channel_mailboxes_list` | Lists connected mailboxes available in Add channel. |
| `clients_write` | `nessie_clients_channel_email_add` | Enrols a connected mailbox as a read-only channel. |
| `clients_write` | `nessie_clients_channel_sync` | Runs Sync now. Set `history` to request mailbox history. |
| `clients_read` | `nessie_clients_channel_grants_list` | Reads channel grants and the current monitor. |
| `clients_read` | `nessie_clients_channel_grant_candidates_list` | Lists eligible team members. |
| `clients_write` | `nessie_clients_channel_grant_set` | Gives a member responder or manager access. |
| `clients_write` | `nessie_clients_channel_grant_remove` | Removes access after a monitor change if needed. The channel must keep a manager. |
| `clients_write` | `nessie_clients_channel_monitor_set` | Sets a current manager as monitor. |
| `clients_write` | `nessie_clients_channel_email_activate` | Records the prior sender's stop time and handover reference, and enables replies once history, verification and monitoring are ready. |

See [channel agents and Meta connections](clients-meta-channels.md#mcp) and
[mailbox sign-in](connected-mailboxes.md#mcp).
