import { CrmOptionStyleSchema } from './crm-option-style.js'
import { z } from 'zod'

import { CommsContactSummarySchema } from './comms-contacts.js'
import { CommsEndpointProviderSchema } from './comms-provider.js'
import { NessieSupportReporterSchema } from './nessie-support.js'
import {
  CommsContactLanguagePolicySchema,
  CommsConversationTranslationStateSchema,
  CommsReplyTranslationSourceSchema,
} from './comms-translation.js'
import { CommsAutomationSchema, type CommsAutomation } from './customer-comms-agents.js'
import { CommsDeliveryStateSchema, CommsLatestDeliverySchema } from './customer-comms-receipts.js'

/** At most this many files go out with one reply. */
export const COMMS_REPLY_ATTACHMENT_LIMIT = 10

export { CommsEndpointProviderSchema, type CommsEndpointProvider } from './comms-provider.js'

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

/** What arrived beside a message's text — a label, never the bytes. */
export const CommsAttachmentKindSchema = z.enum([
  'image', 'video', 'audio', 'file', 'sticker', 'share', 'story_mention',
  'story_reply', 'reel', 'unsupported',
])
export type CommsAttachmentKind = z.infer<typeof CommsAttachmentKindSchema>

/**
 * One entry of a message's attachments. A stored file carries its id, name,
 * type, size and the API paths its bytes and preview are read from; an entry
 * Nessie holds no bytes for — a row from before files were kept, a kind with
 * nothing to download (a shared post, a story mention), or a download that
 * has not succeeded — carries its kind alone. What is stored per message is
 * `CommsStoredAttachmentSchema` (`comms-attachments.ts`).
 */
export const CommsMessageAttachmentSchema = z.object({
  kind: CommsAttachmentKindSchema,
  id: z.string().uuid().nullable().default(null),
  name: z.string().nullable().default(null),
  contentType: z.string().nullable().default(null),
  /** A decimal string: the stored size is a BigInt. */
  sizeBytes: z.string().regex(/^\d+$/).nullable().default(null),
  /** API paths, read with the bearer token like every attachment. */
  downloadUrl: z.string().nullable().default(null),
  thumbnailUrl: z.string().nullable().default(null),
  width: z.number().int().positive().nullable().default(null),
  height: z.number().int().positive().nullable().default(null),
  /** A kind-only entry whose bytes Nessie fetches: still on its way, or given up on. */
  fetch: z.enum(['pending', 'failed']).nullable().default(null),
})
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
  audience: z.enum(['personal', 'team']).nullable().optional(),
  whatsAppTemplateSender: z.boolean().optional(),
  /**
   * The server will take **Submit for approval** through this channel from the
   * viewer: approval is set up, the channel can submit, and they manage it or
   * administer the organisation. Every app offers the action on this alone.
   */
  canSubmitWhatsAppTemplate: z.boolean().optional(),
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
  /**
   * The viewer may open **Edit** on this channel's IMAP/SMTP mailbox: the
   * mailbox's own rule, which is not `canManage`. False for a Google or
   * Microsoft channel, which has no stored sign-in to edit.
   */
  canEditMailbox: z.boolean().default(false),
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
    clientsOnly: z.boolean().optional(),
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
  /** The viewer manages every channel the conversation is on: a failed attachment download can be retried. */
  canManage: z.boolean().default(false),
})
export type CommsConversationPermissions = z.infer<typeof CommsConversationPermissionsSchema>

/** A list row's message preview never carries more than this many characters. */
export const COMMS_MESSAGE_PREVIEW_LENGTH = 120

/**
 * The latest customer or staff message of a conversation, as one line of
 * plain text. Internal notes are never previewed.
 */
export const CommsLatestMessageSchema = z.object({
  kind: z.enum(['inbound', 'outbound']),
  preview: z.string().max(COMMS_MESSAGE_PREVIEW_LENGTH),
  occurredAt: z.string().datetime(),
  /**
   * The first thing a message with no words carried, so the row can say
   * "(Photo)" in the reader's language; null whenever there is text.
   */
  attachment: CommsAttachmentKindSchema.nullable().default(null),
}).strict()
export type CommsLatestMessage = z.infer<typeof CommsLatestMessageSchema>

/** A contact's lifecycle stage, as its team's CRM keys and names it. */
export const CommsLifecycleStageSchema = CrmOptionStyleSchema.extend({
  mark: z.enum(['uncontacted', 'cold', 'prospect', 'client', 'rejected', 'cancelled', 'other']).optional(),
  key: z.string().min(1),
  label: z.string().min(1),
}).strict()
export type CommsLifecycleStage = z.infer<typeof CommsLifecycleStageSchema>

export const CommsConversationSummarySchema = z.object({
  id: z.string().uuid(),
  topic: z.string(),
  /** Inbox sender projection; source conversations retain their own identities. */
  senderIdentityId: z.string().uuid().nullable().optional(),
  conversationCount: z.number().int().positive().optional(),
  endpointCount: z.number().int().positive().optional(),
  state: CommsConversationStateSchema,
  endpointId: z.string().uuid(),
  /**
   * `personal` when any of the conversation's channels belongs to one person
   * (only its owner reads it); `team` when every channel was shared with the
   * team; null for channels set up before members chose an audience.
   */
  audience: z.enum(['personal', 'team']).nullable().default(null),
  /** The network of the conversation's first stream's account. */
  provider: CommsEndpointSchema.shape.provider,
  /** The contact's display name when the stream has one, else the raw address. */
  customerLabel: z.string(),
  /** The conversation's contact, derived through its stream's identity. */
  contactId: z.string().uuid().nullable(),
  /** The generated avatar's seed: the contact id, else the normalised address. */
  customerSeed: z.string(),
  /**
   * The first stream's profile picture from its network (Facebook, Instagram),
   * as an authenticated thumbnail path; null for email and SMS and until one
   * is stored. Defaulted, so a replica one deploy behind still parses.
   */
  pictureUrl: z.string().nullable().default(null),
  latestMessage: CommsLatestMessageSchema.nullable(),
  /** `latestMessage`'s delivery when it is a reply; null when the customer wrote last. */
  latestDelivery: CommsLatestDeliverySchema.nullable().default(null),
  assignedUserId: z.string().uuid().nullable(),
  assignedUserLabel: z.string().nullable(),
  latestMessageAt: z.string().datetime().nullable(),
  oldestNeedsReplyAt: z.string().datetime().nullable(),
  resolutionOutcome: z.string().nullable(),
  revision: z.number().int().positive(),
  automation: CommsAutomationSchema.default(commsAutomationOff),
  /**
   * Customer messages that arrived since the viewer last opened the
   * conversation; every one of them when they never have.
   */
  unreadCount: z.number().int().nonnegative().default(0),
  /**
   * The contact's stage in its team's CRM, read live as the viewer; null
   * without a linked record, or one whose stage the team's CRM does not list.
   */
  lifecycle: CommsLifecycleStageSchema.nullable().default(null),
})
export type CommsConversationSummary = z.infer<typeof CommsConversationSummarySchema>

export const CommsMessageAuthorKindSchema = z.enum(['customer', 'person', 'agent', 'provider'])
export type CommsMessageAuthorKind = z.infer<typeof CommsMessageAuthorKindSchema>

export const CommsMessageSchema = z.object({
  outboxItemId: z.string().uuid().optional(),
  id: z.string().uuid(),
  streamId: z.string().uuid().nullable(),
  kind: z.enum(['inbound', 'outbound', 'note']),
  body: z.string(),
  occurredAt: z.string().datetime(),
  authorLabel: z.string().nullable(),
  /** The staff member who wrote an outbound message or note; null for a customer's. */
  authorUserId: z.string().uuid().nullable(),
  deliveryState: CommsDeliveryStateSchema.nullable(),
  /** Receipts after `sent` (`customer-comms-receipts.ts`); null until the provider reports one. */
  deliveredAt: CommsLatestDeliverySchema.shape.deliveredAt.default(null),
  readAt: CommsLatestDeliverySchema.shape.readAt.default(null),
  replyDisposition: z.enum(['needs_reply', 'replied', 'no_reply_needed', 'imported']).nullable(),
  /** `provider`: a message the account sent outside Nessie. */
  authorKind: CommsMessageAuthorKindSchema.nullable().default(null),
  attachments: z.array(CommsMessageAttachmentSchema).default([]),
  deletedByCustomer: z.boolean().default(false),
  /** A `MetaErrorCode` for a failed send. */
  deliveryErrorCode: z.string().nullable().default(null),
  /** Operator-language source for a translated outbound body. */
  translationSource: CommsReplyTranslationSourceSchema.nullable().default(null),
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
      outboxReplyAnchorId: z.string().uuid().nullable().optional(),
      id: z.string().uuid(),
      endpointId: z.string().uuid(),
      subject: z.string().nullable(),
      customerAddress: z.string(),
      identityId: z.string().uuid().nullable(),
      provider: CommsEndpointProviderSchema.default('email'),
      /** The customer's name at the provider, when it is known. */
      customerDisplayName: z.string().nullable().default(null),
      replyWindow: CommsReplyWindowSchema.default(commsReplyWindowNone),
      /** Null for email. */
      replyLimit: CommsReplyLimitSchema.nullable().default(null),
      /** Who wrote to Nessie Support, from which team and company; null on every other channel. */
      nessieSupport: NessieSupportReporterSchema.nullable().default(null),
    })),
    /** The conversation's contact; null when its stream reached no identity. */
    contact: CommsContactSummarySchema.nullable(),
  }),
  messages: z.array(CommsMessageSchema),
  translation: CommsConversationTranslationStateSchema.default({
    mode: 'inherit',
    targetLanguage: null,
    active: false,
    available: false,
  }),
  clientLanguagePolicy: CommsContactLanguagePolicySchema.nullable().default(null),
  nextMessagesCursor: z.string().min(1).optional(),
})
export type CommsConversationDetail = z.infer<typeof CommsConversationDetailSchema>

/**
 * A conversation is open while it still asks something of the team. `open` is
 * the pseudo-state the Inbox and the Clients Dashboard filter by; resolved and
 * closed-after-inactivity conversations are the only ones outside it.
 */
export const COMMS_OPEN_STATES = [
  'needs_reply', 'waiting_on_customer', 'snoozed', 'needs_routing',
] as const satisfies readonly CommsConversationState[]

export const CommsConversationViewSchema = z.enum(['mine', 'unassigned', 'assigned', 'all'])
export type CommsConversationView = z.infer<typeof CommsConversationViewSchema>

export const CommsConversationStateFilterSchema = z.union([
  CommsConversationStateSchema, z.literal('open'),
])
export type CommsConversationStateFilter = z.infer<typeof CommsConversationStateFilterSchema>

/**
 * The Inbox orders: the oldest outstanding customer reply first (`waiting`),
 * or by the latest message either way.
 */
export const CommsConversationSortSchema = z.enum(['waiting', 'newest', 'oldest'])
export type CommsConversationSort = z.infer<typeof CommsConversationSortSchema>

export const CommsConversationListQuerySchema = z.object({
  view: CommsConversationViewSchema.default('all'),
  sort: CommsConversationSortSchema.default('waiting'),
  state: CommsConversationStateFilterSchema.optional(),
  /** A positive reply filter: false or absent includes replied and unreplied. */
  onlyUnreplied: z.enum(['true', 'false']).optional(),
  endpointId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  assignee: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(200).optional(),
  /** Only conversations whose streams reached this contact. */
  contact: z.string().uuid().optional(),
  /** Only conversations whose contact is in this lifecycle stage of the selected team's CRM. */
  stage: z.string().min(1).max(100).optional(),
  lifecycle: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(500).optional(),
  groupBy: z.literal('sender').optional(),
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
  idempotencyKey: z.string().uuid().optional(),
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
    displayName: z.string().nullable(),
  })),
})

export const CommsReplyInputSchema = z.object({
  /** The browser's Draft with AI composer can share linked documents after Send. */
  composeMode: z.literal('draft').optional(),
  expectedRevision: z.number().int().positive(),
  expectedSendFenceRevision: z.number().int().positive(),
  streamId: z.string().uuid(),
  inReplyToMessageId: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
  body: z.string().max(100_000),
  /** The sender's own finished uploads (`POST /api/v1/knowledge/uploads`), sent with the words. */
  attachmentIds: z.array(z.string().uuid()).max(COMMS_REPLY_ATTACHMENT_LIMIT).default([]),
  /** Present only when a person reviewed and sent an AI-translated reply. */
  translationSource: CommsReplyTranslationSourceSchema.optional(),
}).strict().refine(
  (value) => value.body.trim().length > 0 || value.attachmentIds.length > 0,
  { message: 'A reply needs words or a file', path: ['body'] },
).refine(
  (value) => new Set(value.attachmentIds).size === value.attachmentIds.length,
  { message: 'A file is attached once', path: ['attachmentIds'] },
)
