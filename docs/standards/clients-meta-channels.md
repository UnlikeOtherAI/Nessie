# Facebook and Instagram channels in Clients

Authoritative standard. [`AGENTS.md`](../../AGENTS.md) carries the one-line
invariant and points here; **this file is the rule**. The design and its
reasons are in [the plan](../plans/2026-09-28-comms/meta-channels.md) and
[its agent chapter](../plans/2026-09-28-comms/meta-channel-agents.md); the
operator's guide is [Facebook and Instagram in Clients](../clients-facebook-instagram.md).
Where the plan and the code differ, the code and this file win.

A Facebook Page's Messenger inbox and the Instagram professional account
linked to it are Clients channels (`CommsEndpoint.provider` `facebook` and
`instagram`), beside shared mailboxes. People answer them from the Inbox; an
agent a manager added answers them too.

## What is built, and what is not

- **Official Meta APIs only.** Nessie never automates a personal Facebook or
  Instagram account through a browser. A channel is a Page, or the Instagram
  professional account reached through the Page it is linked to.
- **Private messages, and public comments answered by an agent** (below).
  Publishing, insights, lead forms and ads are not channels and are not built.
- **One sign-in**, Facebook Login for Business, covers both products. Instagram
  Login — an Instagram account with no Page — is not built.
- **Attachments are labels**, never bytes: "Photo", "Voice message". Nessie
  sends text only.
- **No contact identity yet.** Meta intake does not create a
  `CommsContactIdentity`, so a Meta stream's `identityId` is null and its
  conversation has no contact. The Inbox names the customer by
  `CommsStream.customerDisplayName`, never the Page-scoped id; the identity
  key shapes are reserved in
  [the contact identity model](../plans/2026-09-28-comms/contact-identities/identity-model.md) §1.
  Contact records already type their provider with the one Clients vocabulary
  (`CommsEndpointProviderSchema`, `packages/schemas/src/comms-provider.ts`), so
  a Facebook identity needs no schema change when intake starts creating one.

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
- An unsent message loses its text and its reply obligation.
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

- **Tools.** `clients_list`, `clients_read`, `clients_reply` and
  `clients_handover` (category `clients`, `sharedAgentOnly`). A reply an agent
  drafts outside a customer's own wake waits for a person's approval.
- **The responding agent is an `event` trigger** on `clients.customer_message`
  ([internal-events.md](internal-events.md); the design is
  [event-triggers.md](../plans/2026-09-28-comms/event-triggers.md) §7): one
  endpoint, a mode — `suggest` (a person approves each reply) or `automatic` —
  and optional standing instructions. At most one live trigger answers a
  channel: the install checks under lock, and the partial unique index
  `agent_triggers_internal_event_one_live` backs it. Choosing another agent on
  the channel's page pauses the old one's trigger in the same write.
- **Who may put it there.** The install hook needs a person who is an active
  member holding the endpoint's `manager` grant or an organisation owner or
  admin, on a Facebook or Instagram endpoint that is not disconnected, and a
  team agent that is not system-managed, archived or external. Two doorways
  call it: the channel page's Agents section (`GET/PUT/DELETE
  /api/comms/endpoints/:id/agent`, an organisation admin with the channel's
  manager grant, as every Clients channel route) and the Triggers editor
  (owners). The channel page's set and stop write `agent_access_changed`
  activity and advance the conversations' send fences.
- **The activity room** is the endpoint's `client_channel` system channel,
  created on the first install; the agent is bound to it on install and on
  every fire, and unbound only when the channel is disconnected, which also
  pauses its triggers. Its readers are whoever holds a grant on the endpoint,
  its monitor, and organisation owners and admins
  (`clientChannelRoomReaderWhere`, one arm of the accessible-channel read);
  there are no membership rows, and a reader who is not a member cannot post.
- **A customer's message fires the event** inside the intake transaction that
  stored it (live messages only; one fire per stored batch per stream, with the
  latest inbound message as the dedupe key). Resume auto replies fires it again
  under intake's locks with the conversation's revision in the key. The
  subject is the conversation and the wake's thread is its `agentThreadId` in
  the activity room; 12 wakes an hour and 40 a day per conversation.
- **At fire and at run start** the entry rechecks, in order: a person owns the
  conversation (`person_owns`), its automation is paused (`paused`), the
  channel cannot send (`channel_not_sending`), it needs routing
  (`needs_routing`), the installer's standing (lost, the trigger stops with a
  `trigger_health` alert to the channel's managers, else the organisation's
  owners and admins, and the conversation is left alone), and the reply limits
  (reached, the conversation pauses for `limit` and `limit_reached` is
  recorded). Run start writes nothing and adds `no_longer_owed` when every
  message was answered first.
- **A customer's wake** acts as the agent with no effective user, drains alone
  (`clients.reply` in `DRAINS_ALONE_PURPOSES`), recalls nothing, and holds only
  what the untrusted entry names — the `clients` tools and safe knowledge
  reads, never `document_read`. Everything else is refused with
  `internal_event_confined`; there is no second, Clients-only confinement.
- **An agent a person asks anywhere** (no mode of its own) reaches the channels
  that person holds a responder or manager grant on (`hasClientsReach`); its
  `clients_reply` always waits for approval, and the approver must still hold
  a grant when it sends.
- **Every agent send passes the gate**: the conversation's revision and send
  fence as the agent read them, nobody having taken it over, the installer
  still managing the channel, the reply window, and the limits — 8 replies an
  hour and 30 a day per conversation, counted inside `claimCommsReply` so two
  runs cannot both take the last one.
- **The approval card** of a `clients_reply` in the activity room carries the
  customer and the draft: "Reply to “<customer>” on <channel> on <network>",
  the draft quoted as the reply, and who receives it. It goes to the
  conversation's assignee, else the requester if they hold a grant, else the
  monitor, else the first live manager.
- **Take over** is the claim: it assigns the person and pauses automation, and
  a reply the agent was about to send is refused. **Resume auto replies**
  hands the conversation back and fires the event if a customer message is
  still owed. A handover writes an `agent_needs_help` `clients_attention`
  alert and a reply-limit pause an `auto_replies_paused` one
  ([capability-health-alerts.md](capability-health-alerts.md)); a person's own
  pause alerts nobody.
- **The channel page's Agents section** shows the one responding agent, its
  mode and instructions, and whether it is answering, stopped by a person or
  stopped by its health, with Turn back on (which saves the same settings and
  re-stamps the installer), Open trigger for a reader the trigger admits, and
  Stop. The reader's agent line reads `trigger_paused` — "Auto replies
  stopped: <reason>" with Open channel — when no agent is live because the
  trigger's health stopped it.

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
  owner or admin, through either of two doorways: the channel page's Public
  comments section (`GET/PUT/DELETE /api/comms/endpoints/:id/comment-agent`,
  `GET …/comment-agent-candidates`, an organisation admin with the channel's
  manager grant, as every Clients channel route; anyone else is told the
  channel does not exist) and the Triggers editor (owners). One per endpoint;
  one thread per post in the channel's activity room; `suggest` by default;
  12 wakes an hour and 40 a day per post. At every fire and at run start it
  rechecks that the channel sends and allows comments, the installer's
  standing (else the trigger stops), the comment still being there, and the
  post's reply limits. Its wake holds the `social` tools and knowledge reads,
  never `document_read`.
- **The channel page's doorway** (`setClientsCommentAgent`,
  `packages/team-admin/src/comms-comment-agent.ts`) is the responding agent's
  writer (`setChannelAgent`, `comms-channel-agent.ts`) with its own
  `ChannelAgentDoorway`: the Triggers page's create and update under the
  endpoint's advisory lock, so the event's install hooks and the one-live
  index apply, and every change writes one `agent_access_changed` row with
  `detail.event` `social.page_comment`. Unlike the responding agent, another
  agent is never chosen over one that answers: that is `RESPONDER_EXISTS`
  (409, naming it), and the person stops the one answering first. Before
  anything is written it refuses a connection without the comment
  permissions (`RECONNECT_FOR_COMMENTS`, 409, with no candidates offered), an
  email or disconnected channel (`AGENT_ACCESS_UNAVAILABLE`) and an agent that
  cannot answer (`AGENT_NOT_ELIGIBLE`); any other field the install refuses is
  relayed as `TRIGGER_CONFIG_REFUSED` with its refusals. Stopping pauses the
  live trigger and is idempotent; choosing the same agent again turns it back
  on and re-stamps the installer. Neither channel-page doorway writes the
  Triggers routes' audit events; the channel's activity row is the record.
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
  state from `GET /api/comms/meta/status`, fetched only while the dialog, a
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
- **Public comments** sits after Responding agent on a Facebook or Instagram
  channel's page (`ChannelCommentAgentSection`, drawn with the responding
  agent's own `ChannelAgentParts`): who answers the channel's public comments,
  their mode in words — "Suggests public replies for approval" (a person
  approves every public reply and hide on its card in the post's thread) or
  "Replies publicly on its own" — the trigger's state with Turn back on, Open
  trigger and Stop, and the chooser that adds one, which keeps an answering
  agent and says to stop it first. On a connection without the comment
  permissions it offers "Reconnect to allow comments" instead of the chooser,
  unless the page's own notice already offers reconnecting. Like Responding
  agent, it shows only to a viewer who manages the channel.
- **The reader** says "via Facebook · <channel>", labels attachments by kind,
  shows unsent messages, messages sent from Facebook or Instagram, an agent's
  replies with their pill, and a failed reply with its reason. Its agent line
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
- **Browser coverage:** `pnpm --filter @nessie/admin test:e2e:comms-meta`
  walks the dialog, the connect page in every state, a channel page with its
  responding agent and its comment agent in every state (nobody, adding one,
  suggest, automatic, stopped by a person or by its health, a second agent
  refused, connected without the comment permissions), the Inbox, the reader,
  the agent line and the composer at desktop, phone and 320 px and in German
  and Czech, and asserts the posted connect completion body and every agent
  PUT and DELETE body as well as the screen.

## Configuration

`NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET` and
`NESSIE_META_WEBHOOK_VERIFY_TOKEN` together turn the feature on; with only
some of them the API and the worker log the missing names once and behave as
not configured. The API reads them once, in `resolveCommsMetaRuntime`, and
passes the result to the Meta-aware routes; the worker reads them once where
its Clients subscriptions are registered. Details:
[configuration](../deployment/configuration.md).
