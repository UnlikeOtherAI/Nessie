# Mailbox sign-in over MCP

- `nessie_clients_mailbox_connect_start` (`clients_write`) returns a Google
  or Microsoft consent address for a personal connected account. The person
  signs in and approves access on the provider's page. To connect an
  IMAP/SMTP mailbox, use the `imap_smtp` option: it returns the address of
  **Clients > Channels**, where the person presses **Add channel**, chooses
  **Email** and then **Personal** or **Team**, and enters the password. That
  is the doorway people use, so the result is the same Personal or Team
  mailbox, and a Personal one is the private mailbox the owner's assistant
  works in. Read it back with `nessie_clients_mailbox_list`.
- `nessie_clients_mailbox_connect_result_get` (`clients_read`) reads your
  connected accounts for the requested OAuth provider in the selected team.
  A mailbox an earlier version connected for Clients only is still listed by
  `nessie_clients_channel_mailboxes_list`, to add as a channel.

## A connected account's settings

These tools mirror an email account's own page, the one **Open mailbox
settings** opens from Clients › Inbox › Accounts and a channel's **Edit**
opens. Reads need `clients_read`, changes `clients_write`.

| Tool | What it does |
| --- | --- |
| `nessie_clients_mailbox_list` | Lists the IMAP/SMTP accounts you can see: your own and the team's shared ones. |
| `nessie_clients_mailbox_get` | Reads one account you may edit: name, username, mail servers and status. |
| `nessie_clients_mailbox_update` | Renames it, or changes its username, ports or transport security, in place. Nessie signs in with the stored password to check a new sign-in before saving it. |
| `nessie_clients_mailbox_test` | Runs **Test**: signs in with the stored password and checks receiving and sending. |
| `nessie_clients_mail_account_sync_get`, `_sync_set` | Reads or sets the recovery check, 1 to 1440 minutes, for `mailbox:<id>` or `comms:<id>`. |
| `nessie_clients_mail_account_actions_get`, `_actions_set` | Reads or replaces Incoming mail actions for the selected team. |

No tool takes a password or a mail server. A new password, and moving an
account to another mail server, are typed by the person in **Edit** on the
account's page. The person also decides who else may use a mailbox or a
number: **Agents with access**, **Share with team**, **Transfer ownership**,
and connecting or sharing a mobile number as a Clients channel, refuse a
program's credential. **Disconnect** on a personal or shared mailbox stays on
its page as well; a Clients channel is disconnected with
`nessie_clients_channel_disconnect`.

## Reading mail from an external program

Programs grants `mail_read` to an individual credential. The person selects
each live mailbox for the team where the program will use it. A second program
needs its own approval. A subsequent mailbox connection starts outside those
selections. Clients channel history remains under `clients_read` and the
existing Clients conversation permissions.

| Mail tool | Result |
| --- | --- |
| `nessie_mail_accounts_list` | The selected team's current mailbox references, addresses, providers and audiences. |
| `nessie_mail_search` | Up to five independent result groups. Each successful group identifies its mailbox, matches and whether the search completed. Pass its cursor with the same query to continue. |
| `nessie_mail_thread_get` | Attributed, dated correspondence in plain text, attachment names and sizes, and a link to the thread when the admin origin is configured. |

The IMAP reader searches Inbox by default and can take an explicit folder.
An empty page with a cursor means older messages remain to be checked. Gmail
uses its provider search and excludes drafts, spam and trash from the external
reader. For team history from a Clients-only channel, use the Clients · Inbox
section with the channel's endpoint id. A colleague's shared Gmail channel
never supplies that colleague's live Google credential to a program.

A search returns at most ten summaries per mailbox per page. Two sources may
run concurrently within a call. An empty IMAP search advances at most four
provider pages before returning a continuation. Continuations expire after
15 minutes and are bound to the person, credential, team, grant and filters.
Thread references expire after 15 minutes and can only be opened with their
original program, team, mailbox and folder. Search again to get a fresh one.
A thread read takes the newest 20 messages at most, with up to 6,000 characters
per body and a combined message budget of 72,000 bytes. The response identifies
omitted earlier mail, shortened bodies and shortened attachment or recipient lists.

Each program has a shared database-backed budget of 60 calls per minute.
Each API process runs at most 16 provider operations, including one at a time
per account. A provider gets 18 seconds, within a 36-second request deadline.
Cancellation closes active provider reads. An outstanding credential refresh
continues to occupy its account's slot until it settles.

Read-only clients may run searches automatically. The person can revoke the
program in Settings › Security › Programs. An external app may retain messages
it has already received.
