# Facebook, Instagram and WhatsApp channels in Clients

Authoritative standard. [`AGENTS.md`](../../AGENTS.md) carries the one-line
invariant and points here; **this file is the rule**. The design and its
reasons are in [the plan](../plans/2026-09-28-comms/meta-channels.md) and
[its agent chapter](../plans/2026-09-28-comms/meta-channel-agents.md); the
operator's guide is [Facebook and Instagram in Clients](../clients-facebook-instagram.md).
Where the plan and the code differ, the code and this file win.

A Facebook Page's Messenger inbox and the Instagram professional account
linked to it are Clients channels (`CommsEndpoint.provider` `facebook` and
`instagram`), beside shared mailboxes. People answer them from the Inbox; an
agent a manager added answers them too. A WhatsApp Business number connected
through Meta's Cloud API is a channel too (`whatsapp`); its own rules are in
[WhatsApp Business](#whatsapp-business), and everything else here applies to
Facebook and Instagram.

## What is built, and what is not

- **Official Meta APIs only.** Nessie never automates a personal Facebook or
  Instagram account through a browser. A channel is a Page, or the Instagram
  professional account reached through the Page it is linked to.
- **Private messages, and public comments answered by an agent** (below).
  Publishing, insights, lead forms and ads are not channels and are not built.
- **One sign-in**, Facebook Login for Business, covers both products. Instagram
  Login — an Instagram account with no Page — is not built.
- **Files are kept and shown** (below, "Files"): a customer's photos,
  videos, voice messages and files on every Clients channel are fetched and
  stored, and a person sends files on email and a Facebook Page. Instagram
  and SMS send words only — both take a file only by a public link, which
  Nessie does not mint — and shared posts, story mentions and reels stay
  labels, since there is no file to keep. A website chat sends words only:
  its widget shows no files.
- **No contact identity yet.** Meta intake does not create a
  `CommsContactIdentity`, so a Meta stream's `identityId` is null and its
  conversation has no contact. The Inbox names the customer by
  `CommsStream.customerDisplayName`, never the Page-scoped id; the identity
  key shapes are reserved in
  [the contact identity model](../plans/2026-09-28-comms/contact-identities/identity-model.md) §1.
  Contact records already type their provider with the one Clients vocabulary
  (`CommsEndpointProviderSchema`, `packages/schemas/src/comms-provider.ts`), so
  a Facebook identity needs no schema change when intake starts creating one.
  The customer's profile picture lives beside their name on the stream for
  the same reason (below); a contact wears the picture of its newest identity
  whose stream has one, so Meta contacts show it the day intake creates them.

## Credentials

- A Page's token is stored once, sealed with `AT_REST_SECRET_PURPOSE.commsMetaCredential`,
  in `CommsMetaPageCredential`; both of that Page's endpoints point at its
  `CommsMetaPageConnection` (`CommsEndpoint.metaPageConnectionId`). An endpoint
  has a mailbox or a Page connection, never both (a database CHECK).
- `openCommsMetaPageToken` is the one place a Page token is decrypted, and it
  answers only for a connection whose status is `active`.
- A token travels only in the `Authorization: Bearer` header. Both OAuth
  exchanges are sent as a form body, so no token enters a URL; the person's
  user token is used once, to read their Pages, and never stored.
- The connect session (`CommsMetaConnectSession`) is the OAuth state: single
  use, fifteen minutes, owned by the person who started it, its discovered
  Pages sealed with `commsMetaDiscovery` and cleared on completion. Another
  person's session answers exactly as a missing one does. Facebook's error text
  is never stored, logged or shown.
- Both ciphertext columns are part of the at-rest key rotation.

## One owner per account

A Page or Instagram account belongs to one endpoint in one organisation while
it is connected — a partial unique index on `(provider, external_account_id)`
for live Meta endpoints. Two tenants answering one Page would send a customer
two replies; the refusal is the database's, never a check a caller can forget,
and the connect flow reports it as `ACCOUNT_CONNECTED_ELSEWHERE` without
spending the session.

## Receiving

- The webhook's signature (`X-Hub-Signature-256`, HMAC-SHA256 of the raw bytes
  with the app secret) is verified in the API route, **before anything is
  queued**. A bad signature is `403` and queues nothing. A verified body that
  cannot be queued is `500`, so Meta retries. The same bytes queue once.
- Intake takes the endpoint's advisory lock, then the stream's, then the
  conversation row — the order every send and settlement takes.
- A message is stored once per `(stream, provider message id)`. A live message
  reopens its conversation to Needs reply and advances its revision and send
  fence; `onEligibleInbound` runs inside that transaction, so the message and
  anything it wakes commit together.
- An echo settles Nessie's own send: by Meta's message id, or by the send key
  Nessie put in the message's metadata (Facebook). Instagram echoes carry no
  metadata, so an Instagram echo that races Meta's answer is matched to the
  stream's one in-flight or uncertain send when its text is exactly the text
  Nessie sent — an identity check on Nessie's own payload, never a reading of
  anyone's meaning. An echo that matches nothing was sent outside Nessie: it is
  stored as such, advances the fence, and answers no customer message.
- An unsent message loses its text and its reply obligation, and the files it
  held are freed.
- **One profile lookup names the customer and fetches their picture**, outside
  the intake transaction: `GET /{PSID}?fields=name,profile_pic`, or
  `GET /{IGSID}?fields=name,username,profile_pic` (`customerProfile`). It runs
  while the name is missing, and weekly for a live customer's picture
  (`COMMS_CUSTOMER_PICTURE_REFRESH_MS`, seven days), but never within a day of
  the stream's last lookup (`customerProfileCheckedAt`), so a failure is not
  retried on every message. A history import names customers from the
  conversation list, which carries no picture; such a customer gets theirs
  with their first live message.
- **The picture check is claimed under the endpoint's lock.** The delivery
  whose lookup started from the stream's current stamp owns it; one that raced
  another delivery for the same customer finds the stamp moved and leaves it.
  Only after the customer's transaction commits does the worker fetch
  anything, so the message is stored and its agent woken first.
- **The bytes are stored, never the address.** `profile_pic` is a signed CDN
  address that expires. `settleCommsCustomerPicture` fetches it through
  `safeFetch` (`customerPicture`: no token, HTTPS only, up to three
  re-validated redirects, ten seconds, at most 2 MiB, and only JPEG, PNG or
  WebP as the bytes themselves declare) and stores it through the FileService
  — metadata stripped, a thumbnail made, counted against the endpoint's team.
  `CommsStream.customerPictureAttachmentId` points at the file and
  `customerPictureCheckedAt` says when it was stored or found absent. A
  replaced or withdrawn picture is deleted through the FileService; a picture
  that cannot be fetched or stored keeps the last one and is tried again with
  the next lookup, a day later. Neither the address nor a fetch error is
  stored or logged.
- **Who may see it** is `canAccessAttachment`'s Clients picture arm: the
  selected team that owns the stream's endpoint, the boundary of the
  conversation and contact it is drawn beside. The wire carries it as
  `pictureUrl`, the attachment's thumbnail path, on the conversation summary,
  the Dashboard queue row and the contact summary.
- Email and SMS customers have no network picture, and Meta shows none for
  some people; they wear the generated face
  ([dashboard](../plans/2026-09-28-comms/dashboard.md) §6).
- Delivery and read receipts arrive in the same job and are applied after
  its messages (below, "Receipts").
- **History is inert.** Recent conversations imported at connect are older
  than the endpoint, create no obligation, reopen nothing and wake nobody.
  Only messages older than the endpoint are imported, so a live message can
  never be stored as history first and lose its obligation. The cost is that a
  channel that was disconnected does not bring in what arrived meanwhile, and
  the guide says so.

## Sending

- Meta allows a reply for 24 hours after the customer's last message. A person
  may reply for 7 days only where the deployment holds Meta's Human Agent
  feature (`NESSIE_META_HUMAN_AGENT_TAG`); **an agent always has 24 hours**,
  whatever a tag says. The window and the length limit (Facebook 2000
  characters counted as code points, Instagram 1000 UTF-8 bytes) are refused
  before any call.
- The order is fixed: claim (`claimCommsReply`); `authorize()`; open the Page
  token; then, in one transaction under the endpoint and stream locks and the
  conversation row, re-read the endpoint, the connection, the stream claim, the
  fence, the author and the window, and mark the row `dispatching` — **before**
  Meta is called; send; settle.
- An uncertain outcome (a 5xx, a timeout, an unreadable answer) settles
  `delivery_unknown`, keeps the stream claim, and is **never sent again**: the
  echo settles it, or a person does. A definite refusal settles `failed` with
  its code and releases the claim. A repeated send key reports what happened to
  it and never sends.
- Recovery: a reply still `pending` two minutes after its claim never reached
  Meta and fails; one still `dispatching` becomes `delivery_unknown`.
- Error classification is by Meta's numbers, never its message text.
- **Sender actions.** The Graph client's `senderAction` posts `typing_on`,
  `typing_off` or `mark_seen` to the Page's `/messages` with the customer as
  recipient, on Messenger and Instagram alike; it carries no message, so
  there is nothing to claim, fence or reconcile, and nothing is retried.
  **Typing** goes out only through `POST /api/v1/comms/conversations/:id/typing`
  (`{ streamId, typing }`, `services/comms/typing.ts`), a person's route with
  a reply's authority: the conversation's `canReply` (they hold it, with a
  responder or manager grant, on an endpoint that sends and an active Page
  connection), `authorizeReplier` (still an eligible member of the
  endpoint's team), and an open window — the **standard 24 hours only**,
  never the Human Agent days, which Meta grants to messages. No agent tool
  reaches it, so an agent run never shows the bubble. A refused token claims
  the endpoint's health exactly as a refused reply does. There is no
  per-stream server throttle: the composer sends at most one `typing_on` per
  20 seconds while the person keeps typing, and the API's global rate limit
  bounds anything else. Neither action has been exercised against Meta live.

## Receipts

- **A reply's outcome and its receipts are separate facts.** `deliveryState`
  stays the send's own outcome — `sent` is Meta accepting it, and every send,
  echo and recovery path settles on it. What the customer's device reports
  afterwards is two instants beside it, `CommsMessage.deliveredAt` and
  `readAt` (`packages/team-admin/src/comms-delivery-receipts.ts`). Each is set
  once and never cleared, and only on a reply in `sent`: a receipt never moves
  a reply backwards, never settles an uncertain or refused send (the echo
  does that), and two replicas applying the same receipt write nothing twice.
  A read is a delivery too. The instant recorded is the report's, never
  earlier than the reply itself.
- **Meta reports watermarks.** `normalizeMetaReceiptWebhook`
  (`packages/comms-meta/src/webhook-receipts.ts`) reads Messenger's
  `message_deliveries` (`delivery`: a watermark and sometimes `mids`) and
  `message_reads` (`read`: a watermark), and Instagram's seen receipt (`read`
  naming one `mid`). A receipt covers every reply on the customer's stream
  sent at or before the watermark, or at or before the newest reply it names.
  One that names neither, or comes from the account itself, is dropped.
- **Order.** The same verified `comms.meta.webhook` job applies a delivery's
  receipts after its messages (`importCommsMetaReceipts`), so an echo that
  settles a send to `sent` lands before the receipt that covers it. A receipt
  for a customer Nessie has no stream for changes nothing and makes no stream.
  Receipts touch neither the conversation's revision nor its send fence:
  they are not decisions, and a person's pending action must not conflict
  with one.
- **The watermark is compared with Nessie's own send instant.** A reply's
  `occurredAt` is when Nessie claimed it, a moment before Meta accepted it; a
  watermark falling inside that moment marks the reply a second early. Meta
  does not report its own time for a send, so this is accepted.
- **Telling the customer we read them.** When a person who may reply has
  the conversation open, the reader posts the newest customer message it
  shows to `POST /api/v1/comms/conversations/:id/seen`, and Nessie sends the
  `mark_seen` sender action for that customer (`markCommsMetaSeen`, through
  the Graph client's one `senderAction`). The route takes the reply's own
  authority, as typing does: `permissions.canReply` (a handling grant and the
  conversation assigned to the person) and `authorizeReplier` asked again
  with the channel's team before the batch is claimed, so a colleague
  browsing, a manager without the conversation and every agent tell nobody.
  It is sent once per batch of customer messages: a conditional update of
  `CommsStream.seenMarkedThroughAt` claims the batch before Meta is called,
  so two tabs, a poll or a second replica never send it twice, and a failed
  call waits for the customer's next message. Nothing is sent for a message
  that is not the stream's newest, outside the 24-hour window, on a channel
  whose replies are off or whose connection lapsed; a refused token claims
  the channel's reconnect health as a reply would.
- **Other channels.** SMS stamps `deliveredAt` from Twilio's `delivered`
  status and `readAt` from `read` where the channel reports it; a late
  `delivered` never lowers `read`, and a terminal failure stays terminal
  ([SMS contract](../testing/clients-sms-provider-contract.md)). A shared
  mailbox gives no receipt beyond the server accepting the message, so an
  email reply's ceiling is `sent`; the mailbox sync detects no bounces, and a
  bounce arrives as an ordinary inbound message. Nessie cannot tell an SMS or
  email customer their message was seen.

## Files

- **One model for every channel.** A message's attachments are stored in
  order as `comms_messages.attachment_summary` entries
  (`CommsStoredAttachmentSchema`, `packages/schemas/src/comms-attachments.ts`):
  a kind, and once its bytes are kept the `Attachment` linked by
  `Attachment.commsMessageId` — an app-enforced pointer like `emailMessageId`.
  Bytes enter and leave only through the `FileService`, which owns accounting
  and thumbnails ([file-storage.md](file-storage.md)).
- **Receiving.** Intake stores every kind; the kinds that are files (image,
  video, audio, file, sticker) are marked `pending`, at most
  `COMMS_MESSAGE_FILE_LIMIT` per message, and the transaction that stored the
  message queues one `comms.attachments.sync` job
  (`queueCommsAttachmentSync`), so the message never waits for, or fails on,
  a download. The worker job (`worker/src/control/comms-attachments/`) reads
  each pending file from its provider — Meta's CDN by the webhook's payload
  URL, falling back to reading the message again by id
  (`messageAttachments`) because the link expires and a history import has
  none; an MMS's `MediaUrlN` by its media sid, dialled at Twilio's fixed
  origin with the account key while the signed redirect is followed without
  it; an email's MIME parts, inline images included, by the message's UID
  over IMAP in ranges below the connected mailbox's literal cap
  (`readMailboxMessageParts`), as the endpoint's monitor, whose authority the
  intake held. Every download goes through `safeFetch` and is read under
  `MESSAGE_UPLOAD_MAX_BYTES`. A stored file names its entry under the
  message's row lock, so two jobs never both fill one; a transient failure is
  retried by the queue, and a file that is gone, too large or over quota —
  or still unread after the last attempt — is marked `failed`. An outside
  send's echo waits two minutes first, so a racing Nessie send settles (and
  removes its duplicate) before any file is fetched for it.
- **Retry.** `POST /api/v1/comms/messages/:id/attachments/retry` turns `failed`
  entries back to `pending` and queues the job again, for a person who
  manages every channel the conversation is on
  (`permissions.canManage`); anyone who cannot read the conversation gets a
  404.
- **Reading.** `canAccessAttachment`'s Clients arm answers a file by its
  conversation: every channel on the reader's selected team, and the reader a
  live member of it (`isLiveCommsTeamMember`, UOA team roles where bound —
  the same question the Inbox asks). The uploader gets no shortcut once a
  file is sent, a Clients file is never re-linked anywhere
  (`isRelinkableAttachment`), and a run's `attachment_read` refuses it,
  because no basis it stamps describes a customer's file.
- **Sending.** `CommsReplyInputSchema.attachmentIds` names the person's own
  finished uploads (`POST /api/v1/knowledge/uploads`), at most
  `COMMS_REPLY_ATTACHMENT_LIMIT`, together under `MESSAGE_UPLOAD_MAX_BYTES`.
  The send claim links them to the new outbound row inside its transaction
  and refuses the claim (`ATTACHMENTS_UNAVAILABLE`) unless each is still the
  author's upload that nothing holds — or that the author's own failed reply
  in this conversation held, so "Edit and try again" sends the same files.
  A replayed send key must name the same files. Email sends them as MIME
  attachments through the connected mailbox, the files counted in the send
  action's fingerprint. A Facebook Page uploads each file
  (`message_attachments`) before dispatch admission — an upload sends
  nothing, so a refused one fails the reply cleanly — then sends the words
  and each file as its own message, all carrying the send key as metadata so
  every echo matches the one reply. Once any part went out, a later failure
  settles `delivery_unknown` and is never sent again. Instagram, SMS and a
  website chat refuse files (`ATTACHMENTS_UNSUPPORTED`); their composer offers
  no paperclip. Agents send words only.

## Health

- Every writer of one Page connection — a health claim, a disconnect, a
  reconnect — takes the per-connection advisory lock, after the endpoint's.
- `claimCommsEndpointHealth` claims a transition with one conditional update
  that advances `healthRevision`. A transition into
  `provider_needs_reauthorization` marks the connection and moves **both**
  endpoints of that Page (they share one token), and queues one attention alert
  per endpoint, once.
- Reconnecting is the only recovery. Nothing heals itself at sign-in.
- The fixed sentences stored in `lastSyncError` are `COMMS_ENDPOINT_HEALTH_SENTENCES`;
  a provider's own text is never stored.

## Agents

List tools preserve explicit channel, post and state filters and stop after a
list-only request; see [communication list scope](agent-communication-scope.md).

- **Tools.** `clients_list`, `clients_read`, `clients_reply` and
  `clients_handover` (category `clients`, `sharedAgentOnly`). A reply an agent
  drafts outside a customer's own wake waits for a person's approval.
- **Who answers.** A channel's manager adds shared agents on the channel's
  page with a role — Reads only, Helps when asked, Drafts for approval,
  Replies automatically — and at most one agent drafts or replies on a channel. An
  agent that drafts or replies has an **Instructions** box under its role:
  `CommsEndpointAgentAccess.instructions`, at most 4,000 characters, saved by
  the same writer (`setCommsEndpointAgentAccess`) on every kind of channel; a
  save that leaves them out keeps them, a blank removes them, and every save
  advances the conversations' send fence. A customer's wake renders them
  under "Instructions for this channel, written by the team that runs it:" —
  trusted text, apart from the customer's words, which the run reads only
  through `clients_read`. The agent's Access tab lists every Clients channel
  it is on in the selected team (`GET /api/v1/comms/agents/:agentId/clients-channels`),
  each linking to the channel's page; the MCP tools
  `nessie_clients_channel_agents_list`, `nessie_clients_channel_agent_set`,
  `nessie_clients_channel_agent_remove` and `nessie_agent_clients_channels_list`
  call the same service (`createCommsEndpointAgentAccess`). Each
  channel has an activity room (a `client_channel` system channel) where its
  agent's threads live. Activity is reached through the conversation's **Agent
  activity** link, not the ordinary Channels list. Its channel, thread,
  roster and live-event reads inherit the owning endpoint's live membership in
  the selected team; no `ChannelMember` row or Join is needed. Stale channel
  membership cannot preserve access after team revocation. Endpoint responders
  and managers may post there; other team readers may read the activity.
  The shared resolver is `resolveCommsActivityRoomAccess` in `@nessie/runtime`.
  The record this is kept in moves onto the
  `clients.customer_message` internal event
  ([internal-events.md](internal-events.md); the plan is
  [event-triggers.md](../plans/2026-09-28-comms/event-triggers.md) §7).
- **Reading and writing.** An agent's Clients access is its channel rows, and
  the only distinction they draw is read or read and write. `read` ("Reads
  only", the lowest role, migration `20261116200000_clients_agent_read_role`)
  sees the channel and never answers, prepares or proposes; every other role
  reads too and keeps its writes. One predicate decides a run's access,
  `resolveAgentClientsAccess` (`worker/src/run/execute/clients-agent-access.ts`):
  `none` with no row in the run's team or on a customer's wake (a
  `clients.reply` wake, a website chat) or an untrusted event's wake; `read`
  when every row is `read`; `write` otherwise. The reads — `clients_list`,
  `clients_outbox_read`, `clients_outreach_read`, `clients_crm_read` and
  `clients_tasks_read` — are `safe`, need no live person, are held in
  scheduled runs and are withheld only when the access is `none`; each asks
  the same rule again on the call (`clientsReadRefusal`). A `read` access is
  never offered the channel writes. Every write — `clients_reply`,
  `clients_handover`, `clients_text`, `clients_message_prepare`,
  `clients_message_revise`, `clients_batch_propose`,
  `clients_service_request`, `clients_ask`, and the identity, affiliation and
  suggestion decisions — refuses a `read` role in the shared authority
  function: `prepareCommsAgentEndpointAuthority` takes `access`, `write` by
  default, and denies a `read` role for it both before and under the
  channel's locks; the worker's `agentClientChannels` asks for `write` unless
  the tool reads, and the API's agent operations ask per operation. The send
  and first-text gates ask nobody to approve what a `read` role would be
  refused. `clients_list` reads through the Inbox's own query
  (`commsConversationWhere` in `@nessie/team-admin`) with the agent's channels
  as the scope: `endpointId`, `state`, `view` (`all`, `unassigned`,
  `assigned`), `assignee`, `onlyUnreplied`, `search`, `since` and `until` on
  the last message, `cursor` and `limit` (1–100). A customer's wake reads only
  the conversation it serves with `clients_read`.
- **A customer's wake** is queued inside the intake transaction that stored
  the message, acts as the agent with no effective user, drains alone
  (`clients.reply` in `DRAINS_ALONE_PURPOSES`), recalls nothing, and holds only
  the Clients tools and knowledge reads. It is skipped while a person owns the
  conversation, its automation is paused, the channel cannot send, the
  conversation needs routing, or the reply limits are reached. A `read` role
  is never woken.
- **A website visitor's wake** is narrower still: it holds `clients_read`,
  `clients_reply`, `clients_handover` and the three knowledge reads, fenced to
  the folders the website chat lists (`RunContext.websiteChatAnswerSpaceIds`),
  whatever the agent's policy grants; it is also skipped, and the conversation
  paused with one alert per widget and UTC day, while the widget's automatic
  replies are paused or the day's are spent
  ([website chat → The public-run boundary](../plans/2026-10-16-website-chat/api.md#the-public-run-boundary)).
- **Every agent send passes the gate**: the conversation's revision and send
  fence as the agent read them, nobody having taken it over, the role's
  grantor still managing the channel, the reply window, and the limits — 8
  replies an hour and 30 a day per conversation, counted inside
  `claimCommsReply` so two runs cannot both take the last one.
- **Take over** is the claim: it assigns the person and pauses automation, and
  a reply the agent was about to send is refused. **Resume auto replies**
  hands the conversation back and wakes the agent if a customer message is
  still owed. A handover, a limit or lost authority pauses the conversation
  and writes one `clients_attention` alert
  ([capability-health-alerts.md](capability-health-alerts.md)).

## Public comments

- A connected Page's post comments and its Instagram account's media comments
  arrive through the Page `feed` and Instagram `comments` webhook fields, in
  the same verified `comms.meta.webhook` job as messages.
  `normalizeMetaCommentWebhook` yields `add`, `edited`, `remove`, `hide` and
  `unhide` on Facebook and `add` on Instagram, which never reports an edit or
  a removal; anything else, and any id that is not a Graph id, yields nothing.
- Comments live in `comms_meta_comments`, one row per (endpoint, Meta comment
  id), written under the endpoint's advisory lock and then the post's
  (`lockCommsMetaPost`) — the order every writer of a post's comments takes.
- **The loop guard is structural.** A comment whose author is the Page or the
  Instagram account itself is stored `by_page`, marks its parent
  `answered_at` and never wakes an agent, whoever wrote it.
- A new customer comment fires `social.page_comment`
  ([internal-events.md](internal-events.md)) inside the transaction that
  stored it: subject the post, dedupe key the comment id, payload and summary
  ids only. The words are read only through `social_comments_list`, a
  commenter's name as a quoted string and their text between per-call markers.
- **Permissions.** Comments need `pages_read_user_content` and
  `pages_manage_engagement` (Facebook) or `instagram_manage_comments`
  (Instagram) beyond messaging's (`META_COMMENT_SCOPES`). A connection without
  them answers every comment tool, and the trigger's install, with
  `RECONNECT_FOR_COMMENTS`; reconnecting asks for them and subscribes `feed`.
- **The comment agent** is an `event` trigger on `social.page_comment` for one
  endpoint, installed by a person who manages the channel or an organisation
  owner or admin; one per endpoint; one thread per post in the channel's
  activity room; `suggest` by default; 12 wakes an hour and 40 a day per
  post. At every fire and at run start it rechecks that the channel sends and
  allows comments, the installer's standing (else the trigger stops), the
  comment still being there, and the post's reply limits. Its wake holds the
  `social` tools and knowledge reads, never `document_read`.
- **Sending** mirrors messages: claim under a send key (8 replies an hour and
  30 a day per post), the reach asked again, the row `dispatching` under the
  endpoint and post locks before Meta is called, send, settle. An uncertain
  outcome settles `delivery_unknown` and is never sent again; the account's
  echo settles it. There is no delete; hide and unhide ask Meta, then mark the
  row.
- **Approval.** `social_comment_reply` and `social_comment_hide` are
  structurally gated (`buildSocialCommentApprovalHook`): no person is asked
  only when the trigger is `automatic`, its installer still manages the
  channel, the run is that trigger's wake of the very post, it consumed
  nothing beyond the activity room's implied scopes, and the post is under its
  limits. The card lands in the post's thread.

## What a person sees

- **The doorway is Clients › Channels › Add channel**, a dialog offering
  Facebook & Instagram and a shared mailbox. Facebook & Instagram reads its
  state from `GET /api/v1/comms/meta/status`, fetched only while the dialog, a
  Meta channel's page or a Meta conversation's composer is open; with the
  server not configured the row is dimmed and says so.
- **Connecting is a page, `/comms/accounts/connect?session=<id>`**
  (`ConnectMetaPage`, a registered surface), which polls the session every
  three seconds while Facebook is pending and never retries a 404. It lists
  each Page's Facebook and Instagram accounts; an account that cannot be
  connected is shown disabled with its reason (connected to another
  workspace, missing the Messaging task, no linked Instagram). Connect and
  Cancel stay in a fixed bar under the scrolling choices. The completion body
  is exactly the ticked accounts, the team and whether replies are on;
  `ACCOUNT_CONNECTED_ELSEWHERE` unticks the named accounts in place.
- **The Clients menu** lists each account under Inbox › Accounts with its
  network's mark (`CommsProviderMark`, `labelled`). A Page's Facebook and
  Instagram accounts share its name, so the mark is what tells them apart, on
  screen and to a screen reader.
- **The reader** says "via Facebook · <channel>", shows a customer's files
  (below), shows unsent messages, messages sent from Facebook or Instagram, an agent's
  replies with their pill, and a failed reply with its reason. Each reply
  carries ticks (`CommsDeliveryTicks`): a clock while it is sending, one grey
  tick once sent, two grey ticks once delivered, two accent ticks once seen,
  and the words "Delivery unknown" or "Not sent" when a person must act. The
  title and the screen reader's text say "Delivered 12:04" or "Seen 12:10",
  and for email that it gives no delivery receipt; in a forced-colors palette
  the seen ticks take the system highlight. The Inbox row draws the same
  ticks before its preview when the conversation's latest message is a reply
  (`latestDelivery`). A receipt reaches an open conversation without a
  reload: the conversation refetches every ten seconds and the Inbox list
  every fifteen (`facades/comms/hooks.ts`); Clients has no realtime channel. Its agent line
  says whether automatic replies are on, who answers, and offers Take over
  and Resume auto replies.
- **The composer** opens on Reply whenever a reply is possible, until the
  person picks a tab. The line above it names the answering account and when
  the reply window closes (today, tomorrow, a weekday, or a date; the 7-day
  variant where the Human Agent feature is on). The counter counts what the
  server counts — code points for Facebook, UTF-8 bytes for Instagram
  (`commsReplyLength`) — so it never admits a reply the server refuses. Each
  refusal has its own sentence; a refused window, length or unavailable reply
  keeps the draft editable.
- **While the person writes, the customer sees them typing.** The composer's
  first keystroke on a Facebook or Instagram reply inside the standard window
  sends `typing_on`; it is renewed at most every 20 seconds while they keep
  typing (Meta drops the bubble after about that long), and `typing_off` goes
  out when the draft is cleared, sent, moved to another stream or a note, or
  the conversation is left — unless the bubble has already lapsed
  (`customer-typing.ts`, `useCustomerTyping.ts`). A draft restored on opening
  is not typing and sends nothing. A failed signal is never shown or retried:
  nobody can act on it, and Meta drops the bubble by itself.
- **The customer's own activity** is never a presence mark: no Meta API tells
  a business whether a customer is online or typing. The reader's header and
  the customer panel say when they last wrote ("Last active 5 min ago").
- **Files in the timeline** (`CommsMessageAttachments`): pictures as their
  preview — several in a two-column grid inside 320 px — opening the shared
  full-size viewer (`useAttachmentViewer`, keyboard-closable, with Download);
  videos with the browser's player, fetched when the person presses play;
  voice messages and audio with `<audio controls>`; any other file as a card
  with its type, name, size and Download. An entry with no file keeps its
  label; one still being fetched says so, and one given up on offers
  **Try again** to a person who manages the channel. A list row whose latest
  message has no words reads what it carried: the server's
  `latestMessage.preview` is "(Photo)", "(Voice message)", and
  `latestMessage.attachment` carries the kind so a row can say it in the
  reader's language (`latest-preview.ts`).
- **Sending files**: on email and Facebook the composer has a paperclip that
  stages files through the chat composer's upload path, shows them under the
  editor and keeps finished uploads in the reply draft.
- **Browser coverage:** `pnpm --filter @nessie/admin test:e2e:comms-meta`
  walks the dialog, the connect page in every state, a channel page, the
  Inbox, the reader, the agent line and the composer at desktop, phone and
  320 px and in German and Czech, and asserts the posted connect completion
  body and the typing signals (none in the Human Agent days) as well as the
  screen. Its receipts step (`e2e/comms/meta-receipts.mjs`) asserts every
  reply's ticks, titles and spoken words in the reader and the Inbox row, an
  email reply's missing receipt, and that the reader posts `seen` once for the
  person holding the conversation and never for anyone else, and photographs
  the ticks light, dark and in a forced-colors palette.

## WhatsApp Business

Any current member of the selected team connects a WhatsApp Business number
through Meta Embedded Signup, as **Personal** or **Team**, for one-to-one
conversations. The product contract is
[personal and team channels](../plans/2026-11-21-clients-channel-audience.md#whatsapp-business).

- **Outreach keeps its own senders.** Template submission uses only the
  null-audience WhatsApp endpoints that hold AWS End User Messaging Social phone
  ids. `submissionChannel` excludes any endpoint with a `CommsWhatsAppConnection`
  or a personal owner, and the endpoint record's `whatsAppTemplateSender` is
  false for them, so the admin's Submit for approval picker never offers a
  Cloud API number.
- **Setup is bound to the member, team and number.** `start` seals a
  fifteen-minute attempt (`whatsAppSetupProof`) to the initiating member,
  organisation and team; the signup frame on the API origin runs Embedded
  Signup with `NESSIE_WHATSAPP_LOGIN_CONFIG_ID` and posts its result only to
  the allowed admin origin. `preview` exchanges the single-use code and
  `verifyWhatsAppPhone` accepts only a `VERIFIED` number returned by the
  authenticated business account, sealing the token, phone id and address
  into a proof. `complete` checks that proof against the same member, team and
  expiry, rechecks live membership (`canShareMailboxInTeam`) before and after
  each provider call, and serializes on an advisory lock per phone id. An
  agent credential cannot run setup (`USER_REQUIRED`).
- **Signing in from iPhone and iPad.** From the Channels account form, choose
  an audience and tap **Continue with Meta**. The iOS system authentication
  session opens the same API signup page as a top-level document so Meta
  can return the selected business and number to it. The page sends the
  provider code and IDs in a same-origin POST. A short-lived Meta connect
  session stores the encrypted result until the signed-in app redeems it.
  The app callback carries only the state and receipt. Redemption requires
  the signed attempt and the original member and selected team, and clears
  the browser result before exchanging the code. Final confirmation
  requires the audience chosen at the start. The number review and PIN
  entry are in the native Channels form.
- **One binding per number.** `CommsWhatsAppConnection.phoneId` is unique,
  and a live endpoint with that phone id answers `NUMBER_IN_USE` ("This number
  is already connected to Nessie."). A retry may resume only its own unfinished
  binding: same business, member, team and audience.
- **Registration and its PIN.** A Cloud API number that is `CONNECTED`, or a
  Business app coexistence number, skips registration; only a `PENDING`
  number registers. The six-digit PIN travels only in the `complete` body,
  reaches Meta only in the `register` request, is never stored, and is
  redacted from request logs with the proof (`error-reporting.ts`); the form
  clears it after each attempt. Meta's `133005` is `PIN_MISMATCH`, which links
  to WhatsApp Manager; `133016` holds retries for 24 hours (`TRY_LATER`); an
  uncertain Graph answer holds them for two minutes. Other Graph failures
  report `SETUP_PENDING`. A retry verifies the number's status again before
  it registers. The
  endpoint stays `read_only`, so nothing replies and no agent runs, until the
  WABA `subscribed_apps` call succeeds and sets `subscribedAt`.
- **Receiving.** WhatsApp deliveries arrive on the Meta webhook route under
  the same signature check. The worker normalizes `whatsapp_business_account`
  `messages` changes (`normalizeWhatsAppWebhook`) and `importWhatsAppEvent`
  selects the endpoint by phone id and business id, consuming the monitor's
  captured authority inside the transaction under the endpoint lock. Messages
  are stored with `skipDuplicates` on the provider message id, so a redelivered
  webhook stores and wakes nothing twice. A Team endpoint queues the Clients
  reply run; a Personal endpoint assigns its conversations to the owner,
  creates no contact identity and wakes no agent. Denied authority on a
  Personal endpoint disconnects it; an unavailable directory fails the job,
  which retries, so access is suspended rather than granted.
- **Sending.** Text only, at most 4,096 characters (`commsReplyLimit`;
  `sendWhatsAppText` refuses more), within 24 hours of the customer's last
  verified inbound message. The Human Agent tag never extends WhatsApp. The
  reply reuses the Meta order above: claim, authorize, then `admitDispatch`
  rechecks the endpoint, its subscription, the audience (an agent never sends
  on a Personal number) and the monitor's authority before `dispatching`. The
  composer keeps an expired WhatsApp draft on its own stream with Send
  disabled instead of switching to another stream.
- **Uncertain sends and receipts.** Each send carries its idempotency key as
  `biz_opaque_callback_data`. An answer without a message id is
  `DELIVERY_UNKNOWN`: the reply settles `delivery_unknown`, keeps its claim and
  is never resent. A status webhook finds its attempt by that key or the
  provider message id and settles it, so a late receipt still settles the
  original attempt; `failed` is a confirmed failure, and `delivered` and
  `read` stamp the receipt times.
- **Files.** An inbound image, audio, video, document or sticker stores a
  pending attachment and its `whatsAppMediaId`; the attachment job fetches the
  bytes. It rechecks the endpoint's audience and the monitor's authority, asks
  Graph for a fresh URL bound to the phone id, accepts only WhatsApp attachment
  URLs on `lookaside.fbsbx.com`, and downloads through `safeFetch`. Replies
  carry no files.
- **Sharing a Personal number.** `shareWhatsAppNumber` requires the owner's
  live membership, locks the endpoint and refuses `SEND_IN_PROGRESS` while a
  reply is `dispatching` or `delivery_unknown`. It advances the old endpoint's
  fences, archives it, moves the binding to a new active Team endpoint, and
  copies only provider history into new conversations: inbound and sent
  messages, with the attachment bytes linked to them; unfinished media fetches
  are requeued. Notes, drafts and approval cards stay on the personal
  conversations (`promotedToEndpointId`), which only the owner can read.
- **Disconnect, reconnect and lost access.** The ordinary channel disconnect
  (`channel-disconnect.ts`) stops a WhatsApp number's delivery, clears its
  token, subscription and setup lease, removes its agents and advances its
  send fences; history stays. Reconnecting the same verified number reuses the
  endpoint, its audience and history; any other conflict is `NUMBER_IN_USE`.
  When Meta refuses the token on a send or media fetch, the channel moves to
  needs reconnecting once and alerts its managers once
  ([capability health](capability-health-alerts.md)); replies and media stop,
  incoming messages are still stored and wake no agent. The channel page offers
  **Finish setup** or **Reconnect**, which reopen the same setup form.
- **Outreach.** An endpoint with a `CommsWhatsAppConnection` is never an
  Outreach template submitter or batch sender, at creation and at send time;
  AWS End User Messaging Social senders are unchanged.

## MCP

A paired agent can start a connection or reconnect and give the consent
address to the person. The person signs in and approves access on Meta's own
page. Nessie accepts the provider callback once. The agent can then read the
discovered accounts and apply the person's selection in the selected team.
A Page already connected to another team must be managed from that team.

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_write` | `nessie_clients_meta_connect_start` | Returns the Meta consent address and the session ID. |
| `clients_read` | `nessie_clients_meta_connect_get` | Reads your session status and the Pages and Instagram accounts found after consent. |
| `clients_write` | `nessie_clients_meta_connect_complete` | Connects or reconnects the selected accounts in this team and applies the replies setting. |
| `clients_write` | `nessie_clients_channel_replies_set` | Enables or disables replies on a Meta channel you manage. |
| `clients_write` | `nessie_clients_channel_disconnect` | Disconnects a Clients-only email, shared Gmail, WhatsApp, Facebook or Instagram channel you manage after confirmation. |
| `clients_read` | `nessie_clients_channel_agents_list` | Reads assigned agents and their modes, instructions and question channels. |
| `clients_read` | `nessie_clients_channel_agent_candidates_list` | Lists the team agents eligible for a role on the channel. |
| `clients_write` | `nessie_clients_channel_agent_set` | Sets the agent's role, instructions or question channel. Pass `questionChannelId: null` to clear the channel. |
| `clients_write` | `nessie_clients_channel_agent_remove` | Removes an agent from the channel. |
| `clients_read` | `nessie_agent_clients_channels_list` | Lists the selected team's channels that a visible agent works on. |
| `clients_read` | `nessie_clients_channel_activity_list` | Lists agent activity threads on a channel you can see. |
| `clients_read` | `nessie_clients_channel_activity_get` | Reads the activity room and exact thread selected from the list. |

The agent and activity tools also cover other Clients channel types where
their services support them. See [channel detail and sync](clients-mailbox-enrollment.md#mcp).

## Configuration

The Meta app's webhook subscriptions are set by the operator in the app's
Webhooks settings ([the guide](../clients-facebook-instagram.md) §2): the
**Page** object needs `messages`, `message_echoes`, `message_deliveries`,
`message_reads` and `feed`; the **Instagram** object needs `messages`,
`messaging_seen` and `comments`. Each connected Page is subscribed to the
Page fields on connect (`META_PAGE_SUBSCRIBED_FIELDS`), and the verify job
subscribes a Page again when its subscription lacks one (every fifteen
minutes), so a Page connected before receipts existed gains them without
reconnecting.

`NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET` and
`NESSIE_META_WEBHOOK_VERIFY_TOKEN` together turn the feature on; with only
some of them the API and the worker log the missing names once and behave as
not configured. The API reads them once, in `resolveCommsMetaRuntime`, and
passes the result to the Meta-aware routes; the worker reads them once where
its Clients subscriptions are registered. Details:
[configuration](../deployment/configuration.md).

WhatsApp additionally needs `NESSIE_WHATSAPP_LOGIN_CONFIG_ID`, the app's
Embedded Signup configuration, and the app's **WhatsApp Business Account**
webhook object subscribed to `messages`. Without the configuration id,
`/api/v1/comms/whatsapp/status` reports `configured: false` and Add channel shows
WhatsApp as not available yet.
