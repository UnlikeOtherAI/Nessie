# Clients › Outbox

The Outbox holds emails and texts for review. An agent can prepare a message
with its reason and evidence. A person can also prepare a follow-up from the
original conversation. Sending now or scheduling a reviewed item authorises
delivery. The design history is
[the finished plan](../done/2026-11-05-clients-outbox.md). The contract is
`packages/schemas/src/outbox.ts`, `outbox-tools.ts` and `outbox-words.ts`. The
rules are `packages/team-admin/src/outbox/`. The tables are `OutboxRequest`
and `OutboxItem`.

## Preparing and sending are different paths

- **Send** tools (`clients_text`, `clients_reply`) send as soon as the call is
  allowed. They are for when a person asked the agent to send.
- **Prepare** (`clients_message_prepare`) sends nothing. It adds one item per
  person to the Outbox. An agent prepares when a person asked it to prepare,
  draft or write messages for them to check, or did not ask it to send. That
  judgement is the model's: the tool descriptions and the `clients` category's
  operating guide (`packages/schemas/src/tool-categories.ts`) state the two
  paths, and no code reads a message for intent.
- An outreach batch (`clients_batch_propose`) is a third thing: one message to
  many people, approved once. The Outbox is one message per person, reviewed
  one by one. They stay separate sections.

## Words

- **Request**: what a person asked an agent for, like "Pubs within ten miles"
  (`OutboxRequest`). It belongs to its agent and team, and remembers the
  conversation it came from (`threadId`), the person who asked for it
  (`requestedByUserId`), and its card (`cardMessageId`).
- **Item**: one prepared message to one address (`OutboxItem`). It holds the
  agent's version (`agentSubject`, `agentBody`) and the words as they will go
  (`subject`, `body`). A request keeps a stable send intent for each message. Separate
  intents can address the same person. Older calls retain their address-based replay fence. The reviewed email's To,
  Cc and mailbox are stored alongside the original preparation.
- **Evidence** is a reference: kind, title, detail and an `href` that is a
  Nessie path or an `https` address. Nothing is copied into the Outbox. The
  page it opens applies its own access.

## Lifecycle

`to_review` → `sending` → `sent`, or `to_review` → `scheduled` → `sending` →
`sent`. `to_review` → `with_agent` (sent back) → `to_review` (rewritten).
`to_review` → `skipped` → `to_review` (Review again). `with_agent` →
`to_review` (Review it myself). `scheduled` → `to_review` (Cancel schedule).
A send that does not leave returns the item to `to_review` with its reason
(`failureCode`, `failedAt`).

Every answer names the `revision` the person saw and holds the item's row
lock (`lockOutboxItem`). A newer revision is refused
(`OUTBOX_REVISION_CONFLICT`), never merged. The status vocabulary, the
channel and the failure codes are SQL `CHECK` constraints.

Each list is a view: To review, Scheduled, With the agent, Sent (sent and
sending), Won’t send (`outboxViewOfStatus`). The button that puts a message there
says **Don’t send**. The stored status, the `?view=` value and the MCP action
keep `skipped` and `skip`.

## On a phone

A prepared message fills the phone: no cards, no borders and no tab bar
(`isFullScreenTaskRoute`). A tablet keeps its list and navigation beside it.
SwiftUI (`ClientsOutreachReader`) and Compose (`OutboxReader`) follow the same
rules:

- The top bar holds Back, **More** and a paper plane that sends at once.
- To, Cc, From, Subject and the message are lines separated by hairlines. Cc
  shows when it has an address or while the address rows are being edited, and
  leaves again if it stays empty.
- The message grows with its text and the page scrolls. The signature follows
  directly under it and cannot be edited there.
- Formatting and the paperclip appear above the keyboard while the message has
  the focus.
- Edits save themselves after a pause, on Back and before Send. A save that got
  no answer goes out once more after two seconds, with the same idempotency key,
  before the person is told. If that is lost too, the saved words are recognised
  when the message is read again and are not reported as another person's edit.
- **More** holds Schedule, Send back to agent, Track opens, the signature
  choice, Undo my edits, Revision history, Why this message and Don’t send.
- A notice appears only when something needs attention or the message can no
  longer be edited. The list already says that a message waits for review.
- Senders come from `/api/v1/comms/outbox/email-senders`, as on the web. That
  list includes the reader's own private mailboxes, which
  `/api/v1/comms/endpoints` leaves out. If the draft's From is an address the
  reader cannot send from, Send offers their own addresses. Only a reader with
  no address at all is told who can send it.

## Who may do what

Everything is inside the selected team, while the reader is a live member of
it ([team model](team-model.md#the-team-is-the-data-boundary)). Every member
of the team reads every item, as every member reads the Inbox
(`outboxReadableWhere`); this matches the `team` scope an agent's Outbox read
stamps. Another team's item answers exactly as a missing one does. Narrowing
to one request is an explicit filter (`?request=`), never a session default.
The readable predicate is a parameter of the list and the item read
(`listOutboxItems`, `loadOutboxItem`), so an agent's reader goes through the
same functions.

- **Send and Schedule** need the reader's own responder or manager grant on
  the channel, live, through the Inbox's first-message check
  (`maySendFromCommsEndpoint`). For email, From lists the selected team's eligible channels and the reviewer's active private
  SMTP and Gmail senders. Choosing a private sender keeps the draft in review. Its owner can send or
  schedule it. Other team members gain no mailbox access to unrelated personal mail. The original draft retains its audience.
  The outbound stream waits in `Outbox → Sent` (`awaitingFirstReply: true`) until the customer replies.
  Targeted reply sync (`syncPrivateOutboxEndpointReplies` via worker sweeps, arrival events, and Inbox loads) backfills `outbound:` stream thread IDs and imports replies exclusively for existing `outbox-private:` streams — never scanning or importing unrelated personal threads.
  Once a customer replies, the conversation clears `awaitingFirstReply` and enters `Clients › Inbox` for the team (and supports CRM/assignment workflows), while direct replies (`canReply`) and attachments dispatch remain strictly restricted to the personal mailbox owner. Source ownership and revision
  are checked again at dispatch. Paired MCP programs can choose the paired person's own private From using the
  Clients scopes. An agent preparing first-contact drafts can use the private address its owner names in
  the current human request, or a mailbox the owner has granted that agent. If the current mailbox
  is unavailable, a reviewer can select another one they can use.
- In the owner's Personal Assistant conversation, `clients_outreach_manage` lists granted private
  senders and editable first-message email drafts in the selected team. `outbox_set_sender` saves
  the From address and an optional Markdown signature on up to 50 reviewed drafts. A stale revision
  rolls back the whole selection. Each message stays in To review until the owner sends it.
- **Edit, Don’t send, Review again, Cancel schedule and Send back** need a responder
  or manager grant on the channel the item was prepared on, or being the person whose request it
  answers (`outboxAnswerableWhere`, checked under the item's lock by
  `lockOutboxItem`). Anyone else who reads it is refused
  `OUTBOX_NOT_AUTHORIZED`.
- **What the reader may do is the server's answer, per item.** The item view
  carries `canSend` (send or schedule now) and `canChange` (edit, skip, send
  back, take back, cancel a schedule, restore), computed by the same
  predicates (`outboxSendableEndpoints`, `outboxAnswerableItems`). The admin
  draws only the controls the reader can use. A reader with neither sees the
  message and its reasoning under one line: "You can read these messages.
  Someone who answers this channel can change and send them."
- **Send back** also needs the reader to be able to write in the conversation the
  request came from (`findThreadForUser`), because the note is their message
  there. Anyone else is told so (`OUTBOX_NOT_ANSWERABLE`, `reason:
  conversation`).
- No item is an approval request, and none opens an approval gate
  ([approval gating](../approval-gating-spec.md#2-core-rules)). The request
  card is the conversation's only trace.

## Sending

One claim, one sender, one settlement, shared by a person's Send now (API) and
a scheduled send (worker) (`packages/team-admin/src/outbox/deliver.ts`):

1. **Claim.** Under the item's lock, the words and email addressing become the item's, a fresh
   `sendKey` is written and the item moves to `sending`
   (`claimOutboxItemForSend`, `claimScheduledOutboxSend`).
   The claim records the same key in `emailAddressingClaimKey` for email. The
   database rejects claims that would send reviewed addressing with older code.
   Rich email claims also record `emailMediaClaimKey`. The [media fence](email-media.md#send-paths)
   keeps older senders from claiming those drafts.
2. **Send** through the channel's own first-message sender with the key as its
   idempotency key, so the key becomes the `CommsMessage.clientRequestId`
   (`sendOutboxClaim`). Email is `startCommsEmailConversation`. It sends one
   email to the reviewed To and Cc addresses, using the first To address
   for the new conversation. A text is
   `sendCommsFirstSms`: a new conversation, or the one the number already has
   on the channel when its author holds it. Otherwise the item is `held` and
   nothing is sent. Outreach sends its texts through the same function.
   Signatures, translation of the conversation and delivery state are the
   sender's, unchanged.
3. **Settle from the message the key left** (`settleOutboxSend`). A message
   that has not failed may have left, so the item is `sent`, linked to its
   message and conversation; its delivery ticks tell the rest. No message, or
   a failed one, means nothing left: the item goes back with the reason.
   Nothing is sent twice on a guess.

| Sender answer | Failure the reader sees |
| --- | --- |
| `BILLING_SMS_INSUFFICIENT_CREDITS` | `credits` |
| `ADDRESS_INVALID` | `address` |
| the number is held by someone else | `held` |
| `FORBIDDEN`, `NOT_FOUND`, a prepaid authority refusal, a denied saved authority | `authorization` |
| `PROVIDER_REJECTED`, `PROVIDER_FAILED`, `MESSAGE_TOO_LONG` | `rejected` |
| `EMAIL_MEDIA_REFUSED` | `media` |
| a claim a stopped process left | `interrupted` |
| anything else | `sender` |

A person's text is paid from the team's prepaid credits on their own UOA
standing (`humanSmsPrepaid` in the API, `personSmsPrepaidAuthority` in the
worker). Send now answers the item, or `OUTBOX_SEND_FAILED` with
`details.failure` when nothing left. WhatsApp is not an Outbox channel: there
is no one-to-one WhatsApp sender, so `OUTBOX_CHANNELS` is email and SMS.

Outbox review uses the composer's `POST /api/v1/comms/email-media/check` with the
current Markdown. Sharing state comes from that live check. **Send now** and
**Schedule…** prepare media before admission and can share a document when
the reviewer has permission. Paired MCP Send now can use an existing link.
If a scheduled send finds a picture or a linked document unavailable, the
item returns to **To review** with `media`. The reviewer can restore or
replace the item, or remove it and send again.

## Tracking Outbox email

The switch beside Message saves with the draft revision and defaults on. Admin → Clients → Email tracking
controls the whole selected team. Turning it off retires issued pixel tokens and deletes recorded image
loads. A later enable applies to future sends. Sending requires a configured HTTPS public API origin
to include the image. An unsigned plain-text message gains an HTML alternative only when tracked.
The public GET records the first image load for the message within 90 days. Any recipient, a mail proxy,
a forwarded copy or the sender's own Sent folder can fetch the image. A structured mailbox delivery
report can arrive independently and survives switching opens off.
**Clients → Outbox → Sent → Email outcome** filters the team's readable sent
email before pagination, including previously answered messages. Bounce reasons
include invalid address, mailbox full, mail policy, retries ended and other.
A linked contact's **Conversations** tab shows these same bounced messages.
It matches the sent message's primary address to that contact in the selected
team and links to the original Outbox item. The transport record is stored
with the send and read when the CRM view opens.

Recovery settles from the existing message. A replay whose pixel or origin has changed cannot replace
a fingerprinted send or resend it on a guess.

Paired MCP clients use `nessie_clients_outbox_tracking_get` with `clients_read`.
`nessie_clients_outbox_tracking_set` requires `clients_write` and live team management authority.
`nessie_clients_outbox_message_tracking_set` needs `clients_write`, the item's revision and the
same permission as editing the draft. `nessie_clients_outbox_list` includes the message preference,
effective availability, first image load and any matched delivery report.

## Scheduling

Schedule… asks for a time in the reader's zone, at most 90 days ahead. The
default is the agent's `sendAt` suggestion while it is ahead, else 09:00
tomorrow (`OutboxScheduleDialog`). Scheduling (`scheduleOutboxItem`):

- fixes the words, sender and recipients as they stand;
- checks the scheduler's grant on the channel;
- captures their original authority once (`captureSavedActorAuthority` into
  `scheduleAuthority`);
- writes a new `scheduleId`;
- queues one `outbox.send` job for that moment (`enqueueOutboxSend`,
  `availableAt`).

Rescheduling or cancelling makes an older job a no-op, because it carries
another `scheduleId`.

The job (`worker/src/control/outbox/send-scheduled.ts`) re-admits the
captured authority (`prepareSavedActorAuthority`). It sends only while the
scheduler still holds their grant and their authority is consumed afresh, so
a person who lost the team or the channel is never sent as. A standing nobody
can read yet waits. A "no" returns the item to To review as `authorization`.
A passing fault (`PREPAID_UNAVAILABLE`, `SENDER_FAULT`, `CONVERSATION_CHANGED`,
an unreadable standing) keeps it scheduled for up to an hour after its time,
then returns it to To review.

The sweep (`worker/src/control/outbox/register.ts`, `withSweepLock('outbox-sweep')`,
every minute) does two things:

- settles claims older than four minutes from the message their key left
  (`settleStaleOutboxClaims`);
- queues a job, keyed per five-minute slot, for every scheduled item a minute
  past its time, which covers a lost job and a retry.

## Paced Send All and seen state

- **Send all** (`POST /api/v1/comms/outbox/send-all`, `packages/team-admin/src/outbox/send-all.ts`
  and `pacing.ts`) queues every eligible `to_review` or `scheduled` item matching
  the active Outbox filters. Items currently `with_agent`, stale follow-ups,
  unsendable drafts, or items missing a subject or body are skipped. Eligible
  items are grouped per sending endpoint and paced to avoid anti-spam lockouts:
  - **Mailbox senders** (Gmail OAuth, Google Workspace, Microsoft 365, and
    unrecognised SMTP relays) use human-like jittered spacing (45–95 s for the
    first 19 messages per mailbox, widening to 90–160 s beyond 20).
  - **Transactional relays** (Amazon SES, SendGrid, Postmark, Mailgun, Resend,
    Brevo, SparkPost, SMTP2GO, Mandrill, Mailjet, ElasticEmail, SocketLabs,
    ZeptoMail) send in micro-batches of 10 with 400–900 ms intra-batch jitter
    and 4–8 s between batches.
  - **SMS and Apple Messages** pace at 1.5–3.5 s per message.
- **Per-user seen state** (`outbox_item_seens`, `packages/team-admin/src/outbox/seen.ts`,
  `POST /api/v1/comms/outbox/items/:id/seen`) records `(itemId, userId, seenContentVersion)`.
  It accepts `{}` or no body from a permitted origin for a signed-in reader in the selected team.
  An item shows as `seen: true` when `seenContentVersion >= contentVersion`. A person's edits
  advance both versions for that editor. An agent rewrite advances only `contentVersion`,
  so the new revision stays unseen until the person opens it. Opening the editor never saves a revision.

## Sending back

Send back… asks what should change, and offers the same note for the
request's other waiting messages. `sendBackOutboxItems` marks them
`with_agent` with the note. The API (`api/src/services/comms/outbox-send-back.ts`)
then writes the reviewer's own message under the request card:

- The message is in the reviewer's UI language (`outboxSendBackContent`),
  carries `metadata.outboxSendBack` with the item ids, and inherits the card's
  disclosure basis.
- Conversation prompt assembly (`worker/src/run/execute/outbox-conversation-note.ts`)
  attaches structured batch context (`requestId`, returned `itemIds`, and live
  per-status counts across the batch) onto `outboxRequestRef` and
  `outboxSendBack` turns so the agent sees whether sibling `to_review` or
  `scheduled` drafts remain in the batch, separates recipient-specific edits
  from reusable procedural or structural lessons (saving them via
  `memory_save` with `kind: "procedure"` and any working record), and rechecks
  all remaining `to_review` drafts when the lesson is structural or the
  reviewer asks to check the others.
- It wakes only the preparing agent, structurally, as a card press does. The
  same transaction writes the note's message id on every item it sent back
  (`OutboxItem.sentBackMessageId`, a column no client writes) and enqueues the
  decision with only that agent offered (`buildCardOrchestrationPayload`,
  `enqueueOrchestrateDecide`). The orchestrator answers it from that column
  (`resolveOutboxSendBackDecisions`), never from the note's words and never
  through the room's engagement judgement, which may choose to stay out.
- The agent reads the messages with `clients_outbox_read`, which returns the
  words as they stand, including the reviewer's edits, the note, and when
  reading `with_agent` the live `requests` batch status counts (`to_review`,
  `with_agent`, `scheduled`, etc.) plus guidance to inspect `view: "to_review"`
  for remaining sibling drafts in the same request.
- It rewrites them with `clients_message_revise` (using `expectedRevision` for
  editable drafts still in `to_review`). Each returns to To review marked
  rewritten. Open **Revision history** below the message to read the latest
  rewrite note and inspect saved versions.

## Agent tools

`packages/runtime/src/builtin-clients-outbox-tools.ts`, run by
`worker/src/run/pa-tools/clients-outbox-tool.ts` and `clients-outbox-read.ts`.
All three are Clients tools: the generic catalog requires connected Clients
channel membership and the agent's tool policy. Preparing and rewriting are
writes, so a `read` role is refused both
([reading and writing](clients-meta-channels.md#agents)). Preparing additionally requires an authorized SMS or email
channel at invocation. The Personal Assistant and global agents never prepare
(`sharedAgentOnly` and source admission), and a customer's wake holds none of
these tools (`clientsReplyRunHolds`).

**Source admission.** An Outbox item has no disclosure basis: every member of
its channel's team reads it, and a customer once a person sends it. So
everything the run read must be the team's to read, or released by the person
asking (below). The team's own material
(`teamAudienceBeyondTeamReadable` in `team-audience.ts`) is the team,
its organisation, and what every member of that team may read: a public project, an ordinary public channel (the room most runs work in) and an
agent the whole team can read (`buildTeamReadableAgentWhere`, the scope a run
carries for its own shared agent)
([public means public within the team](team-model.md#the-team-is-the-data-boundary)).
An ordinary public channel has `type: standard`, no `systemChannelType` and
no `dashboardId`. Dashboard conversations, direct messages and system rooms
keep their own access boundary regardless of their stored visibility.
Any other scope — a person's (a client record or next step read as them), a
protected project's, another team's project, a protected or private
conversation, a private agent's material, a document's — is released by
[requester authority](disclosure-boundaries/requester-authority.md)
(`assertOutboxSourcesShareable`, `requester-authority.ts`): the person whose
own live turn the run serves is a member of the channel's team and can read
every such source right now, read again at the write with their live
entitlements. A specialist or returning coordinator can also prepare or
revise a draft for that person when the assignment leads back to their
verified chat trigger. Within a job only the assigned specialist can use this
proof, including when returning from a temporary worker. The proof belongs to
the specialist, never the returning lead. Whether the person presses Accept,
types an acceptance or reopens the job, the current approved revision must name
the external destination `clients_outbox`, explicitly set `destination.audience`
to `team` and name the specific operation
(`clients_message_prepare` or `clients_message_revise`) in `allowedActions`.
A private chat plan alone cannot release material into the team Outbox. New requests keep that person's `requestedByUserId`.
This grants no right to send or schedule. A schedule, unattended trigger or
assignment without that proof still requires team-readable sources.
If the person cannot read a source, has left the team or cannot be verified,
`clients_message_prepare` and `clients_message_revise` refuse.
Nothing is prepared, and every release and refusal is audited as
`disclosure.write_release`. The Personal Assistant's own conversation stays its
owner's and needs no release.
A run whose sources are all the team's prepares, live or not.
`clients_batch_propose` still requires a live turn to release restricted sources
([outreach agent tools](outreach.md#agent-tools)).

The Tools switches alone do not grant channel access. Save the shared agent's
**On request** role on a same-team connected channel first. Run setup projects
Clients operations from that membership and the agent's tool policy; removing
the membership withholds them again, and dispatch rechecks the current source
authority. A read-only channel may hold prepared messages but cannot send them.

- `clients_message_prepare` starts a request with `request` (a few words) or
  adds to one with `requestId`. It takes at most 25 messages a call and 1,000
  a request. Each message has the recipient, the words (an email needs a
  subject; a text has none and at most 1,600 characters), the reason,
  findings that point at the message's own evidence ids, and an optional
  `sendAt` suggestion. A run nobody is live in may prepare. The answer names
  what was added, what was a duplicate and what was refused and why.
- The first call of a request posts the request card in the run's
  conversation: a presentational pointer, `metadata.outboxRequestRef`, written
  only by the server ([agent cards](agent-cards.md)). The admin's
  `OutboxRequestCard` renders `GET /api/v1/comms/outbox/requests/:id` for the
  viewer right now, with counts per list and a link into the Outbox narrowed
  to the request. A viewer who can see none of its messages, and did not make
  it, is told so.
- `clients_message_revise` acts only on the agent's own requests in the run's
  team, on items `with_agent` or an explicitly versioned draft in `to_review`, and only on a channel
  where its role writes. For a private From selection, the agent revises on the original Clients channel.
  The existing item's sender, recipients and tracking stay with it. The reader's `canChange` uses the same
  channel authority and draft status. An Outbox return note identifies its selected items by the stored
  reviewer message and draft revision during the private-conversation check. `OutboxRevisionSchema` accepts
  `itemId` directly (or `replacesItemId`, or both when identical) alongside `expectedRevision`.
- `clients_outbox_read` is a read: `safe`, no live person, held in scheduled
  runs and withheld only when the run may read nothing of Clients (a customer's
  wake, an untrusted event's wake, no channel row). It reads one list through
  `listOutboxItems` with `outboxAgentReadableWhere`: the items on the channels
  the agent was added to, in any role, and the requests it made itself. Inputs:
  `view` (`with_agent` by default, `to_review`, `scheduled`, `sent`,
  `skipped`), `requestId`, `conversationId`, `since` and `until` on the list's
  own time (prepared, scheduled for, sent, skipped, sent back), `cursor` and
  `limit` (1–100, default 25). The cursor is a keyset: the last item's own
  list time and id (`outboxPagePosition`), so an item moving to another list
  between reads never shifts the next page. `nextCursor` precedes the items in short previews.
  Its time, ID and labelled checksum survive secret filtering. Each read rechecks access
  and refuses a cursor for another organisation, team, agent, list or set of filters.
  Each item is the person's item view, plus for
  a sent one its message's `delivery` (state, delivered and read times) and
  `repliedAfter`, which records whether a qualifying reply settled that specific send. The read stamps the team.
  When `view` is `with_agent`, the response also includes `requests` with per-request status counts so the agent
  knows whether sibling drafts in the batch remain in `to_review` or `scheduled`.

## API

`api/src/routes/comms/outbox.ts`, under `/api/v1/comms/outbox`:

| Route | Does |
| --- | --- |
| `GET summary` | counts per list and the requests with messages waiting (the menu) |
| `GET items?view=&request=&conversationId=` | one list, at most 500, oldest work first (`truncated` beyond) |
| `GET items/:id`, `GET requests/:id` | one item; one request for its card |
| `PATCH items/:id` | the words, while it waits for review |
| `POST items/:id/send` | send now, with the words on screen |
| `POST items/:id/schedule` | send later, with the words on screen and `sendAt` |
| `POST items/:id/{unschedule,skip,restore}` | the answers that send nothing |
| `POST items/:id/send-back` | the note, and `everyWaiting` |
| `POST items/:id/seen` | mark the item's current content version seen by the caller |
| `POST send-all` | schedule all eligible `to_review` or `scheduled` items in paced batches |

Browser changes come from a permitted origin
(`requireMailMutationRequest`), with `expectedRevision`. Refusals are
`OutboxError` codes (`OUTBOX_ERROR_CODES`). People are named at read time by
the people directory (`personDisplays`), never stored. Mutations in the API
and worker publish content-free `comms.outbox.updated` realtime events
(`api/src/services/comms/outbox-realtime.ts`) so Web, iOS and Android update
category counts and rows live without reloading the list; polling remains as
a fallback.

## MCP

Use `nessie_clients_sales_stages_get` (`clients_read`) to read the team's
sales stages and rules version. `nessie_clients_sales_stages_update`
(`clients_write`) saves the full ordered list of stages for a team owner or
admin. Send the version you read. To archive a stage in use, supply its active
replacement by key.

`nessie_clients_conversation_sales_stage_get` (`clients_read`) reads a
conversation stream's stage, generation and available choices.
`nessie_clients_conversation_sales_stage_update` (`clients_write`) saves a
correction with that generation. Both calls require management access to the
relationship's channels and contact. Find the stream using
`nessie_clients_conversation_get`.

- `nessie_clients_outbox_list` gives the draft ID, current revision and saved addressing.
- `nessie_clients_outbox_email_senders_list` lists the draft's available team senders and the paired person's private
  senders. Draft addressing uses `clients_read` to list senders and `clients_write` to save the selection.
- The mailbox owner sends or schedules a private From in Clients › Outbox. Reading mail or managing a private
  mailbox over MCP still requires its own mailbox grant.
- `nessie_clients_outbox_email_update` saves `endpointId`, `to` and `cc` on a waiting draft.
  Omit a field to keep it. Pass an empty Cc list to clear it. Requires `clients_write`.
- `nessie_clients_outbox_email_send` takes the reviewed revision and uses the saved addressing.
  Give `sendAt` to schedule it. Requires `clients_send` and a current grant on the selected mailbox.

The email tools share the Outbox's revision, team and sender checks. The send
and schedule tool records the action under the MCP credential's audit identity.

| Scope | Other tools |
| --- | --- |
| `clients_read` | `nessie_clients_outbox_item_get` opens the body and current revision. `nessie_clients_outbox_summary` and `nessie_clients_outbox_request_get` read the counts and request card. `nessie_clients_outbox_versions_list` and `nessie_clients_outbox_version_get` read saved versions. |
| `clients_write` | `nessie_clients_outbox_update` saves the draft, and `nessie_clients_outbox_send_back`, `nessie_clients_outbox_skip`, `nessie_clients_outbox_restore` and `nessie_clients_outbox_unschedule` move it using the current revision. `nessie_clients_outbox_followup_prepare` prepares a reply to a conversation's latest customer message. |
| `clients_send` | `nessie_clients_outbox_sms_send` sends or schedules a text using the reviewed revision and saved number. |

Email drafts use [Markdown media](email-media.md). An MCP send requires existing
document links. Open the item in **Clients › Outbox** and choose **Send** to
share eligible documents while sending.

## The admin

- **Home:** Clients › Outbox, a section above Inbox (`outbox-menu-group.ts`,
  fed by `useOutboxSummary` in `CommsSidebarNav`). Its rows are the five
  lists. To review, Scheduled and With the agent carry a count. Lifecycle
  starts with Not sent yet when there are items in To review, Scheduled or
  With the agent. That filter works before sales stages are enabled. The
  Inbox uses the team's stages for open conversations once the reader has
  visible Outbox send history. Each fold hides empty queues and disappears
  when it has no qualifying rows. Original request cards remain reachable.
  A first send's conversation stays out of the Inbox until the customer
  replies, in every team ([what the Inbox lists](clients-conversations.md#what-the-inbox-lists)).
- **Page:** `/comms/outbox` and `/comms/outbox/:itemId` (`CommsOutboxPage`,
  surfaces in `clients-surfaces.ts`). The list sits beside the open message
  as the Inbox lays out, and one of them at a time on a phone. A top category
  bar switches views with live counts, a top-right filter button opens the
  secondary filters (`Mine`, `Requests`, `Email outcome`, `Lifecycle`) in a
  sheet, and an animated double paperplane button appears on `To review` and
  `Scheduled` to start paced Send all. Rows use a flat edge-to-edge layout
  with uniform body type, scheduled-only timestamps, a right-hand vertical
  stack of tiny indicators (orange rewrite refresh when `with_agent`, seen eye,
  tracking line chart, `v<contentVersion>`) inside the chevron, and swipe-left
  quick actions (`Don’t send` and `Send`). Returning from an item keeps the list in
  place and updates or animates out only the changed row.
- **Reading order:** the open message reads top to bottom as the reviewer
  decides. First the message, addressed (To, From, then the subject and body,
  editable while it waits; `OutboxMessageEditor`). Then **Why this message**
  (`OutboxReasoning`): why the agent chose this recipient, what it found and
  the evidence, each a shared `Disclosure` that folds on its own and starts
  open. A fold is a device habit, not an account setting: the folded parts are
  one list under `nessie.comms.outboxFoldsClosed` (`outbox-folds.ts`, through
  `lib/storage`), read when a message opens, so a part folded on one message
  stays folded on the next and after a reload on that device. A missing,
  damaged or blocked store opens every part.
- **Saving:** edits are saved a moment after typing stops, before every
  answer and when the page goes away (`useOutboxDrafts`). A draft keeps the revision it started from: a
  version somebody else saved meanwhile refuses the save, and the draft gives
  way to that version with a notice, never saved over it. A save that fails
  for any other reason stops the answer and keeps the draft.
  Answering opens the next message in the same list, which says what just
  went. A refused answer stays on the message and says why.
- **Doorways:** the request card in the conversation the request came from,
  and "Sent from the Outbox: … Why" under a conversation's header when its
  message was sent from the Outbox (`OutboxConversationChip`,
  `GET items?conversationId=`). The sent item links forward to its
  conversation.

## Verification

- `pnpm exec turbo run test:outbox --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin`
  runs the focused gates. Export `DATABASE_URL` for an exclusive migrated
  database first. The gates cover the contract, the lifecycle and its
  refusals, the claim/send/settle table, the scheduled job's authority
  re-admission, stale claims, the agent tools and the menu.
- `pnpm --filter @nessie/admin test:e2e:outbox` serves the real page over a
  mocked API (`admin/e2e/outbox/`), local and headless only, never in CI. It
  pictures every list and state, the dialogs, the request card and the Inbox
  doorway at 1280 and 390 px. It checks that the message sits above the
  reasoning and that a folded part stays folded on the next message and after
  a reload. It then edits and sends, schedules, and checks a refused send.
  `pnpm --filter @nessie/admin test:ui:outbox` (local only) renders the reader
  for the same order and folds, including storage that refuses every call.
- `DATABASE_URL=<fresh migrated database> pnpm --filter @nessie/admin test:e2e:outbox-real`
  runs the real API with its embedded worker, the admin and a scripted model
  (the only double), local and headless only. An agent on the team's SMS
  channel prepares three introductions from a person's ask in a room, and its
  request card appears. The person then edits and sends one, which is refused
  because the deployment has no SMS provider. They schedule one, and the
  worker takes it at its time. They send one back, and the agent rewrites it.
  Finally they skip and restore one.

The API `test:clients-channel-access` Turbo gate covers original-assurance
email role saves, refusals before persistence, Outbox catalog membership and
actual preparation with real PostgreSQL. The UOA HTTP service is a fixture.
Use `test:e2e:outbox-real -- --prepare-only` for the local headless scripted-agent
journey through the request card and review list without Send or Schedule.

### Draft identity and tool reads

To prepare a follow-up on the same thread, pass the canonical message ID as `inReplyToMessageId`.
Before the first customer reply, use `sent.messageId` from `clients_outbox_read`. After a reply,
use the latest eligible customer message on that stream. Preparation checks the account and recipient.
Sending checks the anchor and conversation revision again.

Start a plan with `clients_message_prepare`, a title and a stable `planningToken` for that run. Add later batches by the returned `requestId`. Reuse the batch's `idempotencyKey` only for identical input. An explicit `intentId` identifies one intended send in that request. Give a deliberate second send to the same address its own intent. A generated batch position never requests an additional send. Replaying an identical prepare returns the prior item IDs with zero additions and no new work receipts.

For prospect lists set `firstContactOnly` on every new email batch, including scheduled and catch-up runs. This agent-only option compares normalized original primary addresses across requests by all writers on the same team channel. It includes skipped and previously sent items. A transaction lock serializes competing batches. Check prior correspondence, key accounts and other channels separately. Never infer contact eligibility from an empty Outbox lookup.

The same team-wide unsubscribe and hard bounce checks apply to initial Outbox emails and follow-ups, including additional To and Cc recipients. Exclude suppressed addresses from new draft counts. A verified mailbox report that identifies a permanently invalid recipient adds that address to the team's suppression list. Older `failed_address` reports refer only to the reviewed primary address. These checks cannot detect bounces a provider never reported or that sync could not classify. Check the reviewed To and Cc after media validation, before publishing pictures or document links. For Schedule, validate the time window and the person's authority at that same boundary. Repeat the checks in the scheduling transaction. Send also rechecks the recipients at claim and transport admission. A later change cannot retract an already published link.

A revision retry lists the previously applied item IDs under `replayed` and only new changes under `revised`. Only new changes produce work receipts.

To replace an existing draft, pass its original request ID, `replacesItemId` and `expectedRevision`, or use `clients_message_revise` with those last two fields. Both require the preparing agent's authority on the selected sending channel. Cancel a schedule or reopen a skipped item through the review surface first. A sending or sent item retains its reviewed words.

In `clients_outbox_read` and paired `nessie_clients_outbox_list`, use `lifecycle` for work at a stage. An unfiltered Sent read lists outstanding sends. Request, conversation and item reads can reach completed sends, so use those for historical inspection. For earlier content, pass `itemId` and `history: true`, page with `beforeVersion`, then open one `version`. Each read rechecks the caller's scope. Agent reads return the current team rules and show a stage only where channel access covers its evidence.
