import { z } from 'zod'

import { AppAuthMethodSchema, AppTrustLevelSchema } from './apps.js'
import { AppTrustStateSchema } from './app-trust.js'
import { IntegrationPathSchema } from './integration-pages.js'
import { ConnectionFieldInputSchema, ConnectionFieldsSchema } from './connection-fields.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/** Content-free socket invalidation; the presenter supplies all viewer-scoped state. */
export const AppConnectionUpdatedEventSchema = z.object({ requestId: z.string().uuid() }).strict()

/**
 * The state machine for a connection a person approves from an agent-authored
 * chat card. This belongs to app setup only; executor setup has a separate
 * model and must not add states here.
 */
export const AgentAppConnectionRequestStatusSchema = z.enum([
  'offered',
  'connecting',
  'needs_secret',
  /** The app needs the person's own API client before anybody can sign in. */
  'needs_client',
  'selecting_resources',
  'awaiting_scope_upgrade',
  'awaiting_grant',
  'ready',
  'failed',
  'cancelled',
  'expired',
  'superseded',
])
export type AgentAppConnectionRequestStatus = z.infer<
  typeof AgentAppConnectionRequestStatusSchema
>

export const AgentAppConnectionBackendSchema = z.enum(['mcp', 'comms_google'])
export type AgentAppConnectionBackend = z.infer<typeof AgentAppConnectionBackendSchema>

/** The scopes an App setup card may offer; system/project scope is never inferred. */
export const AppConnectionRequestScopeTypeSchema = z.enum([
  'user',
  'organization',
  'team',
  'channel',
])
export type AppConnectionRequestScopeType = z.infer<
  typeof AppConnectionRequestScopeTypeSchema
>

/**
 * The entire durable payload stored on an assistant message. The request id is
 * an opaque pointer: mutable status, app details, account information and all
 * actions are loaded from the authenticated request presenter.
 */
export const AppSetupCardSchema = z.object({
  card: z.object({
    kind: z.literal('app_connect_request'),
    requestId: z.string().uuid(),
    schemaVersion: z.literal(1),
  }).strict(),
}).strict()
export type AppSetupCard = z.infer<typeof AppSetupCardSchema>

/** Input accepted from the model by the presentation-only request tool. */
export const AppConnectRequestToolInputSchema = z.object({
  candidateCatalogEntryIds: z.array(z.string().uuid()).min(1).max(3),
  reason: z.string().trim().min(1).max(500),
  /**
   * Park the run until the connection is usable, fails for good or expires,
   * and continue it then. Without it the card is offered and the run goes on.
   */
  wait: z.boolean().optional(),
}).strict()
export type AppConnectRequestToolInput = z.infer<typeof AppConnectRequestToolInputSchema>

/**
 * Safe App Store presentation shared by conversational search and the durable
 * consent snapshot. It intentionally excludes endpoint, transport
 * configuration, authorization links and credential information.
 */
export const AppStoreSafePresentationSchema = z.object({
  authMethod: AppAuthMethodSchema,
  capabilityCount: z.number().int().nonnegative().nullable(),
  catalogEntryId: z.string().uuid(),
  displayName: NonEmptyStringSchema,
  iconUrl: z.string().nullable(),
  shortDescription: z.string(),
  trustLevel: AppTrustLevelSchema,
}).strict()
export type AppStoreSafePresentation = z.infer<typeof AppStoreSafePresentationSchema>

/**
 * Server-derived candidate presentation for a first-party App setup card. The
 * presenter computes `trust` live from the current catalogue row, with the same
 * `appTrustState` the Apps page uses; the durable consent snapshot never holds it.
 */
export const AppSetupCardCandidateSchema = AppStoreSafePresentationSchema.extend({
  trust: AppTrustStateSchema,
  /**
   * A built-in app connects on its Integrations page rather than through a
   * sign-in this card starts; this is that page, Nessie-relative. Absent for
   * every other app, and ignored by a bundle older than the field.
   */
  integrationPath: IntegrationPathSchema.optional(),
  /** The app's declared connection fields, which the card asks for beside its credential. Absent means none. */
  connectionFields: ConnectionFieldsSchema.optional(),
  /** The fields build the address the connection is created with, so the card asks them before connecting. */
  fieldsBeforeConnect: z.literal(true).optional(),
}).strict()
export type AppSetupCardCandidate = z.infer<typeof AppSetupCardCandidateSchema>

/** Read-only catalogue search accepted from a model. */
export const AppSearchToolInputSchema = z.object({
  query: z.string().trim().min(1).max(500),
  limit: z.number().int().min(1).max(10).optional(),
  /** The agent found no supported app that fits: check the wider, unreviewed catalogue. */
  includeUnreviewed: z.boolean().optional(),
}).strict()
export type AppSearchToolInput = z.infer<typeof AppSearchToolInputSchema>

/**
 * Why `app_search` may offer an app, first match wins: the person already has
 * it connected, Nessie made or reviewed it, Nessie curated the service's own
 * app into its catalogue, it is the organisation's own, or none of those and a
 * helper confirmed its maker publishes it.
 */
export const AppSearchSupportSchema = z.enum([
  'connected',
  'nessie_made',
  'nessie_reviewed',
  'nessie_curated',
  'organisation',
  'not_reviewed',
])
export type AppSearchSupport = z.infer<typeof AppSearchSupportSchema>

/** One app as the agent sees it: the safe presentation, with `support` in place of the raw trust level. */
export const AppSearchResultSchema = AppStoreSafePresentationSchema.omit({ trustLevel: true }).extend({
  support: AppSearchSupportSchema,
}).strict()
export type AppSearchResult = z.infer<typeof AppSearchResultSchema>

export const AppSearchToolOutputSchema = z.object({
  apps: z.array(AppSearchResultSchema).max(10),
  /** Server-written guidance on what this result is and what to do next. */
  note: z.string(),
}).strict()
export type AppSearchToolOutput = z.infer<typeof AppSearchToolOutputSchema>

/** The model needs only confirmation that its request card was offered. */
export const AppConnectRequestToolOutputSchema = z.object({
  status: z.literal('offered'),
  /** Server-written guidance, when the offer did not do what the agent asked (a built-in never waits). */
  note: z.string().optional(),
}).strict()
export type AppConnectRequestToolOutput = z.infer<typeof AppConnectRequestToolOutputSchema>

/** One authenticated click selects a server-recorded candidate to connect. */
export const BeginAppConnectionRequestSchema = z.object({
  catalogEntryId: z.string().uuid(),
  /** Values for an OAuth app's declared connection fields: where its sign-in happens. */
  connectionFields: ConnectionFieldInputSchema.optional(),
}).strict()
export type BeginAppConnectionRequest = z.infer<typeof BeginAppConnectionRequestSchema>

/**
 * Deliberately immediate-only response to Begin. An authorization URL is never
 * stored in message metadata, a card cache, or the durable request itself.
 */
export const BeginAppConnectionRequestResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('connected') }).strict(),
  z.object({ authorizationUrl: z.string().url(), status: z.literal('authorize') }).strict(),
  z.object({ status: z.literal('needs_secret') }).strict(),
  z.object({ status: z.literal('needs_client') }).strict(),
])
export type BeginAppConnectionRequestResponse = z.infer<
  typeof BeginAppConnectionRequestResponseSchema
>

/**
 * Immutable, server-authored state captured at offer time. It deliberately
 * contains no model reason, URL, account, instance, or credential value.
 */
export const AppConnectionRequestConsentSnapshotSchema = z.object({
  agent: z.object({
    id: z.string().uuid(),
    name: NonEmptyStringSchema,
  }).strict(),
  candidates: z.array(AppStoreSafePresentationSchema).min(1).max(3),
  scope: z.object({
    label: NonEmptyStringSchema,
    scopeId: z.string().uuid(),
    scopeType: z.literal('user'),
  }).strict(),
}).strict()
export type AppConnectionRequestConsentSnapshot = z.infer<
  typeof AppConnectionRequestConsentSnapshotSchema
>

export const AppSetupCardScopeSchema = z.object({
  label: NonEmptyStringSchema,
  scopeType: AppConnectionRequestScopeTypeSchema,
}).strict()
export type AppSetupCardScope = z.infer<typeof AppSetupCardScopeSchema>

/**
 * Viewer-scoped state for rendering the card. This is not message metadata:
 * only the target user receives actionable controls. The schema purposefully
 * has no authorization URL, backing instance id, account identity or secret.
 */
export const AppSetupCardPresenterSchema = z.object({
  action: z.enum(['begin', 'reconnect', 'resume', 'none']),
  agent: z.object({
    id: z.string().uuid(),
    name: NonEmptyStringSchema,
  }).strict(),
  candidates: z.array(AppSetupCardCandidateSchema).min(1).max(3),
  detail: z.string().max(500).nullable(),
  expiresAt: TimestampSchema,
  failureCode: z.string().max(100).nullable(),
  /**
   * The redirect URI the person registers in their own API app. Present while
   * the request needs a client, and after a redirect mismatch.
   */
  redirectUri: z.string().url().nullable().optional(),
  /**
   * The app signs in with a service account (the client-credentials grant):
   * the client the person enters is its id and secret, with no redirect URI.
   */
  serviceAccount: z.literal(true).optional(),
  /**
   * What the person chooses between while the request is
   * `selecting_resources` — a Xero connection that authorised several
   * organisations. Labels only; an id is opaque.
   */
  resources: z.array(z.object({
    id: z.string().min(1).max(200),
    label: NonEmptyStringSchema,
  }).strict()).max(50).optional(),
  recovery: z.object({
    failedAt: TimestampSchema,
    pausedRoutineCount: z.number().int().nonnegative(),
    resumedAt: TimestampSchema.nullable(),
  }).strict().optional(),
  requestId: z.string().uuid(),
  scope: AppSetupCardScopeSchema.nullable(),
  selectedCatalogEntryId: z.string().uuid().nullable(),
  status: AgentAppConnectionRequestStatusSchema,
}).strict()
export type AppSetupCardPresenter = z.infer<typeof AppSetupCardPresenterSchema>

/** Plaintext goes only from the masked browser form to the encrypted secret store. */
export const AppConnectionRequestSecretSchema = z.object({
  secret: z.string().trim().min(1).max(8192),
  /** Values for the app's declared connection fields, sealed with the secret. */
  connectionFields: ConnectionFieldInputSchema.optional(),
}).strict()

/**
 * A person's own API client for an app that needs one
 * (`POST /api/v1/integrations/agent-app-connection-requests/:id/client`). The secret goes
 * from the masked form to the sealed store and nowhere else; the answer is
 * the same shape Begin gives, because saving the client starts the sign-in.
 */
export const AppConnectionRequestClientSchema = z.object({
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().trim().min(1).max(8192),
  /**
   * Where the client was made, for an app at the customer's own address: a
   * client registered in one Zendesk account signs in only there, so it is
   * sealed with that account's connection fields.
   */
  connectionFields: ConnectionFieldInputSchema.optional(),
}).strict()
export type AppConnectionRequestClient = z.infer<typeof AppConnectionRequestClientSchema>

/** `POST /api/v1/integrations/agent-app-connection-requests/:id/resource`: the organisation chosen. */
export const AppConnectionRequestResourceSchema = z.object({
  resourceId: z.string().min(1).max(200),
}).strict()
export type AppConnectionRequestResource = z.infer<typeof AppConnectionRequestResourceSchema>

/**
 * Why a sign-in failed, when the reason is one a person can fix. The card
 * words each and offers the action that fixes it; any other failure keeps its
 * raw code in the details fold.
 */
export const APP_CONNECTION_FAILURE_CODES = [
  /** The provider did not accept the client id and secret. */
  'oauth_invalid_client',
  /** The redirect URI registered in the person's app does not match. */
  'oauth_redirect_mismatch',
  /** The person cancelled at the provider. */
  'oauth_access_denied',
  /** The sign-in succeeded and no organisation was authorised. */
  'oauth_no_organisation',
  /** The token was stored, but the app rejected the subsequent MCP probe. */
  'oauth_probe_failed',
] as const
export type AppConnectionFailureCode = (typeof APP_CONNECTION_FAILURE_CODES)[number]

export const isAppConnectionFailureCode = (value: string | null | undefined): value is AppConnectionFailureCode =>
  (APP_CONNECTION_FAILURE_CODES as readonly string[]).includes(value ?? '')
export const AppConnectionRecoveryResultSchema = z.object({ resumedCount: z.number().int().nonnegative() }).strict()
