import { z } from 'zod'

import { CommsAutomationSchema, type CommsAutomation } from './customer-comms-agents.js'

/*
 * Blue-green rule for this file: a field added to a record that already exists
 * carries a Zod default. During a swap the new admin reads responses from a
 * replica one deploy behind, and a required field that replica does not send
 * would break the Inbox for the length of the swap. The default is for that
 * reader only — every route builder supplies the real value, and a test per
 * route asserts it (docs/plans/2026-09-28-comms/meta-channels-contracts.md).
 */

export const CommsConversationStateSchema = z.enum([
  'needs_reply', 'waiting_on_customer', 'snoozed', 'resolved',
  'closed_inactivity', 'needs_routing',
])
export type CommsConversationState = z.infer<typeof CommsConversationStateSchema>

/** The one provider vocabulary; every Clients record that names a provider uses it. */
export const CommsEndpointProviderSchema = z.enum(['email', 'whatsapp', 'instagram', 'facebook'])
export type CommsEndpointProvider = z.infer<typeof CommsEndpointProviderSchema>

/** What arrived beside a message's text — a label, never the bytes. */
export const CommsAttachmentKindSchema = z.enum([
  'image', 'video', 'audio', 'file', 'sticker', 'share', 'story_mention',
  'story_reply', 'reel', 'unsupported',
])
export type CommsAttachmentKind = z.infer<typeof CommsAttachmentKindSchema>

/** One entry of a message's attachments, and of `comms_messages.attachment_summary`. */
export const CommsMessageAttachmentSchema = z.object({ kind: CommsAttachmentKindSchema })
export type CommsMessageAttachment = z.infer<typeof CommsMessageAttachmentSchema>

export const CommsReplyWindowSchema = z.object({
  /** `none`: the provider has no window (email). */
  state: z.enum(['open', 'closed', 'none']),
  closesAt: z.string().datetime().nullable(),
  /** True when the time left is the 7-day window only a person may use. */
  extended: z.boolean(),
})
export type CommsReplyWindow = z.infer<typeof CommsReplyWindowSchema>

export const CommsReplyLimitSchema = z.object({
  unit: z.enum(['characters', 'utf8_bytes']),
  max: z.number().int().positive(),
})
export type CommsReplyLimit = z.infer<typeof CommsReplyLimitSchema>

/** A provider with no reply window: email, and every record from before windows. */
export const commsReplyWindowNone = (): CommsReplyWindow => ({
  state: 'none', closesAt: null, extended: false,
})

/** A conversation no agent answers. */
export const commsAutomationOff = (): CommsAutomation => ({
  state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
})

export const CommsEndpointSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  address: z.string(),
  provider: CommsEndpointProviderSchema,
  teamId: z.string().uuid(),
  mailboxConnectionId: z.string().uuid().nullable(),
  status: z.enum(['active', 'read_only', 'disconnected']),
  canRead: z.boolean(),
  canReply: z.boolean(),
  canSync: z.boolean(),
  canManage: z.boolean(),
  historyComplete: z.boolean(),
  historyTruncated: z.boolean(),
  activatedAt: z.string().datetime().nullable(),
  health: z.enum(['healthy', 'needs_attention', 'unavailable']),
  syncHealthCode: z.enum([
    'not_synced', 'healthy', 'catching_up', 'monitor_needs_reauthorization',
    'provider_needs_reauthorization', 'temporarily_unavailable',
  ]),
  lastSyncAttemptAt: z.string().datetime().nullable(),
  lastSyncedAt: z.string().datetime().nullable(),
  /** `status === 'active'`. */
  repliesEnabled: z.boolean().default(false),
  /** A Meta endpoint the viewer manages. */
  canDisconnect: z.boolean().default(false),
  /** The same, while the endpoint is not disconnected. */
  canManageAgents: z.boolean().default(false),
  /** The Meta Page connection's state; null for email. */
  connection: z.object({
    status: z.enum(['active', 'needs_reauthorization', 'disconnected']),
    lastVerifiedAt: z.string().datetime().nullable(),
  }).nullable().default(null),
  /** The channel's agent activity room, once an agent was added. */
  roomChannelId: z.string().uuid().nullable().default(null),
  /**
   * A Meta endpoint whose connection was granted the permissions public
   * comments need; false for email and for a channel connected without them,
   * which reconnects to allow them.
   */
  commentsAllowed: z.boolean().default(false),
})
export type CommsEndpoint = z.infer<typeof CommsEndpointSchema>

export const CommsEndpointListResponseSchema = z.object({
  endpoints: z.array(CommsEndpointSchema),
  availableMailboxes: z.array(z.object({
    id: z.string().uuid(),
    label: z.string(),
    address: z.string(),
    teamId: z.string().uuid(),
  })),
})
export type CommsEndpointListResponse = z.infer<typeof CommsEndpointListResponseSchema>

export const CommsConversationPermissionsSchema = z.object({
  canRead: z.boolean(),
  canNote: z.boolean(),
  canClaim: z.boolean(),
  canAssign: z.boolean(),
  canUpdateState: z.boolean(),
  canReply: z.boolean(),
})
export type CommsConversationPermissions = z.infer<typeof CommsConversationPermissionsSchema>

export const CommsConversationSummarySchema = z.object({
  id: z.string().uuid(),
  topic: z.string(),
  state: CommsConversationStateSchema,
  endpointId: z.string().uuid(),
  customerLabel: z.string(),
  assignedUserId: z.string().uuid().nullable(),
  assignedUserLabel: z.string().nullable(),
  latestMessageAt: z.string().datetime().nullable(),
  oldestNeedsReplyAt: z.string().datetime().nullable(),
  resolutionOutcome: z.string().nullable(),
  revision: z.number().int().positive(),
  /** Every conversation a previous build serves is an email one. */
  provider: CommsEndpointProviderSchema.default('email'),
  automation: CommsAutomationSchema.default(commsAutomationOff),
})
export type CommsConversationSummary = z.infer<typeof CommsConversationSummarySchema>

export const CommsMessageAuthorKindSchema = z.enum(['customer', 'person', 'agent', 'provider'])
export type CommsMessageAuthorKind = z.infer<typeof CommsMessageAuthorKindSchema>

export const CommsMessageSchema = z.object({
  id: z.string().uuid(),
  streamId: z.string().uuid().nullable(),
  kind: z.enum(['inbound', 'outbound', 'note']),
  body: z.string(),
  occurredAt: z.string().datetime(),
  authorLabel: z.string().nullable(),
  deliveryState: z.enum(['pending', 'dispatching', 'sent', 'delivery_unknown', 'failed']).nullable(),
  replyDisposition: z.enum(['needs_reply', 'replied', 'no_reply_needed', 'imported']).nullable(),
  /** `provider`: a message the account sent outside Nessie. */
  authorKind: CommsMessageAuthorKindSchema.nullable().default(null),
  attachments: z.array(CommsMessageAttachmentSchema).default([]),
  deletedByCustomer: z.boolean().default(false),
  /** A `MetaErrorCode` for a failed send. */
  deliveryErrorCode: z.string().nullable().default(null),
})
export type CommsMessage = z.infer<typeof CommsMessageSchema>

export const CommsMessageListResponseSchema = z.object({
  messages: z.array(CommsMessageSchema),
  nextCursor: z.string().min(1).optional(),
})
export type CommsMessageListResponse = z.infer<typeof CommsMessageListResponseSchema>

export const CommsConversationDetailSchema = z.object({
  conversation: CommsConversationSummarySchema.extend({
    sendFenceRevision: z.number().int().positive(),
    permissions: CommsConversationPermissionsSchema,
    streams: z.array(z.object({
      id: z.string().uuid(),
      endpointId: z.string().uuid(),
      subject: z.string().nullable(),
      customerAddress: z.string(),
      provider: CommsEndpointProviderSchema.default('email'),
      /** The customer's name at the provider, when it is known. */
      customerDisplayName: z.string().nullable().default(null),
      replyWindow: CommsReplyWindowSchema.default(commsReplyWindowNone),
      /** Null for email. */
      replyLimit: CommsReplyLimitSchema.nullable().default(null),
    })),
  }),
  messages: z.array(CommsMessageSchema),
  nextMessagesCursor: z.string().min(1).optional(),
})
export type CommsConversationDetail = z.infer<typeof CommsConversationDetailSchema>

export const CommsConversationListQuerySchema = z.object({
  view: z.enum(['mine', 'unassigned', 'all']).default('all'),
  state: CommsConversationStateSchema.optional(),
  endpointId: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().min(1).max(500).optional(),
}).strict()
export type CommsConversationListQuery = z.infer<typeof CommsConversationListQuerySchema>

export const CommsConversationListResponseSchema = z.object({
  conversations: z.array(CommsConversationSummarySchema),
  nextCursor: z.string().min(1).optional(),
})
export type CommsConversationListResponse = z.infer<typeof CommsConversationListResponseSchema>

export const CommsEndpointEnrollInputSchema = z.object({
  mailboxConnectionId: z.string().uuid(),
}).strict()

export const CommsNoteInputSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
}).strict()

export const CommsClaimInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
}).strict()

export const CommsConversationPatchInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  topic: z.string().trim().min(1).max(300).optional(),
  state: CommsConversationStateSchema.optional(),
  assignedUserId: z.string().uuid().nullable().optional(),
}).strict().refine(
  (value) => value.topic !== undefined || value.state !== undefined
    || value.assignedUserId !== undefined,
  'At least one change is required',
)

export const CommsAssigneeListResponseSchema = z.object({
  assignees: z.array(z.object({
    id: z.string().uuid(),
    displayName: z.string(),
  })),
})

export const CommsReplyInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  expectedSendFenceRevision: z.number().int().positive(),
  streamId: z.string().uuid(),
  inReplyToMessageId: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
  body: z.string().trim().min(1).max(100_000),
}).strict()
