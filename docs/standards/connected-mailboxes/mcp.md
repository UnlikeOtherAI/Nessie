# Mailbox sign-in over MCP

- `nessie_clients_mailbox_connect_start` (`clients_write`) returns a Google
  or Microsoft consent address for a personal connected account. The person
  signs in and approves access on the provider's page. To connect an
  IMAP/SMTP or Clients-only mailbox, use the `imap_smtp` option to get the
  secure form at **Clients > Channels > Add channel > Email**. The person
  enters the password in that form.
- `nessie_clients_mailbox_connect_result_get` (`clients_read`) reads your
  connected accounts for the requested OAuth provider in the selected team.
  For a Clients-only mailbox, finish the wizard or find it with
  `nessie_clients_channel_mailboxes_list` and add it as a channel.
