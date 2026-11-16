import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot, type UoaRosterDeps } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { queueUserAlertDelivery } from '@nessie/runtime'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_PRODUCT_SLUG, parseOrganizationId, parseTeamId, type WsScope } from '@nessie/schemas'

import type { DeepCrmProjectionResult } from './deepcrm-projection.js'
import { deepCrmToolClass } from './deepcrm-tool-class.js'

/**
 * What people hear after a team's DeepCRM changed
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7,
 * team-enablement.md → "Sync and repair", capability-health-alerts.md), in one
 * place the API's authority save and sync route and the worker's six-hourly
 * sweep all call, after their transaction commits:
 *
 * - `integration.product.updated { productSlug: 'deep-crm', teamId }` —
 *   content-free, so an open Access tab or app page reads its DeepCRM again.
 * - `deep_crm_tools_changed` — one bell row per organisation owner, once per
 *   DeepCRM build (`deep-crm-tools-changed:<team>:<etag>`), when the build
 *   added tools, or moved one to explicit, that wait for an owner's grant.
 * - `deep_crm_sync_health` — one bell row per organisation owner, once per
 *   health revision (`deep-crm-sync:<team>:<revision>`), when the person the
 *   list is kept up to date as can no longer be signed as.
 *
 * Exactly-once is the existing `user_alerts (user_id, event_key)` uniqueness,
 * never a marker of its own. Nothing here throws: the change it announces has
 * committed, a missed frame costs a refresh, and an alert that failed is
 * logged rather than turning a successful sync into an error.
 */

export const DEEP_CRM_PRODUCT_UPDATED_EVENT = 'integration.product.updated'

/** The publisher both processes hand in: the API's realtime hub or the worker's transport. */
export type DeepCrmRealtime = {
  publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown>
}

export type DeepCrmAnnounceDeps = {
  prisma: PrismaClient
  sourceActor?: AuthorizedActionContext
  rosterTransport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>
  /** Absent where no realtime transport exists (a test, a worker without one). */
  realtime?: DeepCrmRealtime | null
}

type TeamScope = { organizationId: string; teamId: string }

export const deepCrmToolsChangedAlertKey = (teamId: string, toolListEtag: string): string =>
  `deep-crm-tools-changed:${teamId}:${toolListEtag}`

export const deepCrmSyncHealthAlertKey = (teamId: string, healthRevision: number): string =>
  `deep-crm-sync:${teamId}:${healthRevision}`

/**
 * The tools a projection added as explicit, or moved from standard to
 * explicit: the ones that wait for an owner. A first projection adds every
 * tool, and the person who set the team up is looking at the result, so its
 * callers pass `firstProjection` and nobody is told.
 */
export const deepCrmToolsNeedingGrant = (
  result: Pick<DeepCrmProjectionResult, 'added' | 'reclassified'>,
  descriptors: readonly McpToolDescriptor[],
): string[] => {
  const added = new Set(result.added)
  return [
    ...descriptors
      .filter((descriptor) => added.has(descriptor.name) && deepCrmToolClass(descriptor).access === 'explicit')
      .map((descriptor) => descriptor.name),
    ...result.reclassified.filter((change) => change.to === 'explicit').map((change) => change.name),
  ]
}

/**
 * Tell the team's open DeepCRM surfaces to read again, on its team lane: another
 * team never hears it (docs/standards/team-model.md). The payload names the
 * team and nothing else, and every refetch is entitlement-checked.
 */
export const publishDeepCrmProductUpdated = async (
  realtime: DeepCrmRealtime | null | undefined,
  scope: TeamScope,
): Promise<void> => {
  if (!realtime) return
  try {
    await realtime.publishWs(
      [{ kind: 'team', organizationId: parseOrganizationId(scope.organizationId), teamId: parseTeamId(scope.teamId) }],
      { event: DEEP_CRM_PRODUCT_UPDATED_EVENT, data: { productSlug: DEEP_CRM_PRODUCT_SLUG, teamId: scope.teamId } },
    )
  } catch (error) {
    console.error('[deep-crm] realtime refetch not published; a refresh shows the change', scope.teamId, error)
  }
}

/**
 * One bell row per active organisation owner — who grants explicit tools and
 * can press Sync as me — pointing at the team's DeepCRM enablement, which is
 * what revalidates the row on read. Returns how many rows were new.
 */
const alertDeepCrmOwners = async (
  deps: DeepCrmAnnounceDeps,
  scope: TeamScope,
  alert: { kind: 'deep_crm_tools_changed' | 'deep_crm_sync_health'; eventKey: string },
): Promise<number> => {
  try {
    const { prisma, sourceActor } = deps
    const organization = await prisma.organization.findUnique({ where: { id: scope.organizationId },
      select: { externalOrgId: true } })
    if (!organization) return 0
    const bound = organization.externalOrgId !== null
    if (bound && (!sourceActor || sourceActor.tenant.organizationId !== scope.organizationId
      || (sourceActor.tenant.teamId ?? sourceActor.actionContext.teamId) !== scope.teamId)) return 0
    const audience = bound ? await prepareTeamMembershipSnapshot(prisma, sourceActor!, undefined,
      deps.rosterTransport) : null
    return await prisma.$transaction(async tx => {
      const enablement = await tx.productTeamEnablement.findUnique({
        where: { organizationId_teamId_productSlug: {
          organizationId: scope.organizationId, teamId: scope.teamId, productSlug: DEEP_CRM_PRODUCT_SLUG,
        } }, select: { id: true },
      })
      const owners = audience ? (await consumeTeamMembershipSnapshot(tx, audience, scope))
        .filter(member => member.role === 'owner' || member.role === 'admin')
        : await tx.organizationMember.findMany({ where: { organizationId: scope.organizationId,
          deactivatedAt: null, role: { in: ['owner', 'admin'] }, user: { uoaSub: null },
          AND: [{ user: { teamMembers: { some: { teamId: scope.teamId } } } }] },
        select: { userId: true } })
      if (!enablement || owners.length === 0) return 0
      const created = await tx.userAlert.createManyAndReturn({
        data: owners.map(owner => ({ eventKey: alert.eventKey, kind: alert.kind,
          organizationId: scope.organizationId, productTeamEnablementId: enablement.id, userId: owner.userId })),
        skipDuplicates: true, select: { id: true },
      })
      await queueUserAlertDelivery(tx, created)
      return created.length
    })
  } catch (error) {
    // Alerting must never take down the sync it describes.
    console.error('[deep-crm] owner alert not written', scope.teamId, alert.eventKey, error)
    return 0
  }
}

export type DeepCrmToolsSyncedNotice = TeamScope & {
  toolListEtag: string | null
  /** The tools that wait for an owner (`deepCrmToolsNeedingGrant`); empty tells nobody. */
  toolsNeedingGrant: readonly string[]
  /** The sync's time: the key of a list DeepCRM sent without a build etag. */
  now: Date
}

/**
 * A projection committed: every open surface reads again and, when the build
 * brought tools that wait for an owner, the owners hear it once for that
 * build. A list without an etag is keyed by the sync's time; only a list that
 * actually added or reclassified tools reaches this far, so it still rings
 * once per change.
 */
export const announceDeepCrmToolsSynced = async (
  deps: DeepCrmAnnounceDeps,
  notice: DeepCrmToolsSyncedNotice,
): Promise<{ alertKey: string | null; alerted: number }> => {
  await publishDeepCrmProductUpdated(deps.realtime, notice)
  if (notice.toolsNeedingGrant.length === 0) return { alertKey: null, alerted: 0 }
  const alertKey = deepCrmToolsChangedAlertKey(notice.teamId, notice.toolListEtag ?? notice.now.toISOString())
  const alerted = await alertDeepCrmOwners(deps, notice, { kind: 'deep_crm_tools_changed', eventKey: alertKey })
  return { alertKey, alerted }
}

/**
 * The sync identity stopped verifying — called on the transition only, with
 * the revision it bumped to: every open surface reads again, and the owners
 * hear it once for that revision.
 */
export const announceDeepCrmNeedsReauthorization = async (
  deps: DeepCrmAnnounceDeps,
  notice: TeamScope & { healthRevision: number },
): Promise<{ alertKey: string; alerted: number }> => {
  await publishDeepCrmProductUpdated(deps.realtime, notice)
  const alertKey = deepCrmSyncHealthAlertKey(notice.teamId, notice.healthRevision)
  const alerted = await alertDeepCrmOwners(deps, notice, { kind: 'deep_crm_sync_health', eventKey: alertKey })
  return { alertKey, alerted }
}
