# Sender inbox and reviewed email replies

The Clients Inbox is the home. Its second column groups email conversations by
canonical email sender identity within the selected team, across accounts unless
an account filter is selected. Grouping precedes pagination. Non-email and
identity-less conversations retain their individual rows. Queue filters and order
still apply to the sender projection; opening one reads its full email history.

The sender reader uses the existing conversation doorway with a `sender` query
parameter. It shows incoming emails, outbound replies and notes oldest first,
opens at the bottom, follows new content while at the bottom, and preserves the
reading position when earlier history is loaded. Every email names its source
subject and mailbox and links to the individual conversation for assignment,
status, direct replies and other conversation controls.

The bottom **Ask agent** composer posts a normal durable human instruction. With
no selection it snapshots all available incoming emails; checkboxes select exact
emails in click order. The server validates the person's and agent's current
mailbox access and persists source conversation, stream and message IDs. It uses
the chosen mailbox's oldest sender conversation as a stable activity thread. Requests accept up
to 200 emails; larger histories require an explicit selection. Retries retain the
same immutable references and request key. No SMTP action occurs when posting.

Words, ordered selection and retry identity persist together across reloads. The
reader pages and streams all original source activity threads and shares the
existing attachment viewer and source-specific retry permissions.

The agent reads those references with `clients_read(messageId)`. Explicit email
reads emit a version 2 reply receipt, allowing a reviewed reply to an older email.
`coveredMessageIds` may cover several emails in the same conversation and stream.
Separate source threads or mailboxes require separate proposals. Every proposed
email uses the original approval card and frozen full-draft preview. Both initial
runs and instructions arriving during a run receive the references. Human-led
requests require review even on an automatic responder channel.

Reply admission validates the target, coverage, live authority, revision and send
fence. Only covered unanswered obligations are claimed and settled; a fourth
unselected message stays unanswered. Existing unattended latest-message receipts
keep their previous behavior. SMTP uncertainty continues through the shared
leased send and recovery path.

Run the `test:clients-email` Turbo gate on API, worker and team-admin with an
exclusive migrated `DATABASE_URL`, following [the testing standard](../standards/testing.md).
`comms-sender-inbox-postgres.test.ts` covers grouping beyond 50 conversations,
chronological reading, selected-team refusal, ordered selection, stable-thread
idempotency, all-email snapshots, revoked grants and exact three-of-four
settlement. The local headless `test:e2e:comms-senders` journey verifies desktop
and phone layouts, selection, chronological history, bottom following and draft
persistence. Browser suites stay outside CI.
