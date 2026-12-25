# Facebook, Instagram & WhatsApp Channels in Clients

**Scope:** Official Meta API channels (`CommsEndpoint.provider`: `facebook`, `instagram`, `whatsapp`; `CommsEndpointProviderSchema`, `packages/schemas/src/comms-provider.ts`). Facebook Login for Business only (no Instagram Login, publishing, insights, lead forms, ads). No `CommsContactIdentity` created yet (`identityId` null; uses `CommsStream.customerDisplayName` + picture).
**Gate:** `pnpm --filter @nessie/admin test:e2e:comms-meta` (incl. `e2e/comms/meta-receipts.mjs`, local headless; desktop/phone/320px, de/cs, light/dark/forced-colors).

## Invariants

- **Credentials:** Page token sealed once in `CommsMetaPageCredential` (`AT_REST_SECRET_PURPOSE.commsMetaCredential`); both endpoints reference `CommsMetaPageConnection` (`metaPageConnectionId`; CHECK: mailbox XOR Page connection). `openCommsMetaPageToken` decrypts `active` only; `Authorization: Bearer` header + form-body OAuth only (user token never stored). Both ciphertexts rotate with at-rest key; Facebook error text never stored/logged/shown.
- **Connect session & uniqueness:** `CommsMetaConnectSession`: single-use, 15m, owner-scoped (foreign → 404), Pages sealed with `commsMetaDiscovery`, cleared on completion. Partial unique index on `(provider, external_account_id)` for live Meta endpoints (`ACCOUNT_CONNECTED_ELSEWHERE`, session retained).
- **Health:** Lock order: endpoint advisory → per-connection advisory. `claimCommsEndpointHealth` bumps `healthRevision` conditionally; `provider_needs_reauthorization` marks connection + BOTH endpoints + 1 alert each. Only reconnect heals. `lastSyncError` uses fixed `COMMS_ENDPOINT_HEALTH_SENTENCES`.
- **UI surfaces:** Add channel (`GET /api/v1/comms/meta/status`, fetched only while dialog/page/composer open); `/comms/accounts/connect?session=<id>` (`ConnectMetaPage`, 3s poll, no 404 retry); `CommsProviderMark`; `commsReplyLength`; refetch 10s conv / 15s list (`facades/comms/hooks.ts`; no Clients realtime). No customer online/typing presence API.

## Receiving

- **Webhook & locks:** API verifies `X-Hub-Signature-256` (HMAC-SHA256 raw bytes) pre-queue (bad → `403`, enqueue fail → `500`, dedupe). Lock order: endpoint advisory → stream advisory → conversation row.
- **Messages & echoes:** Unique `(stream, provider message id)`. Live inbound reopens Needs reply, bumps revision/send fence, calls `onEligibleInbound` inside tx. Echo settles by Meta msg id, metadata send key (FB), or exact text match on single in-flight/uncertain send (IG); unmatched = external echo (bumps fence, answers nothing). Unsent clears text/obligation/files. History imports only messages older than endpoint (inert).
- **Profile lookup:** Post-commit outside intake tx, `GET /{PSID}?fields=name,profile_pic` or `/{IGSID}?fields=name,username,profile_pic` (`customerProfile`): missing name or weekly (`COMMS_CUSTOMER_PICTURE_REFRESH_MS` 7d), min 1d cooldown (`customerProfileCheckedAt`, claimed under endpoint lock).
- **Picture storage:** `settleCommsCustomerPicture` via `safeFetch` (`customerPicture`: no token, HTTPS, ≤3 redirects, 10s, ≤2 MiB, magic-byte JPEG/PNG/WebP) → `FileService` (`CommsStream.customerPictureAttachmentId`, `customerPictureCheckedAt`, thumbnail `pictureUrl`; `canAccessAttachment` Clients picture arm). Never stores/logs CDN URL or error.
- **Receipts order:** Applied after messages in same `comms.meta.webhook` job (`importCommsMetaReceipts`).

## Sending

- **Windows & limits:** 24h post-customer message; human 7d only with `NESSIE_META_HUMAN_AGENT_TAG`; **agents always 24h**. Lengths: FB 2,000 code points, IG 1,000 UTF-8 bytes.
- **Fixed order:** `claimCommsReply` → `authorize()` → open token → tx (endpoint + stream locks + conv row: recheck endpoint/conn/claim/fence/author/window, mark `dispatching`) → send → settle.
- **Outcomes & recovery:** 5xx/timeout/unreadable → `delivery_unknown` (keeps claim, never resent). Definite refusal → `failed` (releases claim; Meta error numbers only). Replay reports state. Recovery: `pending` >2m → `failed`; `dispatching` >2m → `delivery_unknown`.
- **Typing:** Graph `senderAction` (`typing_on`/`typing_off`/`mark_seen`) has no claim/fence/retry. `POST /api/v1/comms/conversations/:id/typing` (`{ streamId, typing }`, `services/comms/typing.ts`): `canReply` + `authorizeReplier`, standard 24h only, no agent tool. Composer (`customer-typing.ts`/`useCustomerTyping.ts`): max 1 `typing_on`/20s, `typing_off` on clear/send/switch/leave (failures silent).

## Receipts

- `CommsMessage.deliveredAt` & `readAt` (`packages/team-admin/src/comms-delivery-receipts.ts`): set once on `sent` (monotonic, read implies delivered, never earlier than reply; never bumps revision/fence). `normalizeMetaReceiptWebhook` (`packages/comms-meta/src/webhook-receipts.ts`): FB `message_deliveries` (`delivery`: watermark/`mids`), `message_reads` (`read`: watermark); IG `read` (`mid`).
- `POST /api/v1/comms/conversations/:id/seen` (`markCommsMetaSeen`): `canReply` + `authorizeReplier`; conditional `CommsStream.seenMarkedThroughAt` claims batch pre-call (newest msg, 24h, active; token refusal claims reconnect health).
- UI: `CommsDeliveryTicks` / `latestDelivery`. SMS stamps `deliveredAt`/`readAt`; email ceiling is `sent` (bounces arrive inbound).

## Files

- **Model:** `comms_messages.attachment_summary` (`CommsStoredAttachmentSchema`, `packages/schemas/src/comms-attachments.ts`) + `Attachment.commsMessageId` via `FileService` (`isRelinkableAttachment` false; `attachment_read` refused).
- **Inbound:** `image`/`video`/`audio`/`file`/`sticker` marked `pending` (≤`COMMS_MESSAGE_FILE_LIMIT`), queues `comms.attachments.sync` (`queueCommsAttachmentSync`, `worker/src/control/comms-attachments/`). Sources: Meta CDN URL (fallback `messageAttachments`), Twilio `MediaUrlN` (key only to Twilio origin), IMAP MIME (`readMailboxMessageParts`, endpoint monitor). `safeFetch`, `MESSAGE_UPLOAD_MAX_BYTES`; external echo waits 2m. Row lock prevents double fill.
- **Retry & Read:** `POST /api/v1/comms/messages/:id/attachments/retry` (`permissions.canManage`, else 404). `canAccessAttachment`: all conversation channels on selected team + `isLiveCommsTeamMember`.
- **Outbound:** `CommsReplyInputSchema.attachmentIds` (`POST /api/v1/knowledge/uploads`, ≤`COMMS_REPLY_ATTACHMENT_LIMIT`, <`MESSAGE_UPLOAD_MAX_BYTES`, `ATTACHMENTS_UNAVAILABLE`). Email = MIME (in fingerprint); FB = upload `message_attachments` pre-dispatch, send text+files with send key (partial failure → `delivery_unknown`); IG/SMS/web refuse (`ATTACHMENTS_UNSUPPORTED`). Agents send words only.
- **UI:** `CommsMessageAttachments`, `useAttachmentViewer`, `latestMessage.preview`/`latestMessage.attachment` (`latest-preview.ts`).

## Agents

- **Tools & roles:** `clients_list`, `clients_read`, `clients_reply`, `clients_handover` (`clients`, `sharedAgentOnly`; [agent-communication-scope.md](agent-communication-scope.md)). Roles: `read`, Helps when asked, Drafts for approval, Replies automatically (max 1 drafts/replies). `CommsEndpointAgentAccess.instructions` (≤4,000 chars, `setCommsEndpointAgentAccess`, bumps fence; trusted kickoff section). Access tab: `GET /api/v1/comms/agents/:agentId/clients-channels` (`createCommsEndpointAgentAccess`). Activity room (`client_channel`): `resolveCommsActivityRoomAccess`. Event: `clients.customer_message` ([internal-events.md](internal-events.md)).
- **Read vs write (`resolveAgentClientsAccess`, `worker/src/run/execute/clients-agent-access.ts`):** `none` (no row, customer/untrusted wake), `read` (all rows `read`; migration `20261116200000_clients_agent_read_role`), else `write`.
  - Reads (`safe`, scheduled ok, `clientsReadRefusal`): `clients_list` (`commsConversationWhere`: `endpointId`, `state`, `view`, `assignee`, `onlyUnreplied`, `search`, `since`, `until`, `cursor`, `limit` 1–100), `clients_outbox_read`, `clients_outreach_read`, `clients_crm_read`, `clients_tasks_read`.
  - Writes (refuse `read` in `prepareCommsAgentEndpointAuthority` `access: "write"` default, `agentClientChannels`): `clients_reply`, `clients_handover`, `clients_text`, `clients_message_prepare`, `clients_message_revise`, `clients_batch_propose`, `clients_service_request`, `clients_ask`, identity/affiliation/suggestion decisions.
- **Wakes & limits:** Customer wake queued in intake tx (`clients.reply` in `DRAINS_ALONE_PURPOSES`, no effective user/recall; skipped if owned/paused/read-only/needs routing/limits/`read` role). Website wake holds `clients_read`, `clients_reply`, `clients_handover` + 3 knowledge reads fenced to `RunContext.websiteChatAnswerSpaceIds`. Limits: **8/hr, 30/day per conv** (inside `claimCommsReply`). Take over pauses + assigns; Resume wakes if owed; pauses emit 1 `clients_attention` alert ([capability-health-alerts.md](capability-health-alerts.md)).

## Public comments

- Page `feed` + IG `comments` → `normalizeMetaCommentWebhook` (FB: `add`/`edited`/`remove`/`hide`/`unhide`; IG: `add` only; non-Graph IDs dropped). Table `comms_meta_comments` (unique `(endpoint, Meta comment id)`). Lock order: endpoint advisory → `lockCommsMetaPost`.
- **Loop guard & read:** Own Page/IG comment stored `by_page`, marks parent `answered_at`, never wakes. Customer comment fires `social.page_comment` (subject post, dedupe comment id, ids only). Words read via `social_comments_list` (quoted name, per-call markers).
- **Scopes & trigger:** `META_COMMENT_SCOPES` (`pages_read_user_content`, `pages_manage_engagement` FB; `instagram_manage_comments` IG) else `RECONNECT_FOR_COMMENTS`. `event` trigger: 1/endpoint, 1 thread/post in activity room, `suggest` default, **12 wakes/hr & 40/day per post**; holds `social` + knowledge (no `document_read`).
- **Send & approval:** **8 replies/hr & 30/day per post**; `dispatching` under endpoint + post locks; uncertain → `delivery_unknown` (echo settles); no delete (hide/unhide only). `social_comment_reply`/`social_comment_hide` gated by `buildSocialCommentApprovalHook`.

## WhatsApp Business

- **Embedded Signup (`Personal` | `Team`, 1:1 only):** Outreach excludes any endpoint with `CommsWhatsAppConnection` or personal owner (`submissionChannel`, `whatsAppTemplateSender: false`).
- **Setup:** `start` (15m `whatsAppSetupProof`, `NESSIE_WHATSAPP_LOGIN_CONFIG_ID`); `preview` (`verifyWhatsAppPhone` requires `VERIFIED`); `complete` (`canShareMailboxInTeam` before/after calls, advisory lock per `phoneId`; agents → `USER_REQUIRED`). iOS/iPad: **Continue with Meta** top-level signup page → same-origin POST → encrypted connect session → app redeems (clears result before exchange; confirms audience).
- **Binding & registration:** Unique `CommsWhatsAppConnection.phoneId` (`NUMBER_IN_USE`). Only `PENDING` registers (`CONNECTED`/coexistence skip). 6-digit PIN in `complete` body only, redacted (`error-reporting.ts`). Meta `133005` → `PIN_MISMATCH`; `133016` → `TRY_LATER` (24h); uncertain Graph → 2m; other → `SETUP_PENDING`. Stays `read_only` until `subscribed_apps` sets `subscribedAt`.
- **Receive & send:** `normalizeWhatsAppWebhook`/`importWhatsAppEvent` (`skipDuplicates` on provider msg id; Team wakes agent, Personal assigns owner, no contact/wake; denied Personal disconnects, unavailable retries). Send: text only ≤**4,096 chars** (`commsReplyLimit`, `sendWhatsAppText`), 24h only, `admitDispatch` checks subscription/audience/monitor; `biz_opaque_callback_data` = idempotency key (missing msg id → `DELIVERY_UNKNOWN`; status settles by key or msg id).
- **Media, sharing & disconnect:** Inbound media fetches fresh Graph URL bound to `phoneId` (`lookaside.fbsbx.com` only, `safeFetch`); replies text-only. `shareWhatsAppNumber` (live owner, endpoint lock; refuses `SEND_IN_PROGRESS` while `dispatching`/`delivery_unknown`) archives old endpoint, moves binding to Team endpoint, copies history + media (notes/drafts/cards stay on `promotedToEndpointId`). `channel-disconnect.ts` clears token/sub/lease/agents, bumps fences, keeps history; token refusal → reconnect + 1 alert (**Finish setup** / **Reconnect**).

## MCP

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_write` | `nessie_clients_meta_connect_start` | Returns Meta consent URL and session ID. |
| `clients_read` | `nessie_clients_meta_connect_get` | Reads session status + discovered Pages/IG accounts. |
| `clients_write` | `nessie_clients_meta_connect_complete` | Connects/reconnects selected accounts in team + replies setting. |
| `clients_write` | `nessie_clients_channel_replies_set` | Enables/disables replies on managed Meta channel. |
| `clients_write` | `nessie_clients_channel_disconnect` | Disconnects managed Clients-only email, shared Gmail, WhatsApp, FB, or IG channel after confirmation. |
| `clients_read` | `nessie_clients_channel_agents_list` | Reads assigned agents, modes, instructions, question channels. |
| `clients_read` | `nessie_clients_channel_agent_candidates_list` | Lists eligible team agents for channel. |
| `clients_write` | `nessie_clients_channel_agent_set` | Sets role, instructions, or `questionChannelId` (`null` clears). |
| `clients_write` | `nessie_clients_channel_agent_remove` | Removes agent from channel. |
| `clients_read` | `nessie_agent_clients_channels_list` | Lists selected-team channels a visible agent works on. |
| `clients_read` | `nessie_clients_channel_activity_list` | Lists agent activity threads on visible channel. |
| `clients_read` | `nessie_clients_channel_activity_get` | Reads activity room + exact thread. |

## Configuration

- **Webhooks:** Page (`META_PAGE_SUBSCRIBED_FIELDS`, verify job re-subscribes every 15m): `messages`, `message_echoes`, `message_deliveries`, `message_reads`, `feed`. IG: `messages`, `messaging_seen`, `comments`. WhatsApp Business Account: `messages`.
- **Env vars:** `NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET`, `NESSIE_META_WEBHOOK_VERIFY_TOKEN` (`resolveCommsMetaRuntime`; partial disables + logs missing names), `NESSIE_META_HUMAN_AGENT_TAG`, `NESSIE_WHATSAPP_LOGIN_CONFIG_ID` (`/api/v1/comms/whatsapp/status`). See [configuration.md](../deployment/configuration.md).
