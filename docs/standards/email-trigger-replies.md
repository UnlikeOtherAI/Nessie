# Owner-scoped automatic email replies

Automatic replies for a private Personal Assistant live in an **Email received**
trigger. The trigger detail owns the permission; its setup builder and the
assistant's request card are the in-context doorways. Existing account
notification triggers and their instructions remain intact. No polling engine,
global mail grant or inferred consent is added.

The owner chooses a registered receiving account and one registered
correspondent under **Reply only to emails from**, which lists addresses only
and appears only for Prepare a reply and Reply automatically (Review reads every
sender). From is always the receiving account ("Replies are sent from …"); the
correspondent is the pinned To address. Private SMTP/IMAP and native Google
accounts support this permission. Microsoft continues to offer its existing
review path. Shared Clients mail uses the existing Clients responder role and
customer receipt, never this private permission.

**For the owner, creating the watch is the approval.** With Reply automatically
chosen, the builder states the terms in one sentence ("{agent} will reply to {address} from
{address}, in the same email thread. It never copies anyone in or starts new
emails.") beside **Allow for** (30 days by default). **Create trigger** calls the setup writer,
then the existing request route for that watch's current scope, then the
existing approve route for exactly that request with the chosen duration. A
refused request or approval leaves the dialog open with its reason; pressing it
again reuses the same saved watch. An Edit keeps the saved mailbox, address and
behaviour (it saves its other fields as they change), so a later approval is the
trigger page's one press. When the trigger's permission is off — never
allowed, stopped, expired or invalidated by an edit — the trigger detail offers
the same one press (**Allow automatic replies**, with optional project
information and **Allow for**).

The assistant may read, request or stop the owner's permission through
`email_trigger_reply_permission_read`, `_request` and `_revoke`, on a live turn
in the owner's private PA or Agent Designer conversation. A request is pending;
only the owner can activate it. The trigger detail answers it in one line,
"{agent} asked to reply automatically to {address}.", with **Allow for**,
**Allow** and **Decline** (Decline is the existing revoke). The review card's
**Review permission** action is navigation only: it opens that trigger without
answering or claiming the card, posting a reply or waking the agent. Only the
owner's own press — **Create trigger**, **Allow automatic replies** or **Allow** — calls the
approve route, which refuses agent actors and paired credentials.
Only an active grant shows **Ends** or an indefinite duration; a pending or
invalidated request never appears allowed until the owner grants it.
The request tool delivers this single card; the assistant does not repeat the
same instructions as another prose message.
Every state names From, To and the saved instructions; an active or requested
permission also names its project information, and an allow names its duration.
Agent credentials cannot activate it. A private automatic reply trigger owns the provider conversation while its
consent remains active. To move replies to another trigger, stop the first
trigger's automatic replies and grant the replacement. Takeover does not
release a previous send. The receiving account's send ledger keeps one key
per inbound message across triggers, and retains uncertain deliveries for
reconciliation.

The permission is product data:
it stores stable UOA references and authorization terms, never human profile
copies or credentials.

`email_trigger_reply` accepts reply text and the delivered IMAP
UID/folder/UIDVALIDITY or native messageId/threadId. The server reads the original
provider message and derives From, To, subject and reply headers. Arbitrary
recipients, CC/BCC, forwarding, attachments and new messages are absent from its
schema. Manual fires, history replay, interactive turns and other agents cannot
borrow permission. Ordinary Gmail sends require their exact human Send approval. This private
permission cannot borrow that approval or the separate Calendar-only standing
permission.

Admission checks durable delivery lineage, trusted receiver source, future
arrival timestamp, current trigger/private destination, owner, registered
accounts, provider message identity, original recipient and parsed single From.
Automated, bulk and delivery-report headers are refused; replies carry
`Auto-Submitted: auto-replied`. Same-subject mail is never identified by content.
The model decides whether an email needs a reply, following saved instructions.

Each provider write rechecks fresh UOA selected-team entitlement, the captured
authorizer, mailbox access/capabilities, ownership revisions, saved watch
definition, optional project authority, expiry and revocation. UOA reads are
prepared before locks. Account, trigger and permission locks serialize transfer,
edits and revocation with the provider write. Revocation does not delete history.
Source or instruction edits require a new review.
Registered correspondent choices use the same current account visibility as
setup: the owner's private accounts, or selected-team shared accounts while
the caller retains the management role that exposes them.
The private watch requires effective Inbox action None. Selecting any generic
reader, including the same PA, makes the saved permission unavailable and
refuses dispatch; that dedicated reader remains the only incoming wake.

Disclosure and source version checks still apply. The automatic run starts from
its exact delivered correspondence and saved owner-reviewed instructions. It
does not read PA chat history, later chat arrivals, personal or learned recall,
unrelated goals, browser/machine state or foreign tool context. It holds only
the exact arrival read, reply and read-only project document operations. Project
reads must name a project-visible space or page in the reviewed project; private
spaces and other projects are refused before content is fetched. Only published
project-visible document versions are admitted. The space catalogue also names
only currently readable project-visible spaces of that exact reviewed project;
personal, agent-owned, restricted and unrelated space names remain withheld. Private conversation or private
mail provenance is excluded even inside the selected project's space. Current
owning-team/shared-mail provenance can accompany an actually read published
document of that project; it never authorizes other team or mailbox reads. A
retained shared agent instruction scope is admitted only when the ordinary fresh
viewer holds it and its current nondeleted, team-visible shared agent is bound to
a public standard channel of that exact reviewed project. Private, deleted,
foreign-team and unrelated agents remain refused. A newer hidden draft does not
replace the selected published version or expose its metadata.
Before SMTP/Gmail dispatch, every admitted document receipt must still match its
version, content hash, current published pointer, space entitlement and source
audience. The existing owner transaction reuses its prepared UOA proof; shared
row locks on the version/page/space, project and instruction agent/binding/channel
serialize source publication, privacy, transfer and deletion through the provider
write. No identity network read runs inside these locks. A trusted
arrival scope hash gates this frame, and continuations inherit only that same
arrival's working context. The ordinary PA and notification paths keep their
existing context and tools. A queued dedicated reply remains confined by its
server-issued purpose and durable scope receipt even if the mutable watch changes
to Review, loses its source, or its permission is revoked. Invalid current scope
stops setup before always-loaded catalogue skills, private history, browsers or
broad tools are loaded; it never falls back to ordinary PA context.
Approved trusted receiver deliveries carry `email.trigger.reply` through the
existing thread queue's drain-alone seam. Each arrival keeps its UID/native
receipt and captured authorizer; ordinary chat and other arrivals cannot be
batched into its frame. Manual payloads cannot stamp that admission purpose.
The private PA slot has no shared-room presence principal: authority comes from
the captured watch authorizer and its current owner-only private home.

Navigation-only permission cards use the shared renderer's local headless
`pnpm --filter @nessie/admin test:e2e:finance-cards -- --permission-only` fixture.
At phone and desktop widths it verifies the named receiving account and
correspondent, exact trigger destination, no response/activation request and no
Answered state. The actual API card-response regression rejects a forged
submission of this link without card, message, audit or wake writes.
The owning permission page's corresponding state checks use
`pnpm --filter @nessie/admin test:e2e:agent-triggers -- --email-consent-only`;
pending and invalidated requests show no grant duration, while actual approval
shows its chosen expiry and ordinary stopped/refused states stay honest.

On a failed permission read, hide the old terms and decision controls until a
fresh read succeeds. Retry reads only the current permission. It cannot
request, approve or revoke permission. In the `email-consent` fixture,
`refuse=once` fails the first read and `refuse=1` keeps failing. With
`permission=pending&refuse=refresh`, the read after a mocked decline fails.
Retry must show Stopped with just one revoke. Repeat these cases with
stubbed permission reads on iOS and Android.

Additional project information requires the exact selected project in the owner
review; other private conversations, projects and organisation sources remain
refused at final send too.
Existing durable SMTP/Gmail actions own idempotency and ambiguous delivery
recovery. A provider-message key survives run retries and permission renewal;
an unknown delivery never becomes an automatic resend.

Only matching arrivals owned by an active approved watch suppress duplicate
owner notification work. Unmatched senders retain existing notification policy.
IMAP receipt batches are partitioned by UID, preserving unrelated mail in the
same arrival. Sent, Spam and Trash exclusions and current folder policy remain
authoritative.

Focused verification uses `test:email-trigger-replies` through Turbo with an
exclusive migrated `DATABASE_URL`, plus the local headless trigger permission
journey. Browser suites stay out of CI.


The initial automatic prompt contains the reviewed project reference, never an
unrecorded inventory of its space names. The model uses the existing admitted
`kb_list`; restricted, personal and agent-private spaces remain excluded. Search
receipts identify exactly the immutable version that supplied every returned
passage, and a later publication is revalidated before SMTP/Gmail transport.


A source-restricted published document remains unavailable until an entitled
person explicitly [shares its exact published body with the project](document-body-sharing.md).
That body-only read carries its current disclosure grant into the final send
check; raw ancestors and separately consumed private sources remain restricted.
