# Email attachment sending

The supported send transports are Gmail, connected SMTP/IMAP (personal and
team mailboxes, including Clients), and hosted agent mail through SESv2.
Microsoft 365 sends through Graph. Files below 3 MiB use fileAttachment,
larger files use an upload session. SMTP checks the encoded message against
the authenticated server's advertised SIZE before submitting the envelope.

Run `api/test/mcp-mail-upload-postgres.test.ts` with DATABASE_URL to exercise the
paired MCP write runner, binary PUT, byte-for-byte readback, replay, checksum and
credential revocation. The fixture uses synthetic bytes and sends no email.
Incoming attachment display is outside this change.

Run the focused `test:email-attachments` Turbo task with `DATABASE_URL` exported
for schemas, runtime, comms-google, team-admin, worker and API. Worker PostgreSQL
coverage verifies accounted snapshots, replay and preparation recovery. Hosted
mail also verifies frozen attachment approvals, changed-file refusal, Spam source
fences and disable/re-enable races while preparation is held. Provider
fixtures prove Gmail and SMTP MIME contains the selected file bytes and preserve
approval and ambiguous-delivery rules. No real recipient is contacted.

Run the existing headless `@nessie/admin test:e2e:connected-mail` journey for the
Mail picker on desktop and phone, upload completion, removal, draft reload,
pending-send locks and attachment IDs on Gmail and SMTP requests. Existing Gmail
drafts also retain uploaded files and provider-file removal across reload without
copying provider message content into local storage. Undo must restore each file
once and respect its removal on the next send. Its provider requests are intercepted.
The `--attachments-only` run includes Gmail Undo for a cached draft, new mail
and a held draft whose first read failed. Verify the cancellation separately
from the delayed 503 and wrong-mailbox reads. Retry must return only the revised
message and file, without another write, even after reloading the new email.

Clients proposal review is also covered by `test:clients-email`: the pinned
human reads its frozen selection from the Inbox without activity-channel
membership; removed, inaccessible, cross-team and missing bytes refuse the
entire preview. The connected-mail headless journey opens its file in the
shared viewer and downloads it at desktop and phone widths.
