# Sender inbox and reviewed email replies

The Clients Inbox is the home. Its second column groups email conversations by
canonical email sender identity within the selected team, across accounts unless
an account filter is selected. Grouping precedes pagination. Non-email and
identity-less conversations retain their individual rows. Queue filters and order
still apply to the sender projection; opening one reads its full email history.
Lifecycle pills keep their shared mark bounded and their label on one line within
the compact sender row.

The **Unreplied** switch is an independent positive filter. Off shows both replied
and unreplied conversations within the chosen status, assignment and mailbox
filters. On requires an outstanding incoming reply (`oldestNeedsReplyAt`), before
sender grouping and pagination. Turning it off removes that condition; it never
means replied-only or changes the chosen status. The sender reader still shows
the full chronological history. The URL retains `unreplied=true` across reloads.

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

Words, ordered selection and retry identity persist together across reloads. A
submitted instruction stays frozen after a lost response; **Retry instruction**
recovers its receipt using the same payload and request key before allowing edits. The
reader pages all original source activity threads and refreshes their durable
messages every ten seconds while foregrounded, without opening a persistent
connection per email thread. The first pages travel together in groups of
up to 20. Each history keeps its own query and older cursor. The browser
journey requires all 15 fixture histories in one initial request and a new
reply on refresh. It checks the message position after paging from 40 to
42 emails and from 65 to 67 as well as in short histories. The reader shares
the existing attachment viewer and source-specific retry permissions.

`comms-sender-activity-postgres.test.ts` compares the grouped pages with
ordinary message reads, including a withheld message, current access, the
reader's own send keys and an older cursor. It checks a removed room, a lost
team membership, an unrelated thread and invalid or oversized requests.

The agent reads those references with `clients_read(messageId)`. Explicit email
reads emit a version 3 reply receipt, allowing a reviewed reply to an older email.
`coveredMessageIds` may cover several emails from the same canonical sender on
the same mailbox, across threads. One selected email supplies the RFC reply target.
Separate mailboxes require separate proposals. Every proposed
email uses the shared `MailDraftForm` inside the original approval card, with
its selected-email context and frozen full-draft preview. Both initial
runs and instructions arriving during a run receive the references. Human-led
requests require review even on an automatic responder channel.

Reply admission validates the target, coverage, live authority, revision and send
fence on every source, including the final provider dispatch. The outbound row's
server-owned `replyCoverage` stores the exact selected IDs and source fences for
replay and crash recovery. Only covered unanswered obligations are claimed and settled; a fourth
unselected message stays unanswered. Existing unattended latest-message receipts
keep their previous behavior. SMTP uncertainty continues through the shared
leased send and recovery path.

Run the `test:clients-email` Turbo gate on API, worker and team-admin with an
exclusive migrated `DATABASE_URL`, following [the testing standard](../standards/testing.md).
`comms-sender-inbox-postgres.test.ts` covers grouping beyond 50 conversations,
chronological reading, selected-team refusal, ordered selection, stable-thread
idempotency, responder changes with one durable wake, all-email snapshots, revoked grants and exact three-of-four
settlement. The local headless `test:e2e:comms-senders` journey verifies desktop
and phone layouts, selection, chronological history, bottom following and draft
persistence. Browser suites stay outside CI.

`test:e2e:comms-unreplied` checks both switch states at 1280 and 390 pixels,
including reload, opening a conversation and Back, and retaining the selected status. The sender PostgreSQL gate
checks the same filter through the real list route, with mixed sender histories,
replied-only senders, assignment and outstanding replies in another status.
