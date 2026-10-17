# Incoming mail presentation and account policy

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
without asking for the team again. Company connections passes the explicit
`team:<id>` administrative scope selected in its header; the chat doorway uses
the authenticated active team (`me.context.teamId`). Switching that scope or
the authenticated account/organization resets
the open form. No destination falls back to the first accessible team, and a
missing team cannot submit a shared-mailbox connection. The Company connections
scope switch remains an intentional cross-team administration control.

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
`POST /api/mail/accounts/:source/:accountId/threads/:threadId/read`. Gmail removes
only their `UNREAD` labels (requiring the already granted `gmail.modify`
capability); IMAP adds `\Seen` only after live thread membership, UIDVALIDITY and
current mailbox entitlement checks. Messages arriving after the displayed
selection remain unread. Explicitly opening a conversation preview marks its
displayed selection too; automatic preview offers and background reads remain PEEK. Failed writes restore the list and refetch provider
truth; unread-only views optimistically remove the opened row.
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
the [customer questions chapter](#customer-questions-in-a-project-channel)
and the focused `test:clients-questions` gate; human Share answer binds only its exact fresh customer reply,
while ordinary Clients email keeps human Send.
The existing API `test:mail-product` gate also covers the manager-only Clients role HTTP contract.

## Customer questions in a project channel

The fresh unattended reply revalidates its human answerer through the canonical
stored UOA issuer reference and a fresh UOA read, just as it checks the manager
and monitor. The original interactive Share actor's session is not present on
that customer run; no local membership or profile mirror substitutes for UOA.

**Clients → Channels → the email account → Agents → Ask colleagues in** owns
the question target. Off is the default. A current account manager can select
one standard project channel in the selected team which they can read and the
named responder already belongs to. The adjacent link opens that same channel;
the existing Email Trigger's Clients source doorway leads to this account setup.
The live PA or Agent Designer uses the same `email_account_clients_access`
writer: read its named agent's `questionChannels`, then set `questionChannelId`
to an eligible ID (or null to disable). Omission preserves the target; legacy
`allowed` remains helper-only and cannot be combined with a target. Roles,
incoming readers and the existing primary responder are never changed silently.

Ensure the responder has `clients_ask` enabled. This ordinary shared builtin is enabled by default unless its agent policy denies it. Readback reports the current per-agent default/enable/disable verdict; an explicit denial links to the agent’s existing Access → Tools control. It is available only inside the
existing Clients tool family. An exact `clients.reply` customer wake can use its
current `clients_read` receipt to ask the configured channel. No generic channel
or card tool is granted. The server-authored card names the receiving mailbox,
customer, question and original message, with one answer field and **Share
answer**. This explicit human action releases only the submitted words for that
customer. Ordinary replies, incidental channel chatter and model-authored cards
never release content. Static card labels follow the viewer's language; customer
and colleague words stay unchanged.

Answer release is deliberately human-only: the existing viewer-scoped AgentCard
response route requires a signed-in human, permitted browser origin and fresh
team authority; paired credentials and delegated agent contexts are refused even
when their actor is a user. No general card-response, disclosure or approval MCP verb is
introduced. Assistants can configure the manager-owned target and ask the bounded
question; they cannot manufacture a colleague's intentional release.

The durable binding includes the endpoint, stream, exact recipient and inbound
message, current conversation/send fence and role configuration revision.
Grantor, monitor and answerer UOA reads are prepared before locks and revalidated
with the same receipts under the canonical Clients locks. Current team access,
manager grant, role, channel availability and agent binding must still stand.
The email role/target UI writer uses the current signed-in manager's prepared
authority under the same endpoint lock, as its assistant mirror does.
Unavailability is retryable and grants nothing. Newer customer input or another
receipt-changing decision invalidates the old question; old cards remain as
history and a current customer wake may ask a fresh question.

Sharing explicitly authorizes the agent to use the submitted answer in its reply
to the named customer without another Send; the card states that before the action.
It atomically claims the card, writes an internal Clients note and queues
the existing `comms.agent.wake` with the exact question ID. The question is
durably bound to the server-created answer kickoff message. Only its first fresh
`clients.reply` run, matched through its stored trigger, can use that authority;
ordinary or resumed runs, a copied pointer, a generic receipt and Share-style
model cards cannot borrow it. Its fresh customer-purpose run reads the note
with a new `clients_read` receipt and answers through `clients_reply`. It does
not resume the original document/tool checkpoint or import project history.
Original protected provenance stays on that run and the question card's
destination-relative basis; only the intentionally submitted answer is released.
Any arbitrary private/project source read by the answering run still requires
disclosure approval. A matching open question blocks premature replies; its post
and answer advance the normal send fence. Thread serialization retains a quick
answer behind the original turn, and the existing durable send claims, role,
customer-purpose boundary, reply limits and SMTP receipts remain authoritative.
The model's rerendered kickoff names this validated narrow answer scope. Ordinary
Draft wakes retain human Send guidance. Sharing confirms **answer shared / agent
resuming**, never email delivery. The permission covers only this original
customer message while its role/target and receipt fences remain current; a
new customer request or takeover invalidates it. Replay uses the same durable
send key and cannot emit a second email.

The readable staff card reports delivery separately from Share answer: resuming,
access stopped, needs review, not sent, or sent after an exact SMTP settlement.
No provider error or private run content is sent to the customer. Staff can ask
an account manager to check access or the existing customer activity; sharing
an answer never implies SMTP success.

A pre-inference question-answer run failed by the missing unattended UOA issuer
reference is recoverable after the repair ships. Existing Clients maintenance
revalidates fresh manager, monitor and answerer UOA proofs before locks and
consumes those same proofs under the conversation/question/slot locks. It retains
the failed run, event and note and atomically binds one new empty-context run in
`CommsQuestion.answerRecoveryRunId`. Only the original kickoff and this exact
server-owned recovery may use the intentional answer; a copied kickoff, generic
restart or continuation cannot borrow it. The original receipt, newest owed
inbound, role/target revision, current channel access, send fence and caps remain
mandatory. Any inference, tool, checkpoint or transport effect excludes this
recovery; genuine revocation stays closed. Temporary UOA outages at kickoff use
the existing queue retry rather than a terminal permission denial. A denied
candidate is revisited without overwriting it; failed recovery is never blindly
replayed. The exact server-bound empty recovery freshly admits its released
answer; ordinary restarts still require parent context. Maintenance replaces
only its known pre-manifest setup failure, under existing locks and no-prior-work
checks, retaining both failures and the answer. Other failures remain closed;
ordinary email still requires human Send.

This adds no trigger engine: Clients-owned Inbox intake remains the customer
wake. A generic selected Inbox reader still suppresses that Clients wake. See
[focused verification](../testing/clients-questions.md).
### Clients draft review in the conversation

Frozen review preserves the selected-email coverage and authorized attachments together. A failed full reread hides the retained reply context as well as the email body and attachments.

The Inbox conversation's **Review** action opens the canonical frozen email
form in the shared dialog, using its one heading. Reading that proposal does not require membership
of the agent's activity room and never enrolls the reader there. The projection
resolves only the current waiting run's approval, checks that its frozen
Clients receipt belongs to this conversation, and applies the existing named
approver, selected-team, conversation and mailbox authority checks. Send and
Cancel still resolve the original approval; a missing or changed proposal
shows an unavailable state instead of opening an unrelated draft.

Frozen approvals and editable Clients email replies share `MailDraftForm`.
The dialog owns its heading. A failed full reread hides retained fields and
attachments; Send is disabled during loading or after failure, while Cancel
remains available without another model call.

Clients frozen proposals accept the same bounded `attachmentIds` selection as
the send tool. The full argument hash covers that selection. Preview reads
check each stored file through the normal selected-team attachment ACL, verify
its immutable bytes through the shared bounded mail file reader, and return
only authorized name/type/size and ordinary authenticated download paths. A
removed, unreadable, cross-team or missing file makes the proposal unavailable.
The shared attachment cards and viewer show those files inside the review form;
there is no separate upload or access grant. Attachment-free older preview
responses retain their original shape.

The local headless `test:e2e:connected-mail` journey includes sent-card recipient
visibility, adding recipients through Edit, and Inbox review with authorized
attachments, refused Send, explicit retry and Cancel at desktop and phone widths.
For a focused repeat, pass `--review-only` to the same command; it runs those
shared cases and saves separate `connected-mail-review` screenshots without
replacing the completed provider, attachment-send and navigation evidence.
The frozen preview regression combines selected-email coverage with authorized
attachments. A failed full reread hides retained source subjects and counts as
well as recipients, body and attachments; Send stays disabled while Cancel
remains available.
