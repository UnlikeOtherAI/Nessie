# Incoming mail presentation and account policy

## Standing inbox readers

Open the connected account and select agents under **Incoming mail actions →
Inbox readers**. When the inbox inherits its action, each selected agent
receives its own saved trigger delivery for new mail. Explicit folder actions
take precedence. Clearing the list restores the mailbox default. Outlook
identifies the Inbox by its Graph folder ID, so localized names and custom
folders named Inbox do not change routing.

Selections are scoped to the mailbox and selected team. Arrivals recheck each
agent's grant and the trigger's captured authority before delivery and again
before retry. Saved readers follow the existing routing precedence over a
Clients responder. Existing reply permissions continue to govern sending.

Changes to other readers or folders keep each saved reader's trigger and
original author. Incoming mail actions shows when a trigger is paused, needs
reauthorisation, or has been removed, and links to the trigger record when
available. Use Triggers to resume or reauthorise an existing rule. To replace
a removed rule, clear its assignment and then select the reader again.

A Clients responder role has a standing trigger. Initial, pending, resumed and
answer-recovery wakes carry the role's trigger ID and an individual delivery ID.
Open the agent's **Triggers** tab and choose the Clients channel to see those
deliveries. Manage the responder on the channel. Separate Clients service runs
and admitted mail addressed directly to an agent record their own deliveries.

On a Clients email, the responding agent holds the conversation across inbox
streams. Use **Take over** in the conversation to stop agent replies and
handle it yourself. **Resume** releases the old owner and wakes the current
responder when a reply is still owed. A send already in flight stays bound to
its original claim. The send ledger or a verified provider sent copy can
settle it. While delivery is uncertain, the conversation holds its claim across
streams so another reply cannot race it.

## Structured email results in chat

`mail_present` renders a single thread or a fixed selection (up to ten thread
references per card) through `EmailChatCard`, using the shared `ChatCardShell`.
Agents present connected email results with this tool rather than prose lists
or universal action cards. No subject, sender or body is persisted in metadata;
each viewer reads the selected conversations through the ordinary mail API.
Rows show sender, subject and date, expand in place to a fifteen-line text
preview, and offer **Show whole email**. Preview text deterministically collapses
consecutive blank lines (including whitespace-only lines) to one visible empty
line, for both plain text and HTML; the full reader preserves original formatting.
That action rechecks the live read and
opens the shared conversation reader in a full desktop dialog or the canonical
Mail page on mobile. Lists retain their selected IDs and order across reloads;
new mail cannot replace their rows. An unavailable row stays visibly unavailable.
Neither arrival nor scrolling opens a message automatically. Compose and
account-wide navigation keep their existing workflows. Remote images remain
blocked until explicitly revealed in the full reader.

The shared-mailbox connect dialog inherits its destination from its doorway,
without asking for the team again. Company connections and the chat doorway
both use the authenticated active team (`me.context.teamId`). Switching the
authenticated team, account or organization resets
the open form. No destination falls back to the first accessible team, and a
missing team cannot submit a shared-mailbox connection. Another team's shared
mailbox is connected after switching to that team.

### Direct private mailbox transfer

`transferPrivateMailbox` is the single ownership-change service for SMTP/IMAP
connections. Only the current private owner may initiate it. The selected team's
live UOA roster supplies recipients and is re-read for mutation; an unbound
installation checks its active local roster. Organisation administration standing
never grants another person's private mailbox. Profile and membership information
from UOA stays display-only, joined through stable subject references.

The service locks the mailbox row, compares its captured owner and
`ownershipRevision`, changes the owner, increments the revision, clears all agent
grants, revokes its event lease, clears its arrival baseline and appends a
structural audit entry in the same transaction. The new listener establishes an
inert baseline, so transferring does not replay old mail. The sealed
credential and historical send receipts are preserved. There is no invitation,
recipient acceptance or shared-mail conversion. The home and doorway are the
existing private AccountPage's **Transfer mailbox** control and its standard Dialog
with the shared RecipientBar, offering humans from the selected team only.

Final private SMTP admission takes the same row lock and checks current owner,
status and ownership revision. A request admitted before transfer may finish;
a prepared request cannot be admitted afterward. Provider-live human and agent
reads check the captured ownership again before returning mail. A transfer away
and back cannot revive stale work because the revision never goes backward.
Retest and disconnect use the same captured tenant, owner, team and revision.
Disconnect deletes through an atomic comparison; an old owner cannot delete the
recipient's connection. Retest checks before dialing and conditionally records
its verdict after provider work, refusing late results and status changes when
ownership has moved. Already admitted provider tests may finish. A fresh current
owner can still retest a connection needing reauthorization. Shared management
keeps its existing selected-team owner/admin gates.

Focused boundaries and the desktop/phone journey are in
[private mailbox transfer verification](../../testing/private-mailbox-transfer.md).

## Arrival events and recovery cadence

Private Outbox reply polling shares the owner's Gmail quota with Mail. A poll
lists only IDs and change markers for the latest 50 Inbox threads. It opens
only tracked threads, with the usual shared-history label checks. Each pass
checks up to ten changed Inbox threads, six other threads awaiting a first
reply, and eight unresolved outbound bindings. Each group rotates by local
stream ID. The private endpoint's live cursor records positions and successful
change markers after import. A missing marker always needs a read. A failed
lookup rotates without a successful marker so it cannot block later rows.
On a quota refusal, polling stops, commits earlier replies and waits for
the next poll interval without an immediate queue retry. Partial polls leave
the last successful sync time unchanged. A damaged cursor is rebuilt from
the current binding. Unrelated private thread IDs stay out of the cursor.
A known sent message ID or a unique RFC message ID resolves a thread without
downloading headers. Each lookup rechecks the owner's read grant.
Gmail read failures log the operation, HTTP status when available, and retry
and quota classification, without account identifiers or mail content.

The account detail owns the recovery poll interval (default ten minutes,
optional 1–1440 minutes). `email_account_sync_settings` exposes the same
read/set/reset control to the PA and Agent Designer: omit `pollIntervalMinutes`
to read, integer minutes to set, or `null` to reset. It returns effective cadence
and the canonical account doorway. A live requester is required for this
control, incoming-action writes and Clients helper access; unattended PA or
Designer runs cannot configure standing work or grants. New email controls
resolve the requester's fresh UOA role/team entitlement in a bound organisation
and fail closed on denied or unavailable authority. Local-only installations
use their current local membership. Both UI and tool cadence changes share one
writer with locked current ownership and membership checks, updating only the
interval and audit; immediate arrival events, saved cursors, credentials,
reader choices and send approval are independent.


The worker owns authenticated IMAP IDLE sockets through expiring database
claims. Current ownership, credential endpoints and live UOA subject/epoch/team
entitlement are rechecked before dial/read and each lease renewal. Shared
listeners use the connecting manager's authority; unavailable UOA checks fail
closed and retry. Native watch renewal and sync use the same live-authority
helper. A revoked owner or local Gmail read block stops further mail use.

IMAP observations compare UIDVALIDITY, UIDNEXT and visible count through a
transactional fingerprint CAS. Only an established UIDNEXT increase with the
same UIDVALIDITY is an arrival trigger; changed status still invalidates the
provider-live UI and wakes explicitly enrolled Clients endpoints. The optional
arrival hook runs inside the CAS transaction, so a caller can enqueue a durable,
content-free notification under captured owner/team authority. Initial baseline
and history imports never trigger replies. Concurrent sync jobs retry behind
leases; expired leases and provider cursors recover without manual row edits.

Reconciliation timestamps are independent of event/status timestamps. Every
account retains a ten-minute recovery poll; the account settings page's optional
1–1440 minute interval is owner/team-manager managed and audited. Gmail watch
renews daily; Graph renews before expiry and handles lifecycle recovery. Google
push requires a signed exact audience and push service-account identity; Graph
requires its retained constant-time clientState check. Tokens never enter queue
headers or logs. Native normalized mail persistence is a content-free replay
receipt, and the migration removes former copied mail body/profile fields.

See [configuration and tests](../../testing/mail-arrival-events.md).

### Human read state and compose cancellation

A provider GET, automatic refresh, agent read or chat preview remains a PEEK.
Opening a conversation in Mail explicitly posts its displayed message IDs to
`POST /api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/read`. Gmail removes
only their `UNREAD` labels (requiring the already granted `gmail.modify`
capability); IMAP adds `\Seen` only after live thread membership, UIDVALIDITY and
current mailbox entitlement checks. Messages arriving after the displayed
selection remain unread. Explicitly opening a conversation preview marks its
displayed selection too; automatic preview offers and background reads remain PEEK. Failed writes restore the list and refetch provider
truth; unread-only views optimistically remove the opened row.
Native pages send writes to the API with the app origin from the page grant,
as at sign-in. A refusal of the automatic mark-read request leaves the opened
messages visible and identifies the read-state change that failed.
The unread indicator clears on the first human open. Idempotent mark-read writes and
mailbox reads retry temporary provider failures at most twice; confirmed reads
update the list without immediately refetching stale
provider labels. An exhausted write restores only its own row and shows a
localized inline error. Conversations known to be read in the list do not issue another write.
The initial mailbox list continues loading beside a direct conversation open; if it
has not arrived when the read is confirmed, it resumes from provider truth.
The message belongs to that account, folder and conversation; navigating elsewhere
does not carry it into another email. Folder Save uses the shared form-error
presentation for transport and authorization refusals.
Mail Settings opens the canonical account detail directly: Company connections
for shared mailboxes, Connected accounts for personal mail. The doorway carries
no team override and needs no mailbox-list lookup; the selected team still
governs server entitlement and separates cached folder policies.

The canonical compose tool posts the existing AgentCard form directly. Empty
optional Cc and Bcc rows are omitted in both open and settled cards, including
the normalized empty recipient arrays recorded by Send. Nonempty recipients
remain visible; existing recipients remain editable in open forms, and
Edit opens the full Mail composer to add recipients. A mail
form's Cancel uses a structural non-submitting action, claims the card once,
closes it and publishes its updated state. It creates no response message,
agent wake or inference continuation. Compose forms never park a waiting run.
Send directly uses the existing human connected-mail send service. The server-only
`AgentCard.mailCompose` record fixes the source, account, folder and reply references;
generic `card_post` cannot attach it. Current human ownership/team entitlement is
checked again. The first press freezes the exact submitted recipients, subject
and body, and the card UUID identifies the durable provider send. Identical lost-response
retries never dispatch again; altered retries and Cancel/Edit after a send starts
are refused. Gmail retains its existing undo interval. No Send response wakes a
model or creates a second approval prompt; ordinary agent send tools retain their
approval gates. IMAP reply UIDs retain their folder and UIDVALIDITY through PEEK.
Human folder reads, mark-read writes, compose replies and cache keys use that
same structural folder reference.

Admin → Email addresses now joins the current viewer's personal mail accounts
with the selected team's shared mailbox accounts from the existing account
inventory. Google and Microsoft OAuth accounts remain personally owned and
private; another person's OAuth account is never listed. Every row and the
in-mail settings action open the same canonical account detail.

### Folder action policy

A connection stores content-free mail action settings per selected team. An
unset whole-mailbox policy is No action. The root never offers Inherit, because
it has no parent. Older stored whole-mailbox Inherit values read as No action;
new UI and tool writes reject root inheritance. A folder's Inherit choice
reads that team's whole-mailbox default. Provider Sent, Junk/Spam and Trash placement
has a No action default. Sent is identified by IMAP `\Sent`, Gmail `SENT`, or
Graph’s well-known `sentitems` identity, independent of the translated folder
name. An IMAP server advertising `SPECIAL-USE` receives `LIST RETURN (SPECIAL-USE)`
so it must include its folder roles; ordinary LIST may omit them
([RFC 6154](https://www.rfc-editor.org/rfc/rfc6154.html#section-2)).
These are defaults: a person may explicitly choose an agent or Inherit
for legitimate workflows. An explicit authorized folder-agent choice admits it;
an explicitly saved Inherit on the excluded folder can use a named, currently
authorized whole-mailbox default. Legacy whole-mailbox Inherit reads as No action.
Google Spam/Trash and Microsoft Junk/Deleted IDs come from provider metadata.
Each actual excluded label needs its own explicit choice: an Inbox override cannot
admit Spam, and ambiguous excluded multi-label placement fails closed. For Gmail messages with several labels, an explicit No action wins. One
explicit agent wins over inheritance; conflicting explicit agents fail closed.
Routing consumes existing tool and mailbox grants and never creates permissions.
A private mailbox's settings in one team do not overwrite another team's policy.

The account detail presents that policy as one **Whole mailbox** row and then
only the folders whose choice differs from their default: Same as whole mailbox
(stored as Inherit) for ordinary folders, No action for Sent, Junk/Spam and
Trash. **Different for a folder… Add** lists the remaining folders; adding one
saves nothing until its action is chosen. Each choice saves when it is made,
through the same writer, and choosing a folder's default again removes its
explicit entry. There is no separate Save: every choice, and the recovery
poll interval when its field is left (or Enter, or a pause), goes through
`useAutosave` with one `SaveStatus` line per section. A refused write draws the
saved value back; an interval outside 1–1440 waits, its rule shown in red,
until it holds.

## Setup tools and verification

Incoming mailbox actions share the account-detail UI and callable
`email_account_actions_read` / `email_account_actions_set` tools for the PA and
Agent Designer. `email_account_sync_settings` mirrors recovery cadence read/set/reset;
mutating mail controls require a live requester and fresh UOA authority.
`email_account_clients_access` mirrors named Clients reply roles on enrolled mailboxes;
legacy helper controls remain helper-only, and a second primary responder is refused. Whole mailbox
defaults to No action and cannot inherit; Sent folders default to No action but
accept explicit choices. See
[connected mailboxes](../connected-mailboxes.md#conversational-incoming-actions).

Its explicit project-question target and the bounded `clients_ask`/human-answer continuation follow
[connected mailboxes](../connected-mailboxes.md#customer-questions-in-a-project-channel)
and the focused `test:clients-questions` gate; human Share answer binds only its exact fresh customer reply,
while ordinary Clients email keeps human Send.
The existing API `test:mail-product` gate also covers the manager-only Clients role HTTP contract.
