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
- **Private messages only.** Public comments, publishing, insights, lead forms
  and ads are not channels and are not built.
- **One sign-in**, Facebook Login for Business, covers both products. Instagram
  Login — an Instagram account with no Page — is not built.
- **Attachments are labels**, never bytes: "Photo", "Voice message". Nessie
  sends text only.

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
  walks the dialog, the connect page in every state, a channel page, the
  Inbox, the reader, the agent line and the composer at desktop, phone and
  320 px and in German and Czech, and asserts the posted connect completion
  body as well as the screen.

## Configuration

`NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET` and
`NESSIE_META_WEBHOOK_VERIFY_TOKEN` together turn the feature on; with only
some of them the API and the worker log the missing names once and behave as
not configured. The API reads them once, in `resolveCommsMetaRuntime`, and
passes the result to the Meta-aware routes; the worker reads them once where
its Clients subscriptions are registered. Details:
[configuration](../deployment/configuration.md).
