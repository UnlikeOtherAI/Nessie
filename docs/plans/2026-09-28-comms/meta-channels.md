# Facebook and Instagram in Clients

Status: build contract, 28 September 2026. This chapter is what the
implementation is written against; [the agent chapter](meta-channel-agents.md)
is its second half. Where this chapter and the code differ after the change
lands, the code and the standard it ships
(`docs/standards/clients-meta-channels.md`) win, and this file is corrected in
the same turn.

Ondrej asked for Facebook and Instagram as ordinary Clients channels that
agents can read and answer, beside email. He supplied a general research report
as inspiration and left the decisions to this plan.

## 1. What a person gets

1. **Clients › Channels › Add channel › Facebook & Instagram.** One sign-in
   with Facebook, one screen to tick the Pages and Instagram accounts, and the
   channels exist. No developer console, no token pasted anywhere.
2. **Messages in the Inbox.** A message sent to the Facebook Page or the
   Instagram account appears as a conversation, with the customer's name and
   the channel it came through. The most recent conversations are imported
   when the channel is connected, so the Inbox is not empty on day one.
3. **Replies from the Inbox.** The composer says which account answers, how
   long Meta still allows a reply, and why a reply is not possible when it is
   not.
4. **Agents on a channel.** A manager adds an agent to a channel and chooses
   whether it helps when asked, drafts for approval, or replies on its own.
   A person can take a conversation over at any moment and hand it back.
5. **A channel that stops working says so**, to the people who can repair it,
   once.

## 2. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | Official Meta APIs only. No browser automation of personal Facebook or Instagram accounts, now or later in this plan. | Automating a personal account breaks Meta's terms and puts the person's own account at risk; a business channel is a Page or a professional account. |
| D2 | This change is **private messaging**: Messenger for a Facebook Page, direct messages for an Instagram professional account. Public comments, publishing, insights, lead forms and ads are separate later slices. | A channel in Clients is a conversation with one customer. A public comment has a different audience and different rules, and deserves its own design rather than a mode on this one. |
| D3 | One connect path: **Facebook Login for Business**. An Instagram account is reached through the Facebook Page it is linked to. Instagram Login (an account with no Page) is not built. | One sign-in covers both products for a business that has both, which is the case asked for. Two login families would double the credential model for no present user. |
| D4 | The new provider value is `facebook`. `instagram` already exists. | The account is a Facebook Page; "Messenger" names one product on it. |
| D5 | A Page's access token is stored once, in `CommsMetaPageConnection`, and both of that Page's endpoints reference it. | Mirrors `mailboxConnectionId`: an endpoint points at the store that holds its credential. One token, never two copies. |
| D6 | A Page or Instagram account belongs to one organisation and one endpoint per deployment while connected. A second connect is refused. | Two tenants answering one Page sends customers two replies. The refusal is structural (a partial unique index), not a check a caller can forget. |
| D7 | The webhook signature is verified in the API route, before anything is queued. | It needs only the app secret, which the API holds. Unauthenticated bodies never enter the queue. |
| D8 | Attachments arrive as **what they are, not their bytes**: "Photo", "Voice message". Media import through `FileService` is a later slice. | Meta's media URLs expire and are not ours to hot-link; storing bytes brings the file-storage standard with it. The label is honest and tells staff to open Messenger or Instagram. |
| D9 | Replying is on from the moment a channel is connected unless the person turns it off on the connect screen. There is no handover form. | The handover form exists for a mailbox moving off another sender. A Page being connected for the first time has nothing to hand over, and the connect screen says what to switch off elsewhere. |
| D10 | The reply window is stored as facts and enforced at dispatch: 24 hours after the customer's last message, 7 days for a person when the deployment holds Meta's Human Agent feature. Agents always get 24 hours. | Meta's rule. An agent is not a human agent, whatever a tag says. |
| D11 | Clients keeps polling. No realtime event is added. | The Inbox already refreshes every 10–15 seconds, and a new realtime kind is a blue-green hazard with no gain here. |
| D12 | Clients channel accounts are managed in Clients › Channels and are not projected into Connected accounts in this change. | The accounts read model, its status mapper and Check access are a subsystem of their own; the projection is a follow-up, stated in §12. |

## 3. Meta's contract, as verified

Verified against Meta's documentation on 28 September 2026. Nothing below was
exercised against a live Meta app; §11 keeps that distinction.

| Fact | Value |
| --- | --- |
| Graph API version | `v26.0` (released 29 July 2026), configurable |
| Sign-in dialog | `https://www.facebook.com/{version}/dialog/oauth` with `client_id`, `redirect_uri`, `state`, `response_type=code`, and `config_id` or `scope` |
| Code exchange | `https://graph.facebook.com/{version}/oauth/access_token` with `client_id`, `client_secret`, `redirect_uri`, `code`, sent as a `POST` form body |
| Long-lived user token | same endpoint and method, `grant_type=fb_exchange_token`, `fb_exchange_token`; lasts about 60 days |
| Pages | `GET /me/accounts?fields=id,name,username,access_token,tasks,instagram_business_account{id,username,name}`; a Page token read with a long-lived user token does not expire |
| Permissions | `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_manage_messages` |
| Subscribe a Page | `POST /{page-id}/subscribed_apps?subscribed_fields=messages,message_echoes` with the Page token |
| Send | `POST /{page-id}/messages` with `recipient.id`, `messaging_type`, `message.text`; answers `recipient_id`, `message_id` |
| Instagram send | the same request with the customer's Instagram-scoped id and the linked Page's token |
| Reply window | 24 hours after the customer's last message; `messaging_type=MESSAGE_TAG`, `tag=HUMAN_AGENT` extends a person's reply to 7 days |
| Text limit | Messenger 2000 characters; Instagram 1000 bytes of UTF-8 |
| Webhook handshake | `GET` with `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`; answer the challenge as plain text |
| Webhook signature | `X-Hub-Signature-256: sha256=<hex>`, HMAC-SHA256 of the raw body with the app secret |
| Webhook deadline | answer `200` within 5 seconds; an hour of failures unsubscribes the app |
| Access level | Standard access reaches Pages managed by people with a role on the Meta app, with no App Review. Serving other businesses needs Advanced access, App Review and Business Verification. |

The user token is used once, to read the Pages, and is never stored. Tokens
travel in the `Authorization: Bearer` header, never in a URL. Meta documents
the two exchanges as `GET` with query parameters; Nessie sends them as a form
body instead, because the second one carries the short-lived user token and a
token never goes in a URL. The live pilot (§11) confirms Meta accepts it.

Every call goes through `@nessie/runtime` `safeFetch` with
`{ credentialsPresent: true, maxRedirects: 0 }`, a 10 second timeout and a
1 MiB response cap, as `api/src/services/comms/hubspot-customer.ts` does. The
hosts are the two constants above; they are not configurable.

### Webhook payload

```json
{ "object": "page",
  "entry": [{ "id": "<PAGE_ID>", "time": 1458692752478,
    "messaging": [{
      "sender": { "id": "<PSID>" }, "recipient": { "id": "<PAGE_ID>" },
      "timestamp": 1458692752478,
      "message": { "mid": "m_…", "text": "hello", "is_echo": false,
        "attachments": [{ "type": "image" }], "reply_to": { "mid": "m_…" } } }] }] }
```

`object` is `instagram` for an Instagram account, with `entry[].id` the
Instagram account id and the same `messaging` array. An echo
(`message.is_echo: true`) is a message the Page sent, from Nessie or from
anywhere else; its `sender.id` is the account and its `recipient.id` the
customer. An unsent Instagram message arrives as `message.is_deleted: true`
with its `mid`.

### Provider errors

A Graph error body is `{ "error": { "code", "error_subcode", "type" } }`. The
classification is by number, never by message text:

| `MetaErrorCode` | Graph facts | Sent? |
| --- | --- | --- |
| `NEEDS_REAUTHORIZATION` | HTTP 401, code 190, or a permission code 10 / 200–299 without the window subcode | No |
| `WINDOW_CLOSED` | code 10 with subcode 2018278 | No |
| `RECIPIENT_UNAVAILABLE` | code 551, or subcode 1545041 | No |
| `RATE_LIMITED` | codes 4, 17, 32, 613, 80006 | No |
| `PROVIDER_REJECTED` | any other well-formed error with HTTP 4xx | No |
| `DELIVERY_UNKNOWN` | HTTP 5xx, codes 1 and 2, a timeout, a network failure, a body that is not JSON | Unknown |

These numbers come from Meta's reference and are re-checked in the live
pilot (§11). An uncertain outcome is never retried.

## 4. Data model

Two migrations, because PostgreSQL forbids using a new enum value in the
transaction that adds it (`20260902190000_global_agent_channel_type` is the
precedent).

### `20260929130000_comms_meta_enum_values`

```sql
ALTER TYPE "CommsEndpointProvider" ADD VALUE IF NOT EXISTS 'facebook';
ALTER TYPE "ChannelSystemType" ADD VALUE IF NOT EXISTS 'client_channel';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'sender_paused';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'endpoint_disconnected';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'agent_access_changed';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'automation_paused';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'automation_resumed';
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'clients_attention';
```

### `20260929130100_comms_meta_channels`

New enums:

```prisma
enum CommsMetaConnectionStatus { active needs_reauthorization disconnected }
enum CommsMetaConnectStatus    { pending authorized completed failed }
enum CommsAgentMode            { on_request draft auto }
```

New models:

```prisma
/// One Facebook Page a team connected, and the Instagram professional account
/// linked to it. Holds no token: the credential is its own table.
model CommsMetaPageConnection {
  id                 String   @id @default(uuid()) @db.Uuid
  organizationId     String   @map("organization_id") @db.Uuid
  teamId             String   @map("team_id") @db.Uuid
  pageId             String   @map("page_id")
  pageName           String   @map("page_name")
  pageUsername       String?  @map("page_username")
  instagramAccountId String?  @map("instagram_account_id")
  instagramUsername  String?  @map("instagram_username")
  status             CommsMetaConnectionStatus @default(active)
  statusReason       String?  @map("status_reason")
  grantedScopes      String[] @map("granted_scopes")
  pageTasks          String[] @map("page_tasks")
  connectedByUserId  String   @map("connected_by_user_id") @db.Uuid
  subscribedAt       DateTime? @map("subscribed_at")
  lastVerifiedAt     DateTime? @map("last_verified_at")
  createdAt          DateTime @default(now()) @map("created_at")
  updatedAt          DateTime @updatedAt @map("updated_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  team         Team         @relation(fields: [teamId], references: [id], onDelete: Cascade)
  credential   CommsMetaPageCredential?
  endpoints    CommsEndpoint[]

  @@unique([organizationId, pageId])
  @@map("comms_meta_page_connections")
}

model CommsMetaPageCredential {
  id                   String   @id @default(uuid()) @db.Uuid
  connectionId         String   @unique @map("connection_id") @db.Uuid
  /// `sealSecret` with purpose `comms.meta.credential`.
  pageTokenCiphertext  String   @map("page_token_ciphertext")
  keyVersion           String   @default("legacy") @map("key_version")
  createdAt            DateTime @default(now()) @map("created_at")
  updatedAt            DateTime @updatedAt @map("updated_at")

  connection CommsMetaPageConnection @relation(fields: [connectionId], references: [id], onDelete: Cascade)

  @@map("comms_meta_page_credentials")
}

/// One attempt to connect: the OAuth state, then what Facebook returned, until
/// the person confirms. Single use, 15 minutes.
model CommsMetaConnectSession {
  id                  String   @id @default(uuid()) @db.Uuid
  organizationId      String   @map("organization_id") @db.Uuid
  userId              String   @map("user_id") @db.Uuid
  stateToken          String   @unique @map("state_token")
  redirectUri         String   @map("redirect_uri")
  status              CommsMetaConnectStatus @default(pending)
  failureCode         String?  @map("failure_code")
  /// `sealSecret` of the discovered Pages and their tokens. Cleared on
  /// completion and on expiry.
  discoveryCiphertext String?  @map("discovery_ciphertext")
  keyVersion          String   @default("legacy") @map("key_version")
  expiresAt           DateTime @map("expires_at")
  createdAt           DateTime @default(now()) @map("created_at")
  updatedAt           DateTime @updatedAt @map("updated_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, userId])
  @@index([expiresAt])
  @@map("comms_meta_connect_sessions")
}

/// Which agent may work on which channel, and how far it may go alone.
model CommsEndpointAgentAccess {
  id              String   @id @default(uuid()) @db.Uuid
  organizationId  String   @map("organization_id") @db.Uuid
  endpointId      String   @map("endpoint_id") @db.Uuid
  agentId         String   @map("agent_id") @db.Uuid
  mode            CommsAgentMode @default(on_request)
  grantedByUserId String   @map("granted_by_user_id") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  organization Organization  @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  endpoint     CommsEndpoint @relation(fields: [endpointId], references: [id], onDelete: Cascade)
  /// Composite so a row cannot name an agent from another tenant.
  agent        Agent         @relation(fields: [organizationId, agentId], references: [organizationId, id], onDelete: Cascade)

  @@unique([endpointId, agentId])
  @@index([organizationId, agentId])
  @@map("comms_endpoint_agent_access")
}
```

New columns, all nullable or defaulted:

| Table | Column | Meaning |
| --- | --- | --- |
| `comms_endpoints` | `meta_page_connection_id uuid` → `comms_meta_page_connections`, `ON DELETE RESTRICT` | the credential store of a `facebook` or `instagram` endpoint |
| `comms_endpoints` | `room_channel_id uuid` unique → `channels`, `ON DELETE SET NULL` | the channel's activity room ([agents](meta-channel-agents.md) §3) |
| `comms_endpoints` | `health_revision int NOT NULL DEFAULT 0` | the once-per-transition alert claim |
| `comms_streams` | `customer_display_name text` | the customer's name at the provider |
| `comms_streams` | `customer_profile_checked_at timestamp(3)` | when the name was last looked up |
| `comms_conversations` | `agent_thread_id uuid` unique → `threads`, `ON DELETE SET NULL` | the conversation's thread in the activity room |
| `comms_conversations` | `automation_paused_reason text` | `person`, `agent`, `limit` or `authority` |
| `comms_conversations` | `automation_paused_detail text` | the agent's own words, at most 500 characters |
| `comms_messages` | `author_agent_id uuid` | the agent that wrote an outbound message or a note |
| `comms_messages` | `attachment_summary jsonb` | `[{ "kind": "image" }]`, kinds in §5 |
| `comms_messages` | `provider_deleted_at timestamp(3)` | the customer unsent it |
| `comms_messages` | `delivery_error_code text` | a `MetaErrorCode`, for a failed send |
| `comms_messages` | `dispatched_at timestamp(3)` | set in the transaction that admits the provider call |
| `comms_activities` | `actor_agent_id uuid`; `actor_user_id` becomes nullable | an agent's decision has no user actor |
| `user_alerts` | `comms_endpoint_id uuid`, `comms_conversation_id uuid`, both `ON DELETE CASCADE` | what a `clients_attention` alert is about |

Two partial unique indexes, written in SQL because Prisma cannot express them:

```sql
CREATE UNIQUE INDEX "comms_endpoints_meta_single_owner"
  ON "comms_endpoints" ("provider", "external_account_id")
  WHERE "provider" IN ('facebook', 'instagram') AND "status" <> 'disconnected';

CREATE UNIQUE INDEX "comms_endpoint_agent_access_one_responder"
  ON "comms_endpoint_agent_access" ("endpoint_id")
  WHERE "mode" IN ('draft', 'auto');
```

A database CHECK keeps the two credential links apart:
`comms_endpoints` may have `mailbox_connection_id` or
`meta_page_connection_id`, never both.

`api/src/services/at-rest-secret-rotation.ts` gains the two new ciphertext
columns, and `AT_REST_SECRET_PURPOSE` gains `commsMetaCredential:
'comms.meta.credential'` and `commsMetaDiscovery: 'comms.meta.discovery'`.

### How a Meta endpoint fills the existing columns

| Column | `facebook` | `instagram` |
| --- | --- | --- |
| `externalAccountId` | the Page id | the Instagram account id |
| `label` | the Page name | the account's name, else `@username` |
| `address` | `facebook.com/<username or id>` | `@username` |
| `CommsStream.externalStreamId` | the customer's Page-scoped id | the customer's Instagram-scoped id |
| `CommsStream.customerAddress` | the same id: it is what a reply is addressed to | the same |
| `CommsStream.subject` | `null` | `null` |
| `CommsMessage.providerMessageId` | Meta's `mid` | Meta's `mid` |
| `CommsConversation.topic` | the first message's first line, cut at 80 characters; the attachment's label when it has no text | the same |

## 5. Shared contracts

The Zod shapes in `@nessie/schemas` — the extended endpoint, conversation and
message records, the reply window and limit, the connect session, and the
queue payloads — are in [contracts](meta-channels-contracts.md#shared-contracts).

## 6. `@nessie/comms-meta`

A new package that knows Meta and nothing about Clients: configuration, the
webhook signature, the Graph client, the error classification and the webhook
normalizer. Its exported API and what its tests pin are in
[contracts](meta-channels-contracts.md#nessiecomms-meta).

## 7. Connecting

```mermaid
sequenceDiagram
  participant A as Admin
  participant N as Nessie API
  participant F as Facebook
  A->>N: POST /api/comms/meta/connect
  N-->>A: authorizeUrl, sessionId
  A->>F: sign in, choose Pages
  F->>N: GET /api/comms/meta/callback?code&state
  N->>F: exchange code, read Pages
  N-->>A: 302 /comms/accounts/connect?session=<id>
  A->>N: GET /api/comms/meta/connect/<id>
  A->>N: POST /api/comms/meta/connect/<id>/complete
  N->>F: subscribe each Page
  N-->>A: endpoints
```

| Route | Who | Does |
| --- | --- | --- |
| `GET /api/comms/meta/status` | any signed-in person | `CommsMetaStatusSchema`. `configured` is false unless all three required variables are set. |
| `POST /api/comms/meta/connect` | an administrator, same-origin mutation | Creates a session (`expiresAt` = now + 15 minutes, `stateToken` = 32 random bytes, base64url) and returns the dialog URL. `503 META_NOT_CONFIGURED` otherwise. |
| `GET /api/comms/meta/callback` | public, `config: { public: true }` | Authenticated by the state alone, as the comms OAuth callback is. Claims the session with one conditional update (`pending` → `authorized`, unexpired), exchanges the code, reads the Pages and the granted scopes, seals them into the session, and redirects to `${admin}/comms/accounts/connect?session=<id>`. Every failure writes `failureCode` and redirects to the same address. Facebook's `error_description` is never stored or shown. |
| `GET /api/comms/meta/connect/:id` | the person who started it | The session, without tokens. Another person's session, or an unknown id, is `404`. Past `expiresAt` the status is `expired`. `teams` is `visibleCommsTeamIds`. |
| `POST /api/comms/meta/connect/:id/complete` | the same person, an administrator | Below. |

The redirect URI is `${resolvePublicOrigin(request, config)}/api/comms/meta/callback`,
stored on the session and reused for the exchange. The admin address is
`NESSIE_ADMIN_PUBLIC_URL ?? NESSIE_ADMIN_ORIGIN`, as in
`api/src/routes/comms/oauth-routes.ts`; a tenant hostname is never an OAuth
target ([team hosts](../../standards/team-hosts.md)).

An account is `available` when the Page token's tasks include `MESSAGING`,
the granted scopes include `pages_messaging` (and `instagram_manage_messages`
for Instagram), and no other organisation holds it.

**Complete**, in order:

1. Claim the session: `authorized` → `completed`, unexpired, by its owner.
   Anything else is `409 SESSION_NOT_READY`.
2. Refuse a `teamId` outside `visibleCommsTeamIds`, a `pageId` the session
   did not discover, and a selection that is not `available`.
3. In one transaction, under `pg_advisory_xact_lock(hashtext(pageId))` per
   Page: upsert the `CommsMetaPageConnection` and its credential; upsert each
   chosen endpoint on `(organizationId, provider, externalAccountId)` with
   `status` `active` when `repliesEnabled` else `read_only`,
   `senderActivatedAt` and `senderActivatedByUserId` when active,
   `monitorUserId` the actor, `historyCompleteAt` now, a `manager` grant for
   the actor; write `endpoint_enrolled` and, when active, `sender_activated`
   activities. A unique violation on the single-owner index is
   `409 ACCOUNT_CONNECTED_ELSEWHERE`. Clear `discoveryCiphertext`.
4. After commit, subscribe each Page. Success sets `subscribedAt` and
   `syncHealthCode = 'catching_up'` and queues `comms.meta.history` for each
   endpoint. A failure leaves the endpoint connected with
   `temporarily_unavailable` or `provider_needs_reauthorization`; the channel
   page offers the retry.

Reconnecting is the same flow. An account that is already a channel here is
listed, ticked and labelled; completing replaces its credential, sets the
connection `active`, and returns a `disconnected` endpoint to `read_only` or
`active`.

**Disconnect** (`POST /api/comms/endpoints/:id/disconnect`, a manager): the
endpoint becomes `disconnected`, its agent access rows are deleted, open
conversations advance their send fence, and `endpoint_disconnected` is
recorded. When no other endpoint still uses the connection, the Page is
unsubscribed (best effort), the credential row is deleted and the connection
becomes `disconnected`. Conversations stay readable.

**Replies** (`POST /api/comms/endpoints/:id/replies`, a manager, Meta
endpoints only): `enabled: true` needs an `active` connection and sets
`status = 'active'`; `false` sets `read_only`. Both advance the send fence of
the endpoint's conversations and record `sender_activated` or `sender_paused`.
`POST …/activate` keeps its handover form and stays email-only
(`409 PROVIDER_UNSUPPORTED` for a Meta endpoint).

## 8. Receiving

| Route | Does |
| --- | --- |
| `GET /api/comms/webhooks/meta` | public; answers the challenge as `text/plain`, `403` on a wrong token, `404` when Meta is not configured |
| `POST /api/comms/webhooks/meta` | public; `403` without a valid signature; otherwise queues `comms.meta.webhook` with the raw body, idempotency key `comms-meta-webhook:<sha256 of the body>`, and answers `200` |

Both join the `commsWebhookIp` rate-limit bucket in `POST_ROUTE_BUCKETS`.

The worker's `comms.meta.webhook` handler normalizes the body, groups events
by `(provider, accountId)`, finds the endpoint (`status` not `disconnected`,
connection `active`), and hands each group to
`importCommsMetaEvents` (`packages/team-admin/src/comms-meta-intake.ts`):

```ts
export const importCommsMetaEvents: (
  prisma: PrismaClient,
  input: {
    endpointId: string
    events: readonly MetaInboundEvent[]
    mode: 'live' | 'history'
    /** Looks a new customer's name up. Absent in tests and history. */
    lookupCustomer?: (customerId: string) => Promise<string | null>
    /** Runs inside the transaction that stored an eligible message. */
    onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
  },
) => Promise<{ stored: number; reconciled: number }>
```

Per customer, in one transaction under the endpoint's advisory lock then the
stream's, the same order `settleCommsReply` takes:

- **A message** becomes an inbound `CommsMessage`, deduplicated by
  `(streamId, providerMessageId)` with `createMany({ skipDuplicates: true })`.
  A new stream creates its conversation. In `live` mode the conversation
  becomes `needs_reply` unless it is `needs_routing`, its revision and send
  fence advance, and `onEligibleInbound` runs. In `history` mode
  `importedAt` is set, a new conversation is `resolved`, nothing is reopened
  and nothing is woken.
- **An echo** whose `mid` or `metadata` matches an outbound message settles
  it as `sent` through `settleCommsReply`. Instagram echoes carry no
  `metadata`, so an Instagram echo that arrives before Meta's answer to the
  send is matched to the stream's single in-flight or uncertain send when its
  text is exactly the text Nessie sent. That is an identity check on Nessie's
  own payload, not a reading of anyone's meaning; the stream claim allows only
  one such send at a time, and the success settlement removes a duplicate
  "sent outside Nessie" row carrying the same Meta id. An echo that matches nothing is a
  message sent outside Nessie: an outbound row, `deliveryState: 'sent'`,
  `authorLabel` the endpoint's label, no author; the send fence advances, and
  no reply obligation is cleared by it.
- **An unsent message** has its body emptied, `providerDeletedAt` and
  `noReplyNeededAt` set, and the conversation's oldest obligation recomputed.
  A message that no longer exists is owed no reply.

The customer's name is looked up outside the transaction, for a stream that
has none and was not checked in the last 24 hours. A failed lookup leaves the
name empty; the queue row then reads "Facebook customer" or "Instagram
customer".

**Recent conversations** (`comms.meta.history`): claims the endpoint's
existing sync lease, reads the 20 most recent conversations with 20 messages
each, keeps only messages older than the endpoint's `createdAt` — the webhook
owns everything after — and imports them in `history` mode. A message imported
as history is inert, so a later cutoff would let a live message that raced the
import land with no reply obligation and wake nobody. The cost is stated to
people: a channel that was disconnected does not bring in what arrived while
it was, and the guide says to answer those in Meta Business Suite. It ends with
`lastSyncedAt` now and `syncHealthCode = 'healthy'`.
`POST /api/comms/endpoints/:id/sync` queues it for a Meta endpoint and answers
`{ queued: true }`; for email it behaves as it does today.

**Health.** `comms.meta.verify-sweep` runs every 15 minutes under
`withSweepLock` and queues `comms.meta.verify` per active connection, which
reads the Page and its subscription. The states a Meta endpoint uses, in
`syncHealthCode`:

| Code | When | Remedy on the channel page |
| --- | --- | --- |
| `not_synced` | connected, not yet subscribed | Try again |
| `catching_up` | recent conversations are importing | none |
| `healthy` | subscribed, last verify succeeded | none |
| `provider_needs_reauthorization` | any call answered `NEEDS_REAUTHORIZATION` | Reconnect |
| `temporarily_unavailable` | a verify or subscribe failed another way | Try again |

A change into `provider_needs_reauthorization` also sets the connection's
status, advances `healthRevision` with one conditional update, and queues one
`clients_attention` alert for the endpoint's managers
([agents](meta-channel-agents.md) §7). Reconnecting is the only recovery.

Expired connect sessions are deleted by the same sweep a day after they
expire.

## 9. Replying

`POST /api/comms/conversations/:id/replies` keeps its input. The service
branches on the stream's provider after the checks every provider shares.

`api/src/services/comms/reply.ts` keeps the email dispatch. The claim
transaction it contains moves, unchanged in behaviour, to
`packages/team-admin/src/comms-reply-admission.ts` so the API and the worker
share it:

```ts
export type CommsReplyAuthor =
  | { kind: 'person'; userId: string }
  | { kind: 'agent'; agentId: string }
export const claimCommsReply: (prisma: PrismaClient, input: {
  organizationId: string; conversationId: string; streamId: string; endpointId: string
  inReplyToMessageId: string; idempotencyKey: string; body: string
  expectedRevision: number; expectedSendFenceRevision: number
  author: CommsReplyAuthor
  /** An agent author's reply limits, counted in this transaction. */
  limits?: { perHour: number; perDay: number }
}) => Promise<'claimed' | 'changed' | 'limit'>
```

`changed` is a lost claim: a new message, a takeover or another send.
`limit` is an agent author at one of its limits; nothing is written.

The Meta dispatch is `packages/team-admin/src/comms-meta-reply.ts`:

```ts
export const sendCommsMetaReply: (prisma: PrismaClient, input: {
  organizationId: string; conversationId: string; streamId: string
  idempotencyKey: string; body: string
  expectedRevision: number; expectedSendFenceRevision: number
  inReplyToMessageId: string
  author: CommsReplyAuthor
  /** Re-asked immediately before the provider call. */
  authorize: () => Promise<boolean>
}, deps: {
  encryptionSecret: EncryptionKeyRingInput
  client: MetaGraphClient
  humanAgentTag: boolean
  now?: () => Date
}) => Promise<{ messageId: string; deliveryState: 'sent' | 'delivery_unknown' }>
```

It throws `CommsMetaReplyError` with a `code` and an HTTP status:

| Code | Status | When |
| --- | --- | --- |
| `REPLY_UNAVAILABLE` | 409 | endpoint not `active`, connection not `active`, or `authorize` refused |
| `REPLY_WINDOW_CLOSED` | 409 | the window for this author has passed, before any call |
| `MESSAGE_TOO_LONG` | 422 | over the provider's limit |
| `CONVERSATION_CHANGED` | 409 | the claim lost: a new message, a takeover or another send |
| `CHANNEL_NEEDS_RECONNECTING` | 422 | Meta answered `NEEDS_REAUTHORIZATION`; the connection is marked |
| `RECIPIENT_UNAVAILABLE` | 422 | the customer blocked the account or left |
| `PROVIDER_REJECTED` | 422 | any other definite refusal, including Meta's own window refusal |
| `DELIVERY_UNKNOWN` | 409 | an uncertain outcome |

In order: validate length and window; `claimCommsReply`; `authorize()`; open
the Page token; then, in one transaction under the endpoint and stream locks
and the conversation row, re-read the endpoint, connection, stream claim,
fence, author and window, and set `deliveryState = 'dispatching'` and
`dispatchedAt`; call `sendText`; settle with `settleCommsReply`. A repeated
send key never sends again: a changed request is `SEND_KEY_REUSED`, and an
in-flight or uncertain one reports its state. `completeCommsMetaConnect`
claims its session inside the writing transaction, so a refusal — including
the database's single-owner refusal — leaves the session ready to retry with
another selection. Every writer of one Page connection (health, disconnect,
reconnect) takes one per-connection advisory lock, after the endpoint's. A definite refusal settles `failed` with
`deliveryErrorCode`; an uncertain one settles `delivery_unknown` and keeps the
stream claim.

A person's reply uses `humanAgent: true` only when the deployment has the
feature, the 24 hours have passed and the 7 days have not. An agent's never
does.

**Recovery.** `recoverCommsReply` gains a Meta arm, chosen by the endpoint's
`metaPageConnectionId`: a row still `pending` after two minutes never reached
the provider and fails; a row `dispatching` after two minutes becomes
`delivery_unknown`. "Check delivery" replays the same key, as it does today;
for a Meta stream an uncertain row is settled by the echo when it arrives, and
the replay reports the state it finds. It never sends again. A person may
start a new reply once the state is `failed`.

`loadCommsConversationAccess` computes `canReply` for a Meta stream from the
endpoint being `active` and its connection `active`, with the same grant and
assignee conditions email has. The email conditions do not change.

## 10. Admin

Every string below is the en-GB source in `comms.json`; all seven locales get
an accurate translation in the same change. Components use the existing
primitives: `ScreenHeader`, `Dialog`, `ConfirmDialog`, `RowList`/`Row`,
`Notice`, `Pill`, `Switch`, `QueryState`, `TabBar`, and the `admin-button`
classes. No new dialog shell, tab strip or identity tile.

### Provider mark

`admin/src/components/features/comms/ProviderMark.tsx` draws one 14 px mark
per provider from `@fortawesome/free-brands-svg-icons` (`faFacebook`,
`faInstagram`, `faWhatsapp`) and `faEnvelope` for email, in `--tx3`, with the
provider's name as its accessible label. It is the only place a provider
becomes a picture.

| Place | Change |
| --- | --- |
| Inbox row, bottom-left | mark, then the channel's label |
| Reader header, under the customer's name | "via Facebook · Harbour Books" in place of the bare topic line; the topic follows on the same line when there is room |
| Channels list row | mark before the label |
| Account filter options | "Facebook · Harbour Books" |

### Channels

`CommsAccountsPage.tsx` is split: the list and the page shell stay, and each
section becomes its own file under `admin/src/pages/comms/`.

The header gains one primary action, **Add channel**, shown to
administrators. It opens a dialog titled "Add a channel" with two rows:

| Row | Second line | Pressing it |
| --- | --- | --- |
| Facebook & Instagram | Messages sent to your Facebook Page and Instagram account | starts the connect flow |
| Shared mailbox | Email from a mailbox your team shares | reveals the existing mailbox select, help text and "Add mailbox" button inside the dialog |

The inline "Add a shared mailbox" form leaves the list: one doorway for adding
a channel. With no shared mailbox available, the row's second line is "Connect
a shared mailbox in Company connections first" and it links there. When Meta
is not configured the first row is disabled and says "Facebook & Instagram
isn't set up on this Nessie server yet."

Starting the flow calls `POST /api/comms/meta/connect`, then
`window.location.assign(authorizeUrl)` in a browser, or
`openExternalAuthorizationUrl(authorizeUrl)` followed by a push to
`/comms/accounts/connect?session=<id>` in the native shell.

### Connect screen

`/comms/accounts/connect`, a Flow: `section: 'comms'`, `depth: 2`, parent
"Back to Channels" → `/comms/accounts`, `intent.state: ['session']`. The
session id stays in the address so a reload, and the native shell coming back
to the foreground, find the same attempt; it is a random id that only its
owner can read. Its registry row sits before the `/comms/accounts/:id` row,
which would otherwise match it. Title: "Connect Facebook & Instagram".

| State | What the screen shows |
| --- | --- |
| `pending` | "Finish signing in with Facebook, then come back here." It checks again every 3 seconds. |
| `authorized` | the form below |
| `failed`, `denied` | "Facebook didn't give Nessie permission, so nothing was connected." **Try again** |
| `failed`, `no_pages` | "We couldn't find a Facebook Page you manage. Ask a Page admin to connect it, or create a Page first." **Try again** |
| `failed`, other | "Facebook couldn't be reached. Nothing was connected." **Try again** |
| `expired` | "This took too long, so we stopped for safety. Nothing was connected." **Start again** |
| `completed` | redirects to the first new channel |

The form:

- One group per Page, headed by the Page's name. Two checkboxes: "Facebook
  messages" and "Instagram messages · @username". Available accounts start
  ticked.
- An unavailable account is disabled and says why: "Facebook didn't grant
  permission to read messages", "You need the Messaging task on this Page",
  "Already connected to another Nessie workspace". An account that is already
  a channel here is ticked and says "Already connected — reconnecting
  refreshes it".
- A Page with no Instagram account says "No Instagram account is linked to
  this Page".
- Under the Instagram rows, once: "Instagram only delivers messages when
  'Allow access to messages' is on in the Instagram app, under Message
  controls."
- The authenticated active team (`me.context.teamId`) owns the new channels.
  The form does not ask for a team again or restore a team from its draft.
  If that team is absent from the entitled session teams, completion is refused;
  another destination requires switching the shell team first.
- A switch, **Send replies from Nessie**, on. Its help: "Turn this off to
  only read messages for now. If another tool answers for these accounts,
  switch it off there first so customers don't get two replies."
- **Connect 2 channels** (the count follows the ticks; disabled at zero) and
  **Cancel**.

Refusals land on the form: `ACCOUNT_CONNECTED_ELSEWHERE` beside the account,
anything else as one alert above the buttons.

### A Meta channel's page

| Order | Section | Content |
| --- | --- | --- |
| 1 | Header | mark, label, address, and a pill: Connected, Read only, Needs reconnecting, Disconnected |
| 2 | Notice | only when it needs reconnecting: "Facebook stopped accepting Nessie's access to this account. New messages aren't arriving." **Reconnect** |
| 3 | Incoming messages | the state and its help, "Last checked 5 minutes ago", and **Import recent conversations** for a manager |
| 4 | Replies | the switch **Send replies from Nessie**; "Meta allows a reply for 24 hours after a customer's last message." and, with the feature, "People on your team can reply for up to 7 days." |
| 5 | People with access | unchanged |
| 6 | Agents | [agents](meta-channel-agents.md) §6 |
| 7 | Disconnect | **Disconnect channel**, confirmed: "Nessie stops receiving and sending messages for Harbour Books. Conversations already in the Inbox stay." |

The email page keeps its sections and its handover form.

### Composer

- The line above the editor reads "Replying as Harbour Books on Facebook ·
  to Dana Whitfield".
- An open window adds "Reply by 14:32 tomorrow" with the full date as its
  title; inside the last hour, "Reply within 40 minutes", in the warning
  colour.
- A closed window replaces the Reply mode with a notice: "Meta only allows a
  reply within 24 hours of the customer's last message. You can answer when
  Dana Whitfield writes again." Internal notes stay available.
- From 80% of the limit a counter appears ("1,840 / 2,000"); over the limit
  Send is disabled.
- Each refusal has its own sentence, checked by code before the generic 409
  branch: `REPLY_WINDOW_CLOSED`, `MESSAGE_TOO_LONG`,
  `CHANNEL_NEEDS_RECONNECTING` (with a link to the channel),
  `RECIPIENT_UNAVAILABLE` ("This person can't receive messages from the
  account right now. They may have blocked it or closed their account.").

### Timeline

- Attachments render as pills under the text: Photo, Video, Voice message,
  File, Sticker, Shared post, Story mention, Story reply, Reel, Attachment;
  followed once by "Open Facebook to view" or "Open Instagram to view".
- An unsent message reads "This message was unsent."
- A message sent outside Nessie is labelled "Sent from Facebook" or "Sent
  from Instagram".
- An agent's message carries the agent's name and an "Agent" pill.

## 11. Configuration and verification

| Variable | Meaning |
| --- | --- |
| `NESSIE_META_APP_ID` | required |
| `NESSIE_META_APP_SECRET` | required; also signs webhooks |
| `NESSIE_META_WEBHOOK_VERIFY_TOKEN` | required; any long random string |
| `NESSIE_META_LOGIN_CONFIG_ID` | optional; a Facebook Login for Business configuration. Without it the permission list is sent as `scope`. |
| `NESSIE_META_GRAPH_VERSION` | optional; default `v26.0` |
| `NESSIE_META_HUMAN_AGENT_TAG` | optional; `true` only when Meta granted the Human Agent feature |

Read directly, as the comms provider variables are, by the API and the worker.
With some but not all of the required three set, both log one line naming the
missing names and the feature stays off. The values live in the host `.env`;
`infrastructure/compose/.env.prod.example` and
`docs/deployment/configuration.md` document them, and
`docs/clients-facebook-instagram.md` is the operator's guide to creating the
Meta app.

| Layer | What is proved | Where |
| --- | --- | --- |
| Meta package | §6's list | `packages/comms-meta/test` |
| Intake and send | duplicate delivery stores once; an echo settles an uncertain send; an echo from outside advances the fence; an unsent message clears its obligation; history never reopens or wakes; the window and the length refuse before any call; an uncertain outcome keeps the claim; a definite refusal releases it | `packages/team-admin/test`, Postgres |
| Routes | state is single-use and bound to its owner; a second organisation is refused the same Page; disconnect removes the credential; the webhook refuses a bad signature and answers the challenge | `api/test`, Postgres |
| Worker | the webhook job, the history job, the verify sweep | `worker/test/db` |
| Admin | every screen and state in §10 at 1280 and 390 px, by route interception | `admin/e2e/comms` |

One test in each layer is shown to fail without the behaviour it guards.

A fixture is never a live provider pass. The first live pass is Ondrej's own
Page and Instagram account through a Meta app in Standard access: connect,
receive on both, reply on both, an echo from Meta Business Suite, an unsent
Instagram message, a revoked token, and the error numbers of §3. It is
recorded in [the implementation record](implementation.md) when it happens.

## 12. Deliberately not in this change

| Not built | Where it goes |
| --- | --- |
| Public comments and replies to them | its own slice; a comment thread is a stream of a different kind |
| Media bytes, and sending attachments | with the file-storage standard |
| Instagram accounts that have no Facebook Page | Instagram Login, when somebody needs it |
| Message reactions, read receipts, templates, quick replies | later provider capabilities |
| Meta's deauthorize and data-deletion callbacks | required before App Review for serving other businesses |
| Projection into Connected accounts and Admin › Overview | with the accounts read model |
| Agent replies on email channels | with the shared-mailbox send standard |
| WhatsApp | its own provider path |
