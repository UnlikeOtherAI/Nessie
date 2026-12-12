import type { ModelClient } from '@nessie/runtime'
import { type HubSpotSyncGroup, type HubSpotSyncDirection } from '@nessie/schemas'

import { syncProviders, type SyncDependencies } from './configuration.js'
import { scanSyncStep } from './preview.js'
import { assertSyncFence, claimSyncStep, resolveSyncRun } from './runs.js'
import { HubSpotSyncError } from './protocol.js'
import { auditSync, connected, runDto, withSyncLock, type SyncScope } from './scope.js'
import { transferSyncItem } from './transfer.js'

/** Every call acts as the requesting human; there is no timer or worker executor. */
export const stepSyncRun = async (
  deps: SyncDependencies,
  scope: SyncScope,
  id: string,
  model: ModelClient | null,
) => {
  const run = await resolveSyncRun(deps, scope, id)
  if (!['scanning', 'applying'].includes(run.state))
    return runDto(deps.prisma, run, scope.actor.actor.actorId)
  const token = await claimSyncStep(deps, scope, run)
  try {
    const providers = await syncProviders(deps, scope, () => assertSyncFence(deps, scope, id, token))
    if (run.state === 'scanning') await scanSyncStep(deps, scope, run, token, providers, model)
    else {
      const item = await deps.prisma.hubspotSyncItem.findFirst({
        where: { runId: id, state: 'ready' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      if (item) await transferSyncItem(deps, scope, run, item, token, providers)
      else
        await withSyncLock(deps.prisma, scope, async (tx) => {
          const remaining = await tx.hubspotSyncItem.count({
            where: { runId: id, state: { notIn: ['done', 'skipped'] } },
          })
          const state = remaining ? 'review' : 'completed'
          const updated = await tx.hubspotSyncRun.updateMany({
            where: { id, leaseToken: token, state: 'applying' },
            data: { state, errorCode: null },
          })
          if (updated.count)
            await auditSync(tx, scope, 'integration.hubspot_sync.run', id, {
              transition: state,
              done: run.done,
            })
        })
    }
  } catch (error) {
    const code = error instanceof HubSpotSyncError ? error.code : 'PROVIDER_UNAVAILABLE'
    const state = code === 'SYNC_FENCED' ? null : 'paused'
    if (state)
      await deps.prisma.$transaction(async (tx) => {
        const updated = await tx.hubspotSyncRun.updateMany({
          where: { id, leaseToken: token, state: { in: ['scanning', 'applying'] } },
          data: { state, errorCode: code },
        })
        if (updated.count)
          await auditSync(tx, scope, 'integration.hubspot_sync.run', id, { transition: 'paused', code })
      })
  } finally {
    await deps.prisma.hubspotSyncRun.updateMany({
      where: { id, leaseToken: token },
      data: { leaseToken: null, leaseUntil: null },
    })
  }
  const current = await resolveSyncRun(deps, scope, id)
  return runDto(deps.prisma, current, scope.actor.actor.actorId)
}
export const readSyncSchemas = async (deps: SyncDependencies, scope: SyncScope, group: HubSpotSyncGroup) => {
  const providers = await syncProviders(deps, scope)
  try {
    const [deepcrm, hubspot] = await Promise.all([
      providers.deepcrm.schema(group),
      providers.hubspot.schema(group),
    ])
    return { groups: [{ group, deepcrm, hubspot, errorCode: null }] }
  } catch (error) {
    return {
      groups: [
        {
          group,
          deepcrm: [],
          hubspot: [],
          errorCode: error instanceof HubSpotSyncError ? error.code : 'PROVIDER_UNAVAILABLE',
        },
      ],
    }
  }
}
export const prepareSyncFields = async (
  deps: SyncDependencies,
  scope: SyncScope,
  group: HubSpotSyncGroup,
  direction: HubSpotSyncDirection,
): Promise<void> => {
  if (direction === 'off') throw new HubSpotSyncError('SYNC_DIRECTIONS_REQUIRED')
  const providers = await syncProviders(deps, scope)
  if (direction !== 'to_hubspot' || group === 'notes' || group === 'emails')
    await providers.deepcrm.prepareReference(group)
  if (direction !== 'from_hubspot') await providers.hubspot.prepareReference(group)
  await withSyncLock(deps.prisma, scope, async (tx) => {
    await auditSync(tx, scope, 'integration.hubspot_sync.changed', connected(scope).id, {
      change: 'fields_prepared',
      group,
      direction,
    })
  })
}
