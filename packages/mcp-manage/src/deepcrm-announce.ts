import type { PrismaClient } from '@prisma/client'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_PRODUCT_SLUG, isAdminRole, parseOrganizationId, type WsScope } from '@nessie/schemas'
import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { consumeOriginalNotificationProducer, freshTeamAuthority, readCurrentTeamDirectory,
  readCurrentTeamNotificationRecipient,
  runWithCurrentTeamNotificationRecipient, recheckCurrentTeamNotificationRecipient,
  type UoaOrgRequestDeps } from '@nessie/runtime'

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
 * - `deep_crm_tools_changed` — one bell row per same-Team registered organisation
 *   owner/admin, once per
 *   DeepCRM build (`deep-crm-tools-changed:<team>:<etag>`), when the build
 *   added tools, or moved one to explicit, that wait for an owner's grant.
 * - `deep_crm_sync_health` — one bell row per same-Team registered organisation
 *   owner/admin, once per
 *   health revision (`deep-crm-sync:<team>:<revision>`), when the person the
 *   list is kept up to date as can no longer be signed as.
 *
 * Exactly-once is the existing `user_alerts (team_id, user_id, event_key)` uniqueness,
 * never a marker of its own. Transport failures and refused alerts are logged
 * after the sync commits. A changed original Team or retired publisher source
 * is still refused; neither may authorize a replacement announcement.
 */

export const DEEP_CRM_PRODUCT_UPDATED_EVENT = 'integration.product.updated'

/** The publisher both processes hand in: the API's realtime hub or the worker's transport. */
export type DeepCrmRealtime = {
  publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown>
}

export type DeepCrmAnnounceDeps = {
  prisma: PrismaClient
  /** Absent where no realtime transport exists (a test, a worker without one). */
  realtime?: DeepCrmRealtime | null
  /** Network-only seam; roster and recipient authority always use their original live source. */
  directoryDeps?: UoaOrgRequestDeps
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
 * Tell open DeepCRM surfaces inside the original Team to read again. The
 * organisation routing hint remains inside the transport's original Team envelope.
 */
export const publishDeepCrmProductUpdated = async (
  realtime: DeepCrmRealtime | null | undefined,
  scope: TeamScope,
): Promise<void> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== scope.organizationId || original.scope.teamId !== scope.teamId) {
    throw new TeamScopeError('A DeepCRM invalidation must retain its original Team.')
  }
  if (!realtime) return
  try {
    await freshTeamAuthority()
    await realtime.publishWs(
      [{ kind: 'organization', organizationId: parseOrganizationId(scope.organizationId) }],
      { event: DEEP_CRM_PRODUCT_UPDATED_EVENT, data: { productSlug: DEEP_CRM_PRODUCT_SLUG, teamId: scope.teamId } },
    )
    await freshTeamAuthority()
  } catch (error) {
    if (error instanceof TeamScopeError) throw error
    console.error('[deep-crm] realtime refetch not published; a refresh shows the change', scope.teamId, error)
  }
}

/**
 * One bell row per same-Team registered organisation owner/admin — who grants explicit tools and
 * can press Sync as me — pointing at the team's DeepCRM enablement, which is
 * what revalidates the row on read. Returns how many rows were new.
 */
const alertDeepCrmAdministrators = async (
  deps: DeepCrmAnnounceDeps,
  scope: TeamScope,
  alert: { kind: 'deep_crm_tools_changed' | 'deep_crm_sync_health'; eventKey: string },
): Promise<number> => {
  try {
    const original = await freshTeamAuthority()
    if (original.scope.organizationId !== scope.organizationId || original.scope.teamId !== scope.teamId) {
      throw new TeamScopeError('A DeepCRM alert must retain its original Team.')
    }
    const [enablement, members] = await Promise.all([
      deps.prisma.productTeamEnablement.findUnique({
        where: { organizationId_teamId_productSlug: {
          organizationId: scope.organizationId, teamId: scope.teamId, productSlug: DEEP_CRM_PRODUCT_SLUG,
        } },
        select: { id: true },
      }),
      readCurrentTeamDirectory(deps.directoryDeps),
    ])
    await freshTeamAuthority()
    if (!enablement) return 0
    let count = 0
    for (const member of members) {
      const recipient = await readCurrentTeamNotificationRecipient(member.userId)
      if (!recipient) continue
      count += await runWithCurrentTeamNotificationRecipient(recipient, async () => {
        const current = await freshTeamAuthority()
        if (current.scope.organizationId !== scope.organizationId || current.scope.teamId !== scope.teamId
          || current.scope.principalKind !== 'user' || current.scope.principalId !== member.userId) {
          throw new TeamScopeError('The actual registered recipient changed scope.')
        }
        if (!isAdminRole(current.organizationRole)) return 0
        // Open the actual restricted transaction under the genuine recipient,
        // rather than a worker proxy that re-enters the author around SQL.
        return getPrismaClient().$transaction(async (tx) => {
          await consumeOriginalNotificationProducer()
          await recheckCurrentTeamNotificationRecipient()
          const created = await tx.userAlert.createMany({
            data: [{ eventKey: alert.eventKey, kind: alert.kind, organizationId: scope.organizationId,
              teamId: scope.teamId, productTeamEnablementId: enablement.id, userId: member.userId }],
            skipDuplicates: true,
          })
          await recheckCurrentTeamNotificationRecipient()
          return created.count
        })
      })
    }
    return count
  } catch (error) {
    // Alerting must never take down the sync it describes.
    console.error('[deep-crm] administrator alert not written', scope.teamId, alert.eventKey, error)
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
  const alerted = await alertDeepCrmAdministrators(deps, notice, { kind: 'deep_crm_tools_changed', eventKey: alertKey })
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
  const alerted = await alertDeepCrmAdministrators(deps, notice, { kind: 'deep_crm_sync_health', eventKey: alertKey })
  return { alertKey, alerted }
}
