import { z } from 'zod'

import { CommsEndpointProviderSchema } from './customer-comms.js'

/*
 * Facebook Page and Instagram channels in Clients: the connect flow's wire
 * shapes and the worker's queue payloads
 * (docs/plans/2026-09-28-comms/meta-channels.md §7-§8).
 */

export const COMMS_META_WEBHOOK_TOPIC = 'comms.meta.webhook'
export const COMMS_META_HISTORY_TOPIC = 'comms.meta.history'
export const COMMS_META_VERIFY_SWEEP_TOPIC = 'comms.meta.verify-sweep'
export const COMMS_META_VERIFY_TOPIC = 'comms.meta.verify'
export const COMMS_ATTENTION_ALERT_TOPIC = 'comms.attention.alert'

/** A signature-verified webhook body, queued unparsed. */
export const CommsMetaWebhookJobPayloadSchema = z.object({
  rawBody: z.string(), receivedAt: z.string().datetime(),
})
export type CommsMetaWebhookJobPayload = z.infer<typeof CommsMetaWebhookJobPayloadSchema>

export const CommsMetaHistoryJobPayloadSchema = z.object({ endpointId: z.string().uuid() })
export type CommsMetaHistoryJobPayload = z.infer<typeof CommsMetaHistoryJobPayloadSchema>

export const CommsMetaVerifyJobPayloadSchema = z.object({ connectionId: z.string().uuid() })
export type CommsMetaVerifyJobPayload = z.infer<typeof CommsMetaVerifyJobPayloadSchema>

/**
 * A conversation alert that does not pause automatic replies.
 * `customer_screening_limit` is no longer raised (screening has no daily cap);
 * it stays so the alerts already sent still read. `nessie_support_report` is a
 * report a Nessie customer sent to Nessie Support (docs/standards/nessie-support.md).
 */
export const COMMS_CUSTOMER_ATTENTION_REASONS = [
  'customer_hot_lead', 'customer_complaint', 'customer_needs_review', 'customer_message_flagged',
  'customer_screening_limit', 'nessie_support_report',
] as const
export type CommsCustomerAttentionReason = (typeof COMMS_CUSTOMER_ATTENTION_REASONS)[number]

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
  z.object({
    /** A customer service paused itself (docs/standards/clients-services.md): a manager saves it again. */
    reason: z.literal('service_paused'),
    serviceId: z.string().uuid(),
    /** The pause's own timestamp: each self-pause is one transition. */
    pausedAt: z.string().datetime(),
  }),
  z.object({
    /** A website chat's automatic replies reached its managers' number for the day. Replies go on. */
    reason: z.literal('website_chat_busy'),
    endpointId: z.string().uuid(),
    /** The UTC day, `YYYY-MM-DD`: one alert per widget and day. */
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    /**
     * A customer run's `notify` entry, or a customer message its screening
     * flagged (docs/standards/clients-records.md). Automatic replies go on.
     */
    reason: z.enum(COMMS_CUSTOMER_ATTENTION_REASONS),
    conversationId: z.string().uuid(),
    /** The entry, or the conversation and day of a flagged message: one alert each. */
    eventKey: z.string().min(1).max(200),
    agentId: z.string().uuid().nullable(),
  }),
])
export type CommsAttentionAlertJobPayload = z.infer<typeof CommsAttentionAlertJobPayloadSchema>

export const CommsMetaStatusSchema = z.object({
  /** False unless all three required variables are set. */
  configured: z.boolean(),
  /** People may reply for 7 days: Meta granted the deployment Human Agent. */
  humanAgentWindow: z.boolean(),
})
export type CommsMetaStatus = z.infer<typeof CommsMetaStatusSchema>

export const CommsMetaConnectStartResponseSchema = z.object({
  authorizeUrl: z.string().url(), sessionId: z.string().uuid(),
})
export type CommsMetaConnectStartResponse = z.infer<typeof CommsMetaConnectStartResponseSchema>

export const CommsMetaUnavailableReasonSchema = z.enum([
  'missing_permission', 'missing_page_task', 'connected_elsewhere',
])
export type CommsMetaUnavailableReason = z.infer<typeof CommsMetaUnavailableReasonSchema>

const CommsMetaConnectAccountSchema = z.object({
  available: z.boolean(),
  reason: CommsMetaUnavailableReasonSchema.nullable(),
  /** Set when this account is already a channel in this organisation. */
  endpointId: z.string().uuid().nullable(),
})

export const CommsMetaConnectSessionStatusSchema = z.enum([
  'pending', 'authorized', 'completed', 'failed', 'expired',
])
export type CommsMetaConnectSessionStatus = z.infer<typeof CommsMetaConnectSessionStatusSchema>

export const CommsMetaConnectFailureCodeSchema = z.enum([
  'denied', 'no_pages', 'provider_error', 'state_invalid',
])
export type CommsMetaConnectFailureCode = z.infer<typeof CommsMetaConnectFailureCodeSchema>

/** A connect session as its owner reads it. It never carries a token. */
export const CommsMetaConnectSessionSchema = z.object({
  id: z.string().uuid(),
  status: CommsMetaConnectSessionStatusSchema,
  failureCode: CommsMetaConnectFailureCodeSchema.nullable(),
  pages: z.array(z.object({
    pageId: z.string(), pageName: z.string(),
    facebook: CommsMetaConnectAccountSchema,
    instagram: CommsMetaConnectAccountSchema.extend({ username: z.string() }).nullable(),
  })),
  teams: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
})
export type CommsMetaConnectSession = z.infer<typeof CommsMetaConnectSessionSchema>

export const CommsMetaConnectCompleteInputSchema = z.object({
  teamId: z.string().uuid(),
  selections: z.array(z.object({
    pageId: z.string().min(1).max(64),
    facebook: z.boolean(), instagram: z.boolean(),
  }).strict()).min(1).max(50),
  repliesEnabled: z.boolean(),
}).strict()
export type CommsMetaConnectCompleteInput = z.infer<typeof CommsMetaConnectCompleteInputSchema>

export const CommsMetaConnectCompleteResponseSchema = z.object({
  endpoints: z.array(z.object({
    id: z.string().uuid(), provider: CommsEndpointProviderSchema, label: z.string(),
  })),
})
export type CommsMetaConnectCompleteResponse = z.infer<typeof CommsMetaConnectCompleteResponseSchema>

export const CommsEndpointRepliesInputSchema = z.object({ enabled: z.boolean() }).strict()

/** A channel's name, as its managers read it in Clients. Its address is its identity and is not a field. */
export const CommsEndpointRenameInputSchema = z.object({ label: z.string().trim().min(1).max(120) }).strict()
export type CommsEndpointRenameInput = z.infer<typeof CommsEndpointRenameInputSchema>
export type CommsEndpointRepliesInput = z.infer<typeof CommsEndpointRepliesInputSchema>

export const CommsEndpointDisconnectInputSchema = z.object({ confirm: z.literal(true) }).strict()
export type CommsEndpointDisconnectInput = z.infer<typeof CommsEndpointDisconnectInputSchema>

/**
 * The typing bubble a Facebook or Instagram customer sees while the person
 * holding the conversation writes to them on one stream. `typing: false`
 * takes it down when the draft is sent or cleared.
 */
export const CommsTypingInputSchema = z.object({
  streamId: z.string().uuid(),
  typing: z.boolean(),
}).strict()
export type CommsTypingInput = z.infer<typeof CommsTypingInputSchema>
