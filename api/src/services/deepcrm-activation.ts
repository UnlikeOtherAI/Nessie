import type { Prisma, PrismaClient } from '@prisma/client'
import {
  projectDeepCrmTeamTools,
  runWithProductTransitionLock,
  type DeepCrmProjectionResult,
  type DeepCrmSyncIdentity,
} from '@nessie/mcp-manage'
import { DEEP_CRM_PRODUCT_SLUG, type AuditAction, type AuthorizedActionContext } from '@nessie/schemas'
import { pruneAgentToolPolicyKeys } from '@nessie/team-admin'

import {
  drainTerminalizedRun,
  expirePendingDeepCrmApprovalsForTeam,
  type TerminalizedApprovalRun,
} from './approval-resume.js'
import { emitAuditEvent } from './audit.js'
import type { DeepCrmConnection } from './comms/customer-provider-resolution.js'
import { canConfigureTeamCrm, deepCrmSessionPerson } from './deepcrm-readiness.js'
import {
  adoptSyncIdentity,
  DeepCrmSyncFailure,
  ensureDeepCrmTeamInstance,
  findDeepCrmTeamInstance,
  loadDeepCrmProjectionState,
  probeDeepCrmTeam,
  recordDeepCrmSyncFailure,
  touchDeepCrmSyncState,
  type DeepCrmFreshList,
  type DeepCrmProbeFn,
} from './deepcrm-sync.js'

/**
 * DeepCRM's agent tools for one team: on when the team's CRM is DeepCRM, off
 * when it is not (docs/plans/2026-09-28-deepcrm-agent-tools/team-enablement.md).
 * The Clients CRM authority save is the one switch; `enableDeepCrmForTeam` and
 * `disableDeepCrmForTeam` run inside its transaction, and the sync route
 * (Refresh, Sync as me) re-projects without touching the authority.
 */

type TeamScope = { organizationId: string; teamId: string }

const productLock = (scope: TeamScope) => ({ ...scope, productSlug: DEEP_CRM_PRODUCT_SLUG })

/**
 * Provision the team's managed instance if it has none, project the list the
 * caller already read, and switch the team on — under the product's lock, in
 * the caller's transaction.
 */
const projectDeepCrmForTeam = (
  tx: Prisma.TransactionClient,
  input: {
    actorContext: AuthorizedActionContext
    scope: TeamScope
    mcpUrl: string
    list: DeepCrmFreshList
    syncIdentity?: DeepCrmSyncIdentity
    now: Date
  },
): Promise<DeepCrmProjectionResult> =>
  runWithProductTransitionLock(tx, productLock(input.scope), async (lockTx) => {
    const instanceId = await ensureDeepCrmTeamInstance(lockTx, input.actorContext, input.scope, input.mcpUrl)
    const result = await projectDeepCrmTeamTools(lockTx, {
      ...input.scope,
      instanceId,
      descriptors: input.list.descriptors,
      toolListEtag: input.list.toolListEtag,
      guides: input.list.guides,
      ...(input.syncIdentity ? { syncIdentity: input.syncIdentity } : {}),
      now: input.now,
    })
    // A team whose CRM is DeepCRM is on — also when it comes back after HubSpot.
    await lockTx.productTeamEnablement.update({
      where: { organizationId_teamId_productSlug: productLock(input.scope) },
      data: {
        enabled: true,
        ...(input.syncIdentity ? { configuredByUserId: input.syncIdentity.userId } : {}),
      },
    })
    return result
  })

/**
 * The authority save chose DeepCRM: the saving person's probe is projected,
 * and they become the sync identity. Runs inside the save's transaction, so
 * the authority and the tools commit together or not at all.
 */
export const enableDeepCrmForTeam = (
  tx: Prisma.TransactionClient,
  input: {
    actorContext: AuthorizedActionContext
    scope: TeamScope
    mcpUrl: string
    list: DeepCrmFreshList
    syncIdentity: DeepCrmSyncIdentity
    now: Date
  },
): Promise<DeepCrmProjectionResult> => projectDeepCrmForTeam(tx, input)

export type DeepCrmDisableResult = {
  instanceId: string | null
  removedTools: number
  /** Parked runs closed with `team_off`; drain them after the save commits. */
  closedRuns: TerminalizedApprovalRun[]
}

/**
 * The team's CRM moved away from DeepCRM: its instance and rows go (grants
 * cascade; every agent's policy keys for them are swept), every pending
 * DeepCRM card closes as `team_off`, and the team is switched off. DeepCRM's
 * tenant data stays, so choosing DeepCRM again reconnects to the same tenant.
 */
export const disableDeepCrmForTeam = (
  tx: Prisma.TransactionClient,
  scope: TeamScope,
): Promise<DeepCrmDisableResult> =>
  runWithProductTransitionLock(tx, productLock(scope), async (lockTx) => {
    const instance = await findDeepCrmTeamInstance(lockTx, scope)
    let removedTools = 0
    if (instance) {
      const rows = await lockTx.toolRegistryEntry.findMany({
        where: { mcpInstanceId: instance.id },
        select: { id: true },
      })
      await pruneAgentToolPolicyKeys(lockTx, rows.map((row) => row.id))
      removedTools = (await lockTx.toolRegistryEntry.deleteMany({ where: { mcpInstanceId: instance.id } })).count
      await lockTx.mcpServerInstance.delete({ where: { id: instance.id } })
    }
    await lockTx.productTeamEnablement.updateMany({ where: productLock(scope), data: { enabled: false } })
    const closedRuns = await expirePendingDeepCrmApprovalsForTeam(lockTx, scope)
    return { instanceId: instance?.id ?? null, removedTools, closedRuns }
  })

/** After a disable commits: the closed runs' threads take their next message. */
export const drainDeepCrmClosedRuns = async (
  prisma: PrismaClient,
  result: DeepCrmDisableResult,
): Promise<void> => {
  for (const run of result.closedRuns) await drainTerminalizedRun(prisma, run)
}

/** One audit entry per DeepCRM transition: the team, the counts and names, never a schema. */
export const auditDeepCrm = (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  action: Extract<AuditAction, `integration.deepcrm.${string}`>,
  teamId: string,
  metadata: Record<string, unknown>,
): Promise<void> =>
  emitAuditEvent(prisma, {
    actorContext,
    action,
    resourceType: 'integrated_product',
    resourceId: DEEP_CRM_PRODUCT_SLUG,
    outcome: 'success',
    metadata: { teamId, ...metadata },
  })

/** The names a projection moved, for its audit entry. */
export const projectionAuditMetadata = (result: DeepCrmProjectionResult): Record<string, unknown> => ({
  toolCount: result.toolCount,
  explicitCount: result.explicitCount,
  added: result.added,
  changed: result.changed,
  reclassified: result.reclassified,
  removed: result.removed,
  regranted: result.regranted.map((entry) => ({ name: entry.name, agents: entry.agentIds.length })),
})

export type DeepCrmSyncOutcome = {
  /** Null when DeepCRM answered with the etag the projection already had. */
  projection: DeepCrmProjectionResult | null
  toolListEtag: string | null
}

/**
 * `POST /api/integrations/products/deep-crm/sync`: Refresh probes as the
 * caller and keeps the sync identity; Sync as me (`adoptIdentity`) makes the
 * caller the sync identity. A team with no projection yet — it chose DeepCRM
 * before agent tools existed — is provisioned here, and its first sync always
 * adopts the caller, because a projection cannot exist without a sync identity.
 */
export const syncDeepCrmTeam = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    teamId: string
    adoptIdentity: boolean
    connection: DeepCrmConnection
    requestId: string
    probe?: DeepCrmProbeFn
    now?: Date
  },
): Promise<DeepCrmSyncOutcome> => {
  const { actorContext, connection } = input
  const scope = { organizationId: actorContext.tenant.organizationId, teamId: input.teamId }
  const [team, authority] = await Promise.all([
    prisma.team.findFirst({
      where: { id: input.teamId, project: { organizationId: scope.organizationId } },
      select: { externalOrgId: true, externalTeamId: true },
    }),
    prisma.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: scope },
      select: { provider: true },
    }),
  ])
  if (!team?.externalOrgId || !team.externalTeamId || authority?.provider !== 'deepcrm') {
    throw new DeepCrmSyncFailure('not_team_crm', 'This team\'s CRM is not DeepCRM.')
  }
  if (!canConfigureTeamCrm(actorContext, team.externalTeamId)) {
    throw new DeepCrmSyncFailure('forbidden', 'Refreshing DeepCRM\'s tools needs a team owner or admin.')
  }
  if (!connection.identity) throw new DeepCrmSyncFailure('not_configured', 'DeepCRM is not set up on this Nessie.')
  const person = deepCrmSessionPerson(actorContext, team)
  if (!person) {
    throw new DeepCrmSyncFailure('sign_in_required', 'Sign in with UnlikeOtherAI in this team to read DeepCRM\'s tools.')
  }
  const teamRef = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  const now = input.now ?? new Date()
  const stored = await loadDeepCrmProjectionState(prisma, scope)
  const syncIdentity = input.adoptIdentity || !stored.sync
    ? adoptSyncIdentity(actorContext, person, teamRef, now)
    : undefined

  let list
  try {
    list = await (input.probe ?? probeDeepCrmTeam)({
      connection,
      person,
      team: teamRef,
      requestId: input.requestId,
      ...(stored.projected ? { knownEtag: stored.sync?.toolListEtag ?? null } : {}),
    })
  } catch (error) {
    if (error instanceof DeepCrmSyncFailure) await recordDeepCrmSyncFailure(prisma, scope, error.reason, now)
    throw error
  }
  if (list.unchanged) {
    await touchDeepCrmSyncState(prisma, scope, { now, ...(syncIdentity ? { syncIdentity } : {}) })
    return { projection: null, toolListEtag: list.toolListEtag }
  }
  const fresh = list
  const projection = await prisma.$transaction((tx) => projectDeepCrmForTeam(tx, {
    actorContext, scope, mcpUrl: connection.mcpUrl, list: fresh, now,
    ...(syncIdentity ? { syncIdentity } : {}),
  }), { timeout: 30_000 })
  await auditDeepCrm(prisma, actorContext, 'integration.deepcrm.tools_synced', input.teamId, {
    adoptedIdentity: Boolean(syncIdentity),
    ...projectionAuditMetadata(projection),
  })
  return { projection, toolListEtag: fresh.toolListEtag }
}
