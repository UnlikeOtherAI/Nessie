import { z } from 'zod'

import {
  GoogleCapabilityIdSchema,
  GoogleCapabilityListSchema,
} from './google-capability-ids.js'
import {
  MicrosoftCapabilityIdSchema,
  MicrosoftCapabilityListSchema,
} from './microsoft-capability-ids.js'
import { ConnectionHealthReasonSchema } from './connection-health.js'

/** A capability of either provider catalog; each route checks it against its provider's. */
export const CommsCapabilityIdSchema = z.union([GoogleCapabilityIdSchema, MicrosoftCapabilityIdSchema])
export type CommsCapabilityId = z.infer<typeof CommsCapabilityIdSchema>

/**
 * Queue topics for the Individual Communications Connector sync pipeline. The
 * worker registers a handler per topic; provider adapters plug into the shared
 * connector registry later. See
 * docs/plans/2026-07-21-individual-communications-connector.md.
 */
export const COMMS_SYNC_INITIAL_TOPIC = 'comms.sync.initial'
export const COMMS_SYNC_INCREMENTAL_TOPIC = 'comms.sync.incremental'
export const COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC = 'comms.sync.incremental-sweep'
export const COMMS_SUBSCRIPTIONS_RENEW_TOPIC = 'comms.subscriptions.renew'
export const COMMS_WEBHOOK_PROCESS_TOPIC = 'comms.webhook.process'
export const COMMS_ENDPOINT_SWEEP_TOPIC = 'comms.endpoint.sweep'
export const COMMS_ENDPOINT_SYNC_TOPIC = 'comms.endpoint.sync'

/** One bounded page of explicitly enrolled shared endpoints. */
export const CommsEndpointSweepJobPayloadSchema = z.object({
  bucket: z.number().int().nonnegative(),
  afterId: z.string().uuid().optional(),
  limit: z.number().int().positive().max(100).optional(),
})
export type CommsEndpointSweepJobPayload = z.infer<typeof CommsEndpointSweepJobPayloadSchema>

/** One receive-only refresh; the worker rechecks the named monitor on every attempt. */
export const CommsEndpointSyncJobPayloadSchema = z.object({
  endpointId: z.string().uuid(),
  reconcile: z.boolean().optional(),
  history: z.literal(true).optional(),
  folder: z.string().min(1).max(500).optional(),
  uidFrom: z.number().int().positive().max(4_294_967_295).optional(),
  uidUntil: z.number().int().positive().max(4_294_967_296).optional(),
  uidValidity: z.number().int().positive().max(4_294_967_295).optional(),
  cursor: z.string().min(1).max(2000).optional(),
  automationExcluded: z.boolean().optional(),
}).superRefine((value, context) => {
  const scoped = [value.folder, value.uidFrom, value.uidUntil, value.uidValidity]
  if (scoped.some((field) => field !== undefined)
    && (scoped.some((field) => field === undefined)
      || (value.uidFrom !== undefined && value.uidUntil !== undefined && value.uidFrom >= value.uidUntil))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'A folder arrival requires one complete exclusive UID range.' })
  }
  if (!value.folder && (value.cursor !== undefined || value.automationExcluded !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom,
      message: 'An arrival cursor belongs to an explicit folder range.' })
  }
})
export type CommsEndpointSyncJobPayload = z.infer<typeof CommsEndpointSyncJobPayloadSchema>

export const CommsProviderSchema = z.enum(['slack', 'google', 'microsoft'])
export type CommsProvider = z.infer<typeof CommsProviderSchema>

/**
 * `comms.sync.initial` — import historical messages for a connection. When
 * `resourceId` is set the job back-fills a single resource; otherwise it drives
 * whole-connection discovery + history for chat providers. Native mail without
 * a resource is legacy automatic setup and establishes arrival monitoring. Resumable: the worker keeps the
 * provider cursor on the `CommsSyncJob` row so a retry continues instead of
 * restarting.
 */
export const CommsSyncInitialJobPayloadSchema = z.object({
  connectionId: z.string().uuid(),
  resourceId: z.string().uuid().optional(),
})
export type CommsSyncInitialJobPayload = z.infer<
  typeof CommsSyncInitialJobPayloadSchema
>

/**
 * `comms.sync.incremental` — pull new/changed messages since the connection's
 * (or resource's) last checkpoint.
 */
export const CommsSyncIncrementalJobPayloadSchema = z.object({
  reconcile: z.boolean().optional(),
  connectionId: z.string().uuid(),
  resourceId: z.string().uuid().optional(),
})
export type CommsSyncIncrementalJobPayload = z.infer<
  typeof CommsSyncIncrementalJobPayloadSchema
>

/**
 * `comms.sync.incremental-sweep` — bounded reconciliation for connections
 * whose provider has no push notification subscription. The bucket is part of
 * the idempotency key, not a provider cursor or a user-facing timestamp.
 */
export const CommsIncrementalSweepJobPayloadSchema = z.object({
  provider: CommsProviderSchema,
  bucket: z.number().int().nonnegative(),
  /** Resume after this connection id when one bounded page is full. */
  afterId: z.string().uuid().optional(),
  limit: z.number().int().positive().max(500).optional(),
})
export type CommsIncrementalSweepJobPayload = z.infer<
  typeof CommsIncrementalSweepJobPayloadSchema
>

/**
 * `comms.subscriptions.renew` — sweep webhook/watch subscriptions expiring
 * within `withinMs` and renew them via each connection's connector. The
 * periodic worker interval enqueues this with a window-bucketed idempotency
 * key so replicas do not double-run the sweep.
 */
export const CommsSubscriptionsRenewJobPayloadSchema = z.object({
  connectionId: z.string().uuid().optional(),
  withinMs: z.number().int().positive().optional(),
})
export type CommsSubscriptionsRenewJobPayload = z.infer<
  typeof CommsSubscriptionsRenewJobPayloadSchema
>

/**
 * `comms.webhook.process` — a raw inbound provider webhook delivery handed off
 * from the public API webhook route to the worker. The route answers the HTTP
 * request fast (200) and enqueues this; the worker resolves the connector,
 * verifies + normalizes the delivery via `processWebhook`, persists events, and
 * enqueues an incremental sync for the affected connection(s). Headers are
 * lower-cased and the exact bytes are carried as `rawBody` because providers
 * sign the raw payload.
 */
export const CommsWebhookProcessJobPayloadSchema = z.object({
  provider: z.enum(['slack', 'google', 'microsoft']),
  headers: z.record(z.string()),
  query: z.record(z.string()).optional(),
  rawBody: z.string(),
  receivedAt: z.string(),
})
export type CommsWebhookProcessJobPayload = z.infer<
  typeof CommsWebhookProcessJobPayloadSchema
>

// ── HTTP contract (Individual Communications Connector) ──────────────────────
// Shared request/response shapes for the authenticated `/api/v1/comms/*` surface.
// Credential material is NEVER part of any response schema.

export const CommsConnectionStatusSchema = z.enum([
  'active',
  'needs_reauthorization',
  'disconnected',
  'error',
])
export type CommsConnectionStatus = z.infer<typeof CommsConnectionStatusSchema>

export const CommsSyncPhaseSchema = z.enum([
  'history',
  'incremental',
  'reconciliation',
])
export type CommsSyncPhase = z.infer<typeof CommsSyncPhaseSchema>

export const CommsSyncStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
])
export type CommsSyncStatus = z.infer<typeof CommsSyncStatusSchema>

/** One discoverable container (channel/chat/label/folder) with its include flag. */
export const CommsResourceRecordSchema = z.object({
  id: z.string().uuid(),
  resourceType: z.string(),
  externalId: z.string(),
  name: z.string().nullable(),
  visibility: z.string().nullable(),
  userHasAccess: z.boolean(),
  syncEnabled: z.boolean(),
})
export type CommsResourceRecord = z.infer<typeof CommsResourceRecordSchema>

/** A sync job stripped to status/phase/timestamps — never cursors or errors. */
export const CommsSyncJobRecordSchema = z.object({
  id: z.string().uuid(),
  resourceId: z.string().uuid().nullable(),
  phase: CommsSyncPhaseSchema,
  status: CommsSyncStatusSchema,
  oldestImportedAt: z.string().nullable(),
  newestImportedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type CommsSyncJobRecord = z.infer<typeof CommsSyncJobRecordSchema>

/** One capability row as the Permissions section renders it. */
export const CommsCapabilityStateSchema = z.object({
  id: CommsCapabilityIdSchema,
  label: z.string(),
  explains: z.string(),
  risk: z.enum(['read', 'write', 'send']),
  /** Every required scope is present in the provider's grant. */
  granted: z.boolean(),
  /** Asked for on the last authorization but not granted — the user declined. */
  declined: z.boolean(),
  /** Switched off locally; the provider scope may still be live. */
  blocked: z.boolean(),
  /** Microsoft: a tenant administrator must approve it before a person can grant it. */
  adminConsent: z.boolean().optional(),
})
export type CommsCapabilityState = z.infer<typeof CommsCapabilityStateSchema>

export const CommsCapabilitiesPatchRequestSchema = z.object({
  /** The complete set of locally blocked capability ids after this change. */
  disabledCapabilities: z.array(CommsCapabilityIdSchema).max(32),
}).strict()
export type CommsCapabilitiesPatchRequest = z.infer<
  typeof CommsCapabilitiesPatchRequestSchema
>

export const CommsConnectionSummarySchema = z.object({
  id: z.string().uuid(),
  provider: CommsProviderSchema,
  status: CommsConnectionStatusSchema,
  externalTenantId: z.string(),
  externalUserId: z.string(),
  grantedScopes: z.array(z.string()),
  /**
   * Why the person's own account stopped working, named by its remedy
   * (`connection-health.ts`); null while it works. Optional so an older
   * server's answer still parses.
   */
  healthReason: ConnectionHealthReasonSchema.nullable().optional(),
  initialSyncCompletedAt: z.string().nullable(),
  lastSuccessfulSyncAt: z.string().nullable(),
  resourceCount: z.number().int().nonnegative(),
  syncedResourceCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type CommsConnectionSummary = z.infer<
  typeof CommsConnectionSummarySchema
>

export const CommsConnectionDetailSchema = CommsConnectionSummarySchema.extend({
  resources: z.array(CommsResourceRecordSchema),
  recentSyncJobs: z.array(CommsSyncJobRecordSchema),
  /** Present for providers with a capability catalog; empty otherwise. */
  capabilities: z.array(CommsCapabilityStateSchema),
})
export type CommsConnectionDetail = z.infer<typeof CommsConnectionDetailSchema>

export const CommsConnectionListResponseSchema = z.object({
  connections: z.array(CommsConnectionSummarySchema),
})
export type CommsConnectionListResponse = z.infer<
  typeof CommsConnectionListResponseSchema
>

export const NativeCommsReturnSchema = z.object({
  app: z.enum(['nessie', 'family']),
  transport: z.enum(['session', 'browser']),
  state: z.string().uuid(),
}).strict()
export type NativeCommsReturn = z.infer<typeof NativeCommsReturnSchema>

/**
 * Optional body for `POST /api/v1/comms/connections/:provider/start`. An empty
 * body keeps the pre-catalog behaviour: the provider's default capability set.
 */
export const CommsConnectionStartRequestSchema = z.object({
  /**
   * Capability ids to request, from the provider's catalog: Google's or
   * Microsoft's. The route parses them against the one for its provider.
   */
  /** Accepted only on a fresh Google sign-in by the named transfer recipient. */
  mailboxTransferId: z.string().uuid().optional(),
  capabilities: z.union([GoogleCapabilityListSchema, MicrosoftCapabilityListSchema]).optional(),
  /**
   * The address the person entered before provider discovery. It is advisory
   * only and becomes an OAuth `login_hint` for a first connection; the callback
   * still proves the account returned by the provider before persistence.
   */
  loginHint: z.string().trim().email().max(320).optional(),
  /**
   * Widen an existing connection rather than creating one. The authorize
   * request asks for the union of its current scopes and the new ones, and the
   * callback refuses if a different provider account completes consent.
   */
  connectionId: z.string().uuid().optional(),
  /**
   * Where to come back after consent, when not Settings › Accounts: an
   * address of the selected team's own app (same origin, inside the app's
   * folder). The route refuses anything else with `RETURN_ADDRESS_REFUSED`.
   */
  returnTo: z.string().url().max(2048).optional(),
  nativeReturn: NativeCommsReturnSchema.optional(),
}).strict()
export type CommsConnectionStartRequest = z.infer<
  typeof CommsConnectionStartRequestSchema
>

export const CommsConnectionStartResponseSchema = z.object({
  authorizeUrl: z.string().url(),
})
export type CommsConnectionStartResponse = z.infer<
  typeof CommsConnectionStartResponseSchema
>

export const CommsResourceToggleSchema = z.object({
  resourceId: z.string().uuid(),
  syncEnabled: z.boolean(),
})
export type CommsResourceToggle = z.infer<typeof CommsResourceToggleSchema>

export const CommsResourcesPatchRequestSchema = z.object({
  resources: z.array(CommsResourceToggleSchema).min(1).max(500),
})
export type CommsResourcesPatchRequest = z.infer<
  typeof CommsResourcesPatchRequestSchema
>

/**
 * Whether this deployment can actually complete an OAuth connect for a
 * provider: its adapter registered at startup and its client id is present.
 *
 * Availability is a deployment-configuration fact the browser cannot infer.
 * Without it a surface offers a provider button, the person clicks, and
 * `/start` answers with a server error they can do nothing about — so the
 * surface asks first and offers only what this deployment can finish.
 */
export const CommsProviderAvailabilitySchema = z.object({
  provider: CommsProviderSchema,
  available: z.boolean(),
  /**
   * The capabilities this installation's sign-in client is approved for, when
   * the provider has an operator-approved list (Google). A capability absent
   * from it is shown as not available yet and is never requested.
   */
  approvedCapabilities: z.array(z.string()).optional(),
})
export type CommsProviderAvailability = z.infer<
  typeof CommsProviderAvailabilitySchema
>

export const CommsProvidersResponseSchema = z.object({
  providers: z.array(CommsProviderAvailabilitySchema),
  /**
   * Whether the operator has enabled posting to Slack
   * (`NESSIE_SLACK_POSTING_ENABLED`): the Slack page says posting is not
   * available yet while it is off.
   */
  slackPosting: z.boolean(),
})
export type CommsProvidersResponse = z.infer<
  typeof CommsProvidersResponseSchema
>
