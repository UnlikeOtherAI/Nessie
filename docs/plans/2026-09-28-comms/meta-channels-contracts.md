# Facebook and Instagram in Clients — contracts

Status: build contract, 28 September 2026. The shapes
[Facebook and Instagram in Clients](meta-channels.md) and
[its agent chapter](meta-channel-agents.md) are written against. Section
references such as "§8" point into the first of those.

## Shared contracts

All in `@nessie/schemas`. `customer-comms.ts` is extended; the agent shapes are
in a new `customer-comms-agents.ts`, the connect shapes in a new
`customer-comms-meta.ts`. Every name below is exported from the package index.

```ts
// customer-comms.ts
export const CommsEndpointProviderSchema = z.enum(['email', 'whatsapp', 'instagram', 'facebook'])
export const CommsAttachmentKindSchema = z.enum([
  'image', 'video', 'audio', 'file', 'sticker', 'share', 'story_mention',
  'story_reply', 'reel', 'unsupported',
])
export const CommsReplyWindowSchema = z.object({
  /** `none`: the provider has no window (email). */
  state: z.enum(['open', 'closed', 'none']),
  closesAt: z.string().datetime().nullable(),
  /** True when the time left is the 7-day window only a person may use. */
  extended: z.boolean(),
})
export const CommsReplyLimitSchema = z.object({
  unit: z.enum(['characters', 'utf8_bytes']),
  max: z.number().int().positive(),
})
```

`CommsEndpointSchema` gains:

```ts
provider: CommsEndpointProviderSchema,
repliesEnabled: z.boolean(),          // status === 'active'
canDisconnect: z.boolean(),           // a Meta endpoint the viewer manages
canManageAgents: z.boolean(),         // the same, while not disconnected
connection: z.object({
  status: z.enum(['active', 'needs_reauthorization', 'disconnected']),
  lastVerifiedAt: z.string().datetime().nullable(),
}).nullable(),                        // null for email
roomChannelId: z.string().uuid().nullable(),
```

`CommsConversationSummarySchema` gains `provider`,
`customerLabel` (now the display name, else the address) and
`automation: CommsAutomationSchema` ([agents](meta-channel-agents.md) §6).

`CommsMessageSchema` gains:

```ts
authorKind: z.enum(['customer', 'person', 'agent', 'provider']).nullable(),
attachments: z.array(CommsMessageAttachmentSchema), // { kind } then, files later (inbox.md §6)
deletedByCustomer: z.boolean(),
deliveryErrorCode: z.string().nullable(),
```

`authorKind` is `provider` for a message the account sent outside Nessie.

Each entry of `CommsConversationDetailSchema.conversation.streams` gains
`provider`, `customerDisplayName`, `replyWindow` and `replyLimit` (null for
email).

`customer-comms-meta.ts`:

```ts
export const COMMS_META_WEBHOOK_TOPIC = 'comms.meta.webhook'
export const COMMS_META_HISTORY_TOPIC = 'comms.meta.history'
export const COMMS_META_VERIFY_SWEEP_TOPIC = 'comms.meta.verify-sweep'
export const COMMS_META_VERIFY_TOPIC = 'comms.meta.verify'
export const COMMS_ATTENTION_ALERT_TOPIC = 'comms.attention.alert'

export const CommsMetaWebhookJobPayloadSchema = z.object({
  rawBody: z.string(), receivedAt: z.string().datetime(),
})
export const CommsMetaHistoryJobPayloadSchema = z.object({ endpointId: z.string().uuid() })
export const CommsMetaVerifyJobPayloadSchema = z.object({ connectionId: z.string().uuid() })

/** One alert per transition; the handler derives the recipients. */
export const CommsAttentionAlertJobPayloadSchema = z.discriminatedUnion('reason', [
  z.object({
    reason: z.literal('channel_needs_reconnecting'),
    endpointId: z.string().uuid(),
    healthRevision: z.number().int().positive(),
  }),
  z.object({
    reason: z.enum(['agent_needs_help', 'auto_replies_paused']),
    conversationId: z.string().uuid(),
    /** The conversation's revision after the pause was written. */
    revision: z.number().int().positive(),
    agentId: z.string().uuid().nullable(),
  }),
])

export const CommsMetaStatusSchema = z.object({
  configured: z.boolean(), humanAgentWindow: z.boolean(),
})
export const CommsMetaConnectStartResponseSchema = z.object({
  authorizeUrl: z.string().url(), sessionId: z.string().uuid(),
})
export const CommsMetaUnavailableReasonSchema = z.enum([
  'missing_permission', 'missing_page_task', 'connected_elsewhere',
])
const account = z.object({
  available: z.boolean(),
  reason: CommsMetaUnavailableReasonSchema.nullable(),
  /** Set when this account is already a channel in this organisation. */
  endpointId: z.string().uuid().nullable(),
})
export const CommsMetaConnectSessionSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['pending', 'authorized', 'completed', 'failed', 'expired']),
  failureCode: z.enum([
    'denied', 'no_pages', 'provider_error', 'state_invalid',
  ]).nullable(),
  pages: z.array(z.object({
    pageId: z.string(), pageName: z.string(),
    facebook: account,
    instagram: account.extend({ username: z.string() }).nullable(),
  })),
  teams: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
})
export const CommsMetaConnectCompleteInputSchema = z.object({
  teamId: z.string().uuid(),
  selections: z.array(z.object({
    pageId: z.string().min(1).max(64),
    facebook: z.boolean(), instagram: z.boolean(),
  }).strict()).min(1).max(50),
  repliesEnabled: z.boolean(),
}).strict()
export const CommsMetaConnectCompleteResponseSchema = z.object({
  endpoints: z.array(z.object({
    id: z.string().uuid(), provider: CommsEndpointProviderSchema, label: z.string(),
  })),
})
export const CommsEndpointRepliesInputSchema = z.object({ enabled: z.boolean() }).strict()
export const CommsEndpointDisconnectInputSchema = z.object({ confirm: z.literal(true) }).strict()
```

**A field added to a record that already exists carries a Zod default**
(`repliesEnabled` false, `connection` null, `attachments` empty,
`automation` off, `replyWindow` `none`, and so on). During a blue-green swap
the new admin reads responses from a replica one deploy behind, and a
required field it does not send would break the Inbox for the length of the
swap. The default is for that reader only: every route builder supplies the
real value, and a test per route asserts each new field is present in the
response it builds, so a forgotten construction site fails a test rather than
silently reading as the default. `api/test/comms-fixture.ts` and the admin's
`e2e/comms/fixtures.mjs` are updated in the same change.

## `@nessie/comms-meta`

A new package at `packages/comms-meta`, shaped like `packages/comms-slack`.
It knows Meta and nothing about Clients: no Prisma, no queue.

```ts
// config.ts
export const META_ENV = {
  appId: 'NESSIE_META_APP_ID',
  appSecret: 'NESSIE_META_APP_SECRET',
  webhookVerifyToken: 'NESSIE_META_WEBHOOK_VERIFY_TOKEN',
  loginConfigId: 'NESSIE_META_LOGIN_CONFIG_ID',
  graphVersion: 'NESSIE_META_GRAPH_VERSION',
  humanAgentTag: 'NESSIE_META_HUMAN_AGENT_TAG',
} as const
export const META_DEFAULT_GRAPH_VERSION = 'v26.0'
export type MetaAppConfig = {
  appId: string; appSecret: string; webhookVerifyToken: string
  loginConfigId: string | null; graphVersion: string; humanAgentTag: boolean
}
export type MetaConfigState =
  | { status: 'configured'; config: MetaAppConfig }
  | { status: 'not_configured' }
  | { status: 'partial'; missing: string[] }
export const readMetaAppConfig: (env: Record<string, string | undefined>) => MetaConfigState

// signature.ts
export const verifyMetaSignature: (input: {
  appSecret: string; signatureHeader: string | undefined; rawBody: Buffer
}) => boolean
export const answerMetaWebhookChallenge: (input: {
  verifyToken: string; mode?: string; token?: string; challenge?: string
}) => string | null

// errors.ts
export type MetaErrorCode = 'NEEDS_REAUTHORIZATION' | 'WINDOW_CLOSED'
  | 'RECIPIENT_UNAVAILABLE' | 'RATE_LIMITED' | 'PROVIDER_REJECTED' | 'DELIVERY_UNKNOWN'
export class MetaGraphError extends Error {
  readonly code: MetaErrorCode
  readonly uncertain: boolean     // true only for DELIVERY_UNKNOWN
}

// client.ts
export type MetaProvider = 'facebook' | 'instagram'
export type MetaPage = {
  pageId: string; name: string; username: string | null; accessToken: string
  tasks: string[]
  instagram: { accountId: string; username: string; name: string | null } | null
}
export type MetaHistoryConversation = {
  customerId: string; customerName: string | null
  /** Oldest first; `kind` is `message` or `echo`. */
  messages: MetaInboundEvent[]
}
export type MetaGraphClient = {
  buildAuthorizeUrl(input: { redirectUri: string; state: string }): string
  exchangeCode(input: { code: string; redirectUri: string }): Promise<{ userToken: string }>
  listPages(input: { userToken: string }): Promise<MetaPage[]>
  grantedScopes(input: { userToken: string }): Promise<string[]>
  subscribePage(input: { pageId: string; pageToken: string }): Promise<void>
  unsubscribePage(input: { pageId: string; pageToken: string }): Promise<void>
  verifyPage(input: { pageId: string; pageToken: string }): Promise<{ name: string; subscribed: boolean }>
  customerProfile(input: { provider: MetaProvider; customerId: string; pageToken: string }): Promise<{ displayName: string | null }>
  sendText(input: {
    provider: MetaProvider; pageId: string; pageToken: string; customerId: string
    text: string; humanAgent: boolean; metadata: string
  }): Promise<{ messageId: string }>
  listConversations(input: {
    provider: MetaProvider; pageId: string; pageToken: string
    conversations: number; messagesEach: number
  }): Promise<MetaHistoryConversation[]>
}
export const createMetaGraphClient: (deps: {
  config: MetaAppConfig; fetchImpl?: typeof safeFetch
}) => MetaGraphClient

// webhook.ts
export type MetaInboundEvent = {
  provider: MetaProvider
  accountId: string               // the Page id or the Instagram account id
  customerId: string
  kind: 'message' | 'echo' | 'unsent'
  messageId: string
  text: string
  attachments: CommsAttachmentKind[]
  occurredAt: string              // ISO, from the event's own timestamp
  metadata: string | null         // an echo's send key
}
export const normalizeMetaWebhook: (body: unknown) => MetaInboundEvent[]
```

`exchangeCode` performs both exchanges and returns the long-lived token.
`sendText` sets `message.metadata` on a `facebook` send only; an echo carries
it back, which is how an uncertain send is reconciled. `normalizeMetaWebhook`
returns nothing for an event it does not know (reactions, reads, postbacks) and
never throws on a well-formed body.
**As built (receipts):** reads and deliveries are `normalizeMetaReceiptWebhook`'s
(`MetaReceiptEvent`: kind, watermark, named message ids, the report's time), and
the reader's read mark is `senderAction` with `mark_seen`; see
[receipts](../../standards/clients-meta-channels.md#receipts).

The package's tests inject `fetchImpl` and pin: the signature against a
known vector, including a body with non-ASCII text; every row of the error
table; the page reader's pagination; and one fixture per webhook shape —
Page message, Instagram message, echo, unsent, attachment-only, several
entries in one delivery, and an unknown event.
