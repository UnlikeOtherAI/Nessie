import { z } from 'zod'
import { CatalogClassificationSchema } from './catalog-content-review.js'
import { ConnectionFieldsSchema } from './connection-fields.js'

import { IntegrationPathSchema } from './integration-pages.js'
import { McpServerScopeTypeSchema } from './mcp.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * Apps catalogue — the wire contract for the consumer-facing catalogue.
 *
 * Spec: `docs/plans/2026-08-29-apps-catalogue/ux-design-catalogue.md` and
 * `…/ux-design-detail-and-connect.md`.
 *
 * The store is a presentation dimension on the existing `McpCatalogEntry`, not
 * a second table, so these records are a *projection* of that row rather than a
 * mirror of it. They deliberately carry no endpoint, transport, auth config, or
 * credential reference: `/api/v1/integrations/apps` is readable by every active member, and the
 * store's vocabulary ("app", "connected account", "capability") is the reason
 * the internal connector model must not leak through it.
 */

// ─── Link fields ────────────────────────────────────────────────────────────

/**
 * A URL a surface is allowed to render as an `href`.
 *
 * `websiteUrl` / `documentationUrl` / `repositoryUrl` reach the catalogue from
 * an untrusted upstream (the official MCP registry publishes whatever a server
 * author wrote) and land in the detail page's link list. Declared as a bare
 * `z.string()` they were stored XSS in the authenticated admin origin: a record
 * carrying `javascript:fetch('https://evil',{credentials:'include'})` becomes a
 * clickable link on `/admin/apps/:slug`. The scheme constraint is the contract, and
 * registry ingestion refuses a non-http(s) value before it is ever persisted.
 *
 * Only the scheme is judged here. A hostile *host* is a different question,
 * answered by the SSRF guard on the endpoints Nessie actually fetches — these
 * three are shown to a person, never dialled.
 */
export const isHttpUrl = (value: string): boolean => {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:'
}

/** The value when it is safe to render, otherwise nothing — never a throw. */
export const sanitizeHttpUrl = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 && isHttpUrl(trimmed) ? trimmed : null
}

export const HttpUrlSchema = z.string().refine(isHttpUrl, {
  message: 'Must be an http(s) URL',
})

export const CONNECTOR_ACCOUNT_IDS = {
  odoo: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000005',
  'google-analytics': 'b0c7e6d2-7e2a-4f1a-9c3e-000000000006',
  stripe: '85f03a95-58ce-48db-848d-c8728e24ec85',
  fermentea: 'a752c238-2e4e-4ba4-9e12-90a5e288888b',
} as const

const connectorSlugsById = new Map<string, keyof typeof CONNECTOR_ACCOUNT_IDS>(
  (Object.keys(CONNECTOR_ACCOUNT_IDS) as (keyof typeof CONNECTOR_ACCOUNT_IDS)[]).map(slug =>
    [CONNECTOR_ACCOUNT_IDS[slug], slug]),
)

export const connectorAccountSlug = (catalogId: string | undefined) =>
  catalogId === undefined ? undefined : connectorSlugsById.get(catalogId)

// ─── Categories ─────────────────────────────────────────────────────────────

/**
 * One-for-one with the Prisma `McpAppCategory` enum. The database owns the
 * *set*; this array owns its order and, with the labels below, its copy.
 */
export const APP_CATEGORIES = [
  'communication',
  'development',
  'productivity',
  'crm_sales',
  'project_management',
  'customer_support',
  'data_databases',
  'analytics',
  'finance',
  'marketing',
  'files_documents',
  'ai_search',
  'infrastructure',
  'commerce',
  'other',
] as const

export const AppCategorySchema = z.enum(APP_CATEGORIES)
export type AppCategory = z.infer<typeof AppCategorySchema>

export const APP_CATEGORY_LABELS: Record<AppCategory, string> = {
  communication: 'Communication',
  development: 'Development',
  productivity: 'Productivity',
  crm_sales: 'CRM & Sales',
  project_management: 'Project Management',
  customer_support: 'Customer Support',
  data_databases: 'Data & Databases',
  analytics: 'Analytics',
  finance: 'Finance',
  marketing: 'Marketing',
  files_documents: 'Files & Documents',
  ai_search: 'AI & Search',
  infrastructure: 'Infrastructure',
  commerce: 'Commerce',
  other: 'Other',
}

/**
 * Display order for the catalogue's category sections. Fixed rather than sorted
 * by count, so a person builds spatial memory: an app does not move down the
 * page because somebody else in the organisation installed something.
 */
export const APP_CATEGORY_ORDER: readonly AppCategory[] = APP_CATEGORIES

// ─── Provenance and trust ───────────────────────────────────────────────────

/**
 * How much the instance vouches for an app. `blocked` never reaches the store —
 * it is a moderation outcome the catalogue read filters out — but the value
 * exists so an admin surface can name the state it is applying.
 */
/** The auth a connect will need. Mirrors Prisma's `McpCatalogAuthMethod`. */
export const AppAuthMethodSchema = z.enum(['none', 'api_key', 'bearer', 'basic', 'oauth2'])
export type AppAuthMethod = z.infer<typeof AppAuthMethodSchema>

export const AppTrustLevelSchema = z.enum([
  'nessie',
  'verified',
  'community',
  'unknown',
  'blocked',
])
export type AppTrustLevel = z.infer<typeof AppTrustLevelSchema>

export const AppDistributionSchema = z.enum(['remote', 'package', 'builtin'])
export type AppDistribution = z.infer<typeof AppDistributionSchema>

/**
 * Which kind of Nessie app a catalogue row is, when it comes from Nessie's own
 * manifest (`@nessie/nessie-apps`, docs/standards/app-store.md → "Nessie's
 * apps"): an API app, a built-in, a vendor's remote MCP server Nessie
 * reviewed, a first-party connector or one of Nessie's products. Only the
 * deploy-time manifest sync writes it; null on every other row.
 */
export const NESSIE_APP_KINDS = ['api', 'builtin', 'connector', 'first_party', 'product'] as const
export const NessieAppKindSchema = z.enum(NESSIE_APP_KINDS)
export type NessieAppKind = z.infer<typeof NessieAppKindSchema>

export const AppSourceSchema = z.enum(['nessie', 'mcp_registry', 'nessie_catalog', 'custom'])
export type AppSource = z.infer<typeof AppSourceSchema>

/** Public, bounded review evidence; no server configuration or reviewer profile. */
export const AppNessieApprovalSchema = z.object({
  testedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  evidenceUrl: HttpUrlSchema,
  limitations: z.array(z.string().max(4000)).max(20),
})
export type AppNessieApproval = z.infer<typeof AppNessieApprovalSchema>

// ─── Card state ─────────────────────────────────────────────────────────────

/**
 * The one status a card shows, derived server-side so the grid, the detail
 * page, and any later surface agree without each re-deciding from raw rows.
 *
 * Precedence when several apply: `error` > `auth_expired` > `connecting` >
 * `multiple_accounts` > `connected` — the decision-relevant state wins, and the
 * detail view enumerates the accounts behind it. `connecting` also covers a
 * flow the client itself is holding open, which is why the client may raise a
 * card to it but never lower one out of it.
 *
 * `paused` and `disabled` are deliberately separate. `paused` means every
 * account this caller can see is switched off — something they did and can
 * undo, so the card says "Turned off" and still offers Manage. `disabled` is
 * an availability verdict an admin or moderator reached (locked, blocked,
 * deprecated): "Unavailable", with nothing for the person to act on. Folding
 * the two together left somebody who turned a connection off with no way back.
 */
export const AppCardStateSchema = z.enum([
  'available',
  'connecting',
  'connected',
  'multiple_accounts',
  'auth_expired',
  'error',
  'paused',
  'disabled',
  'unavailable',
])
export type AppCardState = z.infer<typeof AppCardStateSchema>

// ─── Catalogue card ─────────────────────────────────────────────────────────

export const AppSummaryRecordSchema = z.object({
  id: z.string().uuid(),
  /** Stable and immutable once assigned; the detail route's key. */
  slug: z.string().nullable(),
  name: NonEmptyStringSchema,
  displayName: NonEmptyStringSchema,
  shortDescription: z.string(),
  vendor: z.string().nullable(),
  // A Nessie-served path or nothing. The upstream `icon_url` never reaches a
  // client: rendering it would have every member's browser announce itself to
  // a third-party host the moment the store opens.
  iconUrl: z.string().nullable(),
  primaryCategory: AppCategorySchema,
  categories: z.array(AppCategorySchema),
  tags: z.array(z.string()),
  /**
   * Curated synonyms. On the wire because the server ranks by them (weight A)
   * and the client must be able to say *why* a result matched — an app that
   * surfaced for "pentest" highlights nowhere on its own card, and a result a
   * person cannot explain is one they stop trusting.
   */
  aliases: z.array(z.string()),
  trustLevel: AppTrustLevelSchema,
  nessieApproved: z.boolean().default(false),
  madeByNessie: z.boolean().default(false),
  nessieApproval: AppNessieApprovalSchema.nullable().default(null),
  classification: CatalogClassificationSchema.optional(),
  distribution: AppDistributionSchema,
  /**
   * How connecting will authenticate, so the Connect dialog can say "this opens
   * a sign-in" or "this needs a key" BEFORE the person commits — the method
   * only, never the configuration behind it.
   */
  authMethod: AppAuthMethodSchema,
  /**
   * What connecting asks for besides the credential, when the app lives at the
   * customer's own address (a Freshdesk subdomain, an Odoo server). Declared
   * by reviewed code or the signed owned catalogue; the words for each field
   * come from the admin by kind. Absent means none.
   */
  connectionFields: ConnectionFieldsSchema.optional(),
  /**
   * The fields are asked before connecting, whatever the sign-in: they build
   * the address of a remote MCP server at the customer's own address, which
   * the connection is created with. Absent, an OAuth app asks them before its
   * sign-in and a key app beside its key.
   */
  fieldsBeforeConnect: z.literal(true).optional(),
  appSource: AppSourceSchema,
  /**
   * Which kind of Nessie app the row is, when Nessie's own manifest lists it;
   * null otherwise. The trust state reads it (`appTrustState`), and a reviewed
   * connector's chip explains that Nessie checked the vendor's own listing.
   * Optional so a bundle meets an older server without failing.
   */
  nessieApp: NessieAppKindSchema.nullable().optional(),
  featured: z.boolean(),
  featuredOrder: z.number().int().nullable(),
  // Null until the app has been probed — absent capability counts are a card
  // that has not finished loading, not an app that can do nothing.
  toolCount: z.number().int().nonnegative().nullable(),
  resourceCount: z.number().int().nonnegative().nullable(),
  promptCount: z.number().int().nonnegative().nullable(),
  managedByIntegration: z.boolean(),
  locked: z.boolean(),
  // Instances this caller is entitled to see, never everything the tenant
  // holds, so the number on the card is the number the detail view lists.
  connectionCount: z.number().int().nonnegative(),
  state: AppCardStateSchema,
  /**
   * Where a built-in app connects: the Integrations page of the Nessie
   * connector it lists, as a Nessie-relative path. Null for every other app.
   * Optional so a bundle meets an older server without failing.
   */
  integrationPath: IntegrationPathSchema.nullable().optional(),
  /**
   * A built-in Google product none of whose permissions the operator has
   * approved for this installation's Google sign-in: it is not offered yet,
   * and the row says so instead of offering Connect.
   */
  operatorNotEnabled: z.literal(true).optional(),
})
export type AppSummaryRecord = z.infer<typeof AppSummaryRecordSchema>

// ─── Connected accounts ─────────────────────────────────────────────────────

export const AppConnectionStatusSchema = z.enum([
  'connecting',
  'connected',
  'expired',
  'error',
  'disabled',
])
export type AppConnectionStatus = z.infer<typeof AppConnectionStatusSchema>

export const AppCustomAudienceSchema = z.object({
  userIds: z.array(z.string().uuid()).max(100),
  projectIds: z.array(z.string().uuid()).max(100),
  allProjects: z.boolean(),
}).strict().refine(audience => audience.userIds.length + audience.projectIds.length > 0 || audience.allProjects)
export type AppCustomAudience = z.infer<typeof AppCustomAudienceSchema>

export const AppConnectionSummaryRecordSchema = z.object({
  customAudience: AppCustomAudienceSchema.optional(),
  fullToolset: z.boolean().optional(),
  // A server-derived permission, computed from the same live membership check
  // as DELETE /api/v1/integrations/app-connections/:id. A shared account is visible to everyone
  // it serves, but only its manager may remove it.
  canDisconnect: z.boolean(),
  // Reconnecting uses the credential-minting right, which is deliberately
  // narrower than the scope-management right required to change an account.
  // The server decides each control from its matching live authorization
  // predicate; a visible row is never enough authority to imply either.
  canReconnect: z.boolean(),
  canRefreshCapabilities: z.boolean(),
  id: z.string().uuid(),
  accountLabel: z.string().max(80).optional(),
  displayName: NonEmptyStringSchema,
  scopeType: McpServerScopeTypeSchema,
  scopeId: z.string().uuid(),
  status: AppConnectionStatusSchema,
  lastConnectedAt: TimestampSchema.nullable(),
  // Plain words for the person, never an upstream transport error.
  errorMessage: z.string().nullable(),
})
export type AppConnectionSummaryRecord = z.infer<
  typeof AppConnectionSummaryRecordSchema
>

// ─── Locks ──────────────────────────────────────────────────────────────────

/**
 * How far a lock reaches, which is also who may lift it. `instance`: the
 * instance administrator's lock on an app every organisation shares, reaching
 * every organisation on this Nessie. `organization`: the caller's own
 * organisation's lock, set by its owners and admins and reaching only them.
 */
export const AppLockScopeSchema = z.enum(['instance', 'organization'])
export type AppLockScope = z.infer<typeof AppLockScopeSchema>

export const AppLockRecordSchema = z.object({
  scope: AppLockScopeSchema,
  lockedAt: TimestampSchema.nullable(),
  /**
   * Who set it, by user id only; the admin names them through the people
   * read. Always null for an instance lock: its author may be a person in
   * another organisation, and the store never names one.
   */
  lockedBy: z.string().uuid().nullable(),
})
export type AppLockRecord = z.infer<typeof AppLockRecordSchema>

/** The lock fields the app page and the locked-apps list both carry. */
const AppLockStateShape = {
  /**
   * Whether this caller may lock or unlock the app for member self-service —
   * decided server-side (`catalogLockScopes`), so it is exactly
   * `lockScopes.length > 0`: nobody may for an app a product manages.
   */
  canLock: z.boolean().default(false),
  /** Every lock in force for the caller's organisation, `instance` first; empty when open. */
  locks: z.array(AppLockRecordSchema).default([]),
  /**
   * The locks this caller's control sets or lifts: `instance` for the instance
   * administrator on an app every organisation shares, `organization` for an
   * organisation owner or admin. A lock in force that is not listed here is
   * somebody else's to change.
   */
  lockScopes: z.array(AppLockScopeSchema).default([]),
}

// ─── Detail page ────────────────────────────────────────────────────────────

export const AppCapabilityToolSchema = z.object({
  name: NonEmptyStringSchema,
  description: z.string(),
})
export type AppCapabilityTool = z.infer<typeof AppCapabilityToolSchema>

export const AppCapabilitiesSchema = z.object({
  tools: z.array(AppCapabilityToolSchema),
})
export type AppCapabilities = z.infer<typeof AppCapabilitiesSchema>

export const AppAgentAccessRecordSchema = z.object({
  agentId: z.string().uuid(),
  name: NonEmptyStringSchema,
  role: z.string().nullable(),
})
export type AppAgentAccessRecord = z.infer<typeof AppAgentAccessRecordSchema>

export const AppDetailRecordSchema = AppSummaryRecordSchema.extend({
  /** Catalog admission for new accounts; existing accounts remain manageable. */
  availableForNewConnections: z.boolean().default(true),
  canCurate: z.boolean().optional(),
  /** Owner/admin decision only; the member app record never carries an endpoint. */
  canEditTransport: z.boolean(),
  longDescription: z.string().nullable(),
  // http(s) only — see `HttpUrlSchema`. These are the fields an ingested
  // registry record fills, and the detail page renders each as an `href`.
  websiteUrl: HttpUrlSchema.nullable(),
  documentationUrl: HttpUrlSchema.nullable(),
  repositoryUrl: HttpUrlSchema.nullable(),
  // What the app can do, shown before connecting as well as after — the
  // question "is this worth connecting?" is answered by the capability list.
  capabilities: AppCapabilitiesSchema,
  connections: z.array(AppConnectionSummaryRecordSchema),
  agentsWithAccess: z.array(AppAgentAccessRecordSchema),
  ...AppLockStateShape,
  /**
   * A second, non-MCP way this app is used, when it has one — decided
   * server-side from the registered adapters rather than inferred from the
   * slug, so the store reads a decision instead of re-deriving one. Today the
   * only kind is a project board source: Linear, Jira, Trello and GitHub are
   * each one app with two install modes, never two catalogue entries.
   */
  setupSurface: z
    .object({
      kind: z.literal('project_sources'),
      provider: z.enum(['jira', 'linear', 'trello', 'github']),
      label: NonEmptyStringSchema,
    })
    .nullable()
    .default(null),
})
export type AppDetailRecord = z.infer<typeof AppDetailRecordSchema>

// ─── List response ──────────────────────────────────────────────────────────

export const AppCategoryCountRecordSchema = z.object({
  category: AppCategorySchema,
  label: NonEmptyStringSchema,
  // Apps visible to this caller in the category, so a filter never leads to an
  // empty grid.
  count: z.number().int().nonnegative(),
})
export type AppCategoryCountRecord = z.infer<
  typeof AppCategoryCountRecordSchema
>

export const AppListResponseSchema = z.object({
  apps: z.array(AppSummaryRecordSchema),
  // The featured strip is its own list rather than a flag the client filters:
  // it survives a search or category filter narrowing `apps` to nothing.
  featured: z.array(AppSummaryRecordSchema),
  categories: z.array(AppCategoryCountRecordSchema),
  installedCount: z.number().int().nonnegative(),
  // Total before `query`/`category` narrowing, so the empty state can say
  // whether the store is empty or only this filter is.
  totalCount: z.number().int().nonnegative(),
})
export type AppListResponse = z.infer<typeof AppListResponseSchema>

/** One app locked for the caller's organisation, with what locks it and who may lift which. */
export const LockedAppRecordSchema = AppSummaryRecordSchema.extend(AppLockStateShape)
export type LockedAppRecord = z.infer<typeof LockedAppRecordSchema>

/**
 * `GET /api/v1/integrations/apps?locked=true`: every app the store lists that is locked for
 * the caller's organisation, by the instance administrator or by the
 * organisation itself. Whole rather than paged — the locked set is a handful
 * of decisions, not a catalogue.
 */
export const LockedAppListResponseSchema = z.object({
  apps: z.array(LockedAppRecordSchema),
})
export type LockedAppListResponse = z.infer<typeof LockedAppListResponseSchema>

/** The lock fields a surface reads, whichever record carries them. */
export type AppLockState = Pick<LockedAppRecord, 'canLock' | 'locks' | 'lockScopes'>

// ─── Registry sync ──────────────────────────────────────────────────────────

/**
 * One import attempt against the official MCP registry, as an owner sees it.
 *
 * The counts are the whole point: a run that completed with
 * `serversFailed > 0` is the *normal* outcome of one malformed upstream record
 * among thousands, and saying so is what keeps that from reading as a broken
 * import. `serversSkipped` is deliberately separate from failed — a
 * package-only server Nessie cannot install is not an error, it is a record
 * that does not apply. It carries no database column because it needs none:
 * every fetched record ends in exactly one of created / updated / skipped /
 * failed, so `deriveSkippedCount` reconstructs it from the four that are
 * stored and the two can never disagree.
 *
 * `completedAt: null` means the run is still going (or the process died
 * mid-run, which is the same thing from the outside until the next run starts).
 * Individual failure detail stays server-side; a member-facing surface never
 * needs an upstream parse error.
 */
export const AppRegistrySyncRunRecordSchema = z.object({
  id: z.string().uuid(),
  source: NonEmptyStringSchema,
  startedAt: TimestampSchema,
  completedAt: TimestampSchema.nullable(),
  serversFetched: z.number().int().nonnegative(),
  serversCreated: z.number().int().nonnegative(),
  serversUpdated: z.number().int().nonnegative(),
  serversSkipped: z.number().int().nonnegative(),
  serversFailed: z.number().int().nonnegative(),
  /** Words for the person, never an upstream stack trace. */
  error: z.string().nullable(),
})
export type AppRegistrySyncRunRecord = z.infer<
  typeof AppRegistrySyncRunRecordSchema
>

/**
 * Skipped is what is left over once every other outcome is accounted for.
 * Clamped at zero so a partially-written run (the process died between the
 * counter update and the completion write) reports an honest 0 rather than a
 * negative number no reader can interpret.
 */
export const deriveSkippedCount = (counts: {
  serversFetched: number
  serversCreated: number
  serversUpdated: number
  serversFailed: number
}): number =>
  Math.max(
    0,
    counts.serversFetched
      - counts.serversCreated
      - counts.serversUpdated
      - counts.serversFailed,
  )
