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
- An unsent message loses its text and its reply obligation.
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
  **Typing** goes out only through `POST /api/comms/conversations/:id/typing`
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
- **Who answers.** A channel's manager adds shared agents on the channel's
  page with a role — Helps when asked, Drafts for approval, Replies
  automatically — and at most one agent drafts or replies on a channel. Each
  channel has an activity room (a `client_channel` system channel) where its
  agent's threads live. The record this is kept in moves onto the
  `clients.customer_message` internal event
  ([internal-events.md](internal-events.md); the plan is
  [event-triggers.md](../plans/2026-09-28-comms/event-triggers.md) §7).
- **A customer's wake** is queued inside the intake transaction that stored
  the message, acts as the agent with no effective user, drains alone
  (`clients.reply` in `DRAINS_ALONE_PURPOSES`), recalls nothing, and holds only
  the Clients tools and knowledge reads. It is skipped while a person owns the
  conversation, its automation is paused, the channel cannot send, the
  conversation needs routing, or the reply limits are reached.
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
- **Browser coverage:** `pnpm --filter @nessie/admin test:e2e:comms-meta`
  walks the dialog, the connect page in every state, a channel page, the
  Inbox, the reader, the agent line and the composer at desktop, phone and
  320 px and in German and Czech, and asserts the posted connect completion
  body and the typing signals (none in the Human Agent days) as well as the
  screen.

## Configuration

`NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET` and
`NESSIE_META_WEBHOOK_VERIFY_TOKEN` together turn the feature on; with only
some of them the API and the worker log the missing names once and behave as
not configured. The API reads them once, in `resolveCommsMetaRuntime`, and
passes the result to the Meta-aware routes; the worker reads them once where
its Clients subscriptions are registered. Details:
[configuration](../deployment/configuration.md).
