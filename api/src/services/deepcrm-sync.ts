import type { Prisma, PrismaClient } from '@prisma/client'
import { McpError } from '@nessie/mcp-client'
import {
  applyMcpRequestIdentity,
  createInstance,
  DeepCrmProjectionError,
  readDeepCrmTools,
  withInstanceMcpConnection,
  type DeepCrmFreshList,
  type DeepCrmSyncIdentity,
  type DeepCrmToolsRead,
  type ManagerFactory,
} from '@nessie/mcp-manage'
import { classifyUoaExchangeFailure, UoaDelegatedIdentityError } from '@nessie/runtime'
import {
  captureActorAuthorityReference,
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmSyncStateSchema,
  type AuthorizedActionContext,
  type DeepCrmSyncState,
} from '@nessie/schemas'

import type { DeepCrmConnection } from './comms/customer-provider-resolution.js'

/**
 * Reading DeepCRM's `tools/list`, prompts and help resources as a person, and
 * keeping a team's projection and sync state current
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md, team-enablement.md
 * → "Sync and repair"). The probe runs before any transaction, so a DeepCRM
 * that does not answer never holds a lock, and a probe that fails leaves the
 * previous projection exactly as it was.
 */

/** Why a sync could not read the list, or why it was refused. */
export type DeepCrmSyncFailureReason =
  /** The team's CRM is not DeepCRM. */
  | 'not_team_crm'
  /** The caller may not configure the team's CRM. */
  | 'forbidden'
  /** UOA refused the person the probe signs as, or the session has no UOA identity. */
  | 'sign_in_required'
  /** This Nessie holds no DeepCRM app key or UOA signer, or no published catalog entry. */
  | 'not_configured'
  /** DeepCRM, or UOA on its behalf, did not answer. */
  | 'deepcrm_unreachable'
  /** UOA or DeepCRM refused Nessie itself: an operator problem, not a person's. */
  | 'deployment_fault'
  /** The list would replace a good one with a broken one. */
  | 'malformed_list'

export class DeepCrmSyncFailure extends Error {
  override readonly name = 'DeepCrmSyncFailure'

  constructor(readonly reason: DeepCrmSyncFailureReason, message: string) {
    super(message)
  }
}

/** Failures that describe DeepCRM's health rather than the caller's standing: the only ones recorded. */
export const DEEP_CRM_HEALTH_FAILURES: ReadonlySet<DeepCrmSyncFailureReason> = new Set([
  'deepcrm_unreachable', 'deployment_fault', 'malformed_list',
])

const LIST_TIMEOUT_MS = 20_000
const GUIDE_TIMEOUT_MS = 5_000

export type DeepCrmTeamRef = { externalOrgId: string; externalTeamId: string }
export type DeepCrmProbePerson = import('@nessie/schemas').UoaSessionIdentity & { tokenVersion: number }

export type { DeepCrmFreshList }
export type DeepCrmProbe = DeepCrmToolsRead

export type DeepCrmProbeInput = {
  connection: DeepCrmConnection
  person: DeepCrmProbePerson
  team: DeepCrmTeamRef
  requestId: string
  /** The stored projection's etag: an equal answer skips the guides and the projection. */
  knownEtag?: string | null
  managerFactory?: ManagerFactory
}
export type DeepCrmProbeFn = (input: DeepCrmProbeInput) => Promise<DeepCrmProbe>

const classifyProbeFailure = (error: unknown): DeepCrmSyncFailure => {
  if (error instanceof DeepCrmSyncFailure) return error
  if (error instanceof DeepCrmProjectionError) return new DeepCrmSyncFailure('malformed_list', error.message)
  if (error instanceof UoaDelegatedIdentityError) {
    const kind = error.code === 'UOA_TOKEN_EXCHANGE_FAILED'
      ? classifyUoaExchangeFailure(error.exchangeFailure)
      : 'identity'
    if (kind === 'identity') {
      return new DeepCrmSyncFailure('sign_in_required', 'Sign in with UnlikeOtherAI again to read DeepCRM\'s tools.')
    }
    if (kind === 'transient') {
      return new DeepCrmSyncFailure('deepcrm_unreachable', 'UnlikeOtherAI did not answer for DeepCRM.')
    }
    console.error('[deep-crm] delegation exchange refused Nessie', error.message)
    return new DeepCrmSyncFailure('deployment_fault', 'UnlikeOtherAI refused this Nessie\'s DeepCRM access.')
  }
  // A bare 401/403 from DeepCRM is Nessie's app key or context: never the person's.
  if (error instanceof McpError && error.kind === 'AUTH') {
    console.error('[deep-crm] DeepCRM refused Nessie', error.message)
    return new DeepCrmSyncFailure('deployment_fault', 'DeepCRM refused this Nessie.')
  }
  return new DeepCrmSyncFailure('deepcrm_unreachable', 'DeepCRM could not be reached.')
}

/**
 * Read DeepCRM's `tools/list` — and, when it moved, its guides — as one
 * person, over one connection signed with the listing context (no tool
 * binding). A list that would not project is refused here, before anything
 * is written.
 */
export const probeDeepCrmTeam: DeepCrmProbeFn = async (input) => {
  const identity = input.connection.identity
  if (!identity) throw new DeepCrmSyncFailure('not_configured', 'DeepCRM is not set up on this Nessie.')
  try {
    const headers = await identity.listCallHeaders({
      identity: input.person,
      team: input.team,
      audience: input.connection.mcpUrl,
      requestId: input.requestId,
      actor: 'human',
    })
    const transport = applyMcpRequestIdentity({
      transport: 'http',
      url: input.connection.mcpUrl,
      headers: identity.appCredentialHeaders(),
      statelessMcp: true,
    }, headers)
    return await withInstanceMcpConnection({
      transport,
      ...(input.managerFactory ? { managerFactory: input.managerFactory } : {}),
    }, (manager, connectionId) => readDeepCrmTools(manager, connectionId, {
      knownEtag: input.knownEtag ?? null,
      listTimeoutMs: LIST_TIMEOUT_MS,
      guideTimeoutMs: GUIDE_TIMEOUT_MS,
    }))
  } catch (error) {
    throw classifyProbeFailure(error)
  }
}

/**
 * The sync identity for a person who set the team up or pressed Sync as me:
 * their subject and credential epoch, bound to the team's own UOA ids — the
 * team the six-hourly sweep's delegation is minted for.
 */
export const adoptSyncIdentity = (
  actor: AuthorizedActionContext,
  person: DeepCrmProbePerson,
  team: DeepCrmTeamRef,
  now: Date,
): DeepCrmSyncIdentity => ({
  userId: actor.actor.actorId,
  subject: person.subject,
  tokenVersion: person.tokenVersion,
  organizationId: team.externalOrgId,
  teamId: team.externalTeamId,
  capturedAt: now.toISOString(),
  authorizerOrigin: captureActorAuthorityReference(actor),
})

type TeamScope = { organizationId: string; teamId: string }
type Db = PrismaClient | Prisma.TransactionClient

const enablementKey = (scope: TeamScope) => ({
  organizationId_teamId_productSlug: { ...scope, productSlug: DEEP_CRM_PRODUCT_SLUG },
})

/** The team's managed DeepCRM instance: on the public catalog entry the product links, never a same-name one. */
export const findDeepCrmTeamInstance = (db: Db, scope: TeamScope) =>
  db.mcpServerInstance.findFirst({
    where: {
      organizationId: scope.organizationId,
      scopeType: 'team',
      scopeId: scope.teamId,
      catalogEntry: {
        name: DEEP_CRM_PRODUCT_SLUG,
        organizationId: null,
        visibility: 'public',
        integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
      },
    },
    select: { id: true },
  })

/**
 * Find or provision the team's managed instance. It carries no credential:
 * every DeepCRM call is signed by the one caller in `@nessie/runtime`, which
 * attaches Nessie's app key itself, so nothing resolves a key through the
 * instance. The transport inherits the catalog's stateless flag.
 */
export const ensureDeepCrmTeamInstance = async (
  tx: Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  scope: TeamScope,
  mcpUrl: string,
): Promise<string> => {
  const existing = await findDeepCrmTeamInstance(tx, scope)
  if (existing) return existing.id
  const catalog = await tx.mcpCatalogEntry.findFirst({
    where: {
      name: DEEP_CRM_PRODUCT_SLUG,
      organizationId: null,
      visibility: 'public',
      status: 'published',
      integratedProducts: { some: { slug: DEEP_CRM_PRODUCT_SLUG } },
    },
    select: { id: true },
  })
  if (!catalog) {
    throw new DeepCrmSyncFailure('not_configured', 'The DeepCRM catalog entry is not published on this Nessie.')
  }
  // createInstance keeps the catalog, scope, lock and SSRF checks; the cast is
  // structural, as DeepWater's provision makes it.
  const instance = await createInstance(tx as unknown as PrismaClient, actorContext, {
    catalogEntryId: catalog.id,
    managedProvision: true,
    requiresExplicitToolGrant: false,
    scopeType: 'team',
    scopeId: scope.teamId,
    transportConfig: { transport: 'http', url: mcpUrl },
  })
  return instance.id
}

type SyncState = DeepCrmSyncState['sync']

/** What the sync route needs to know before it probes: the stored projection, if any. */
export const loadDeepCrmProjectionState = async (
  prisma: PrismaClient,
  scope: TeamScope,
): Promise<{ sync: SyncState | null; projected: boolean }> => {
  const [instance, enablement] = await Promise.all([
    findDeepCrmTeamInstance(prisma, scope),
    prisma.productTeamEnablement.findUnique({ where: enablementKey(scope), select: { enabled: true, metadata: true } }),
  ])
  const parsed = DeepCrmSyncStateSchema.safeParse(enablement?.metadata)
  const sync = parsed.success ? parsed.data.sync : null
  return { sync, projected: Boolean(instance && enablement?.enabled && sync) }
}

/**
 * The whole list and its guides, whatever is stored: the enable path's read,
 * which asks with no known etag and so is always answered in full.
 */
export const readDeepCrmToolList = async (
  probe: DeepCrmProbeFn,
  input: Omit<DeepCrmProbeInput, 'knownEtag'>,
): Promise<DeepCrmFreshList> => {
  const result = await probe(input)
  if (result.unchanged) {
    throw new DeepCrmSyncFailure('malformed_list', 'DeepCRM answered a first read as unchanged.')
  }
  return result
}
