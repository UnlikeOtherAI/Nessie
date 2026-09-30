import { randomUUID } from 'node:crypto'
import { Prisma, type HubspotSyncRun } from '@prisma/client'
import { HUBSPOT_SYNC_GROUPS, HubSpotSyncConfigSchema } from '@nessie/schemas'
import { z } from 'zod'

import { stableJson } from './fields.js'
import { syncProviders, validateGroup, type SyncDependencies } from './configuration.js'
import { HUBSPOT_REFERENCE, REFERENCE_ATTRIBUTE, HubSpotSyncError, isActivity } from './protocol.js'
import { auditSync, connected, withSyncLock, type SyncScope } from './scope.js'

export const SCAN_PAGE_LIMIT = 400
export const ScanCursor = z
  .object({
    position: z.number().int().nonnegative().default(0),
    pageCursor: z.string().optional(),
    nextCursor: z.string().nullable().optional(),
    pendingIds: z.array(z.string()).max(25).default([]),
    pages: z.number().int().nonnegative().default(0),
  })
  .strict()
export const runSources = (run: HubspotSyncRun) => {
  const config = HubSpotSyncConfigSchema.parse(run.config)
  return HUBSPOT_SYNC_GROUPS.flatMap((group) => {
    const direction = config.groups[group]!.direction
    const sides =
      direction === 'both'
        ? (['hubspot', 'deepcrm'] as const)
        : direction === 'from_hubspot'
          ? (['hubspot'] as const)
          : direction === 'to_hubspot'
            ? (['deepcrm'] as const)
            : []
    return sides.map((side) => ({ group, side, fields: config.groups[group]!.fields, direction }))
  })
}
export const startSyncRun = async (deps: SyncDependencies, scope: SyncScope) => {
  const connection = connected(scope)
  const config = HubSpotSyncConfigSchema.parse(connection.config)
  const groups = HUBSPOT_SYNC_GROUPS.filter((group) => config.groups[group]!.direction !== 'off')
  if (!groups.length) throw new HubSpotSyncError('SYNC_DIRECTIONS_REQUIRED')
  const providers = await syncProviders(deps, scope)
  for (const group of groups) {
    const direction = config.groups[group]!.direction
    const [hubspot, deepcrm] = await Promise.all([
      providers.hubspot.schema(group),
      providers.deepcrm.schema(group),
    ])
    validateGroup(group, config.groups[group]!, { hubspot, deepcrm })
    if (
      direction !== 'to_hubspot' &&
      !deepcrm.some(
        (field) => field.key === (isActivity(group) ? 'external_ref' : REFERENCE_ATTRIBUTE) && field.unique,
      )
    ) {
      throw new HubSpotSyncError('SYNC_FIELDS_REQUIRED')
    }
    if (
      direction !== 'from_hubspot' &&
      ['contacts', 'companies', 'deals', 'tickets'].includes(group) &&
      !hubspot.some((field) => field.key === HUBSPOT_REFERENCE && field.unique)
    )
      throw new HubSpotSyncError('SYNC_FIELDS_REQUIRED')
    // Reading one bounded page proves this object's data scopes, including email content.
    const hubspotPage = await providers.hubspot.list(
      group,
      config.groups[group]!.fields.flatMap((field) => field.hubspot),
    )
    if (group === 'emails' && hubspotPage.records[0])
      await providers.hubspot.get(
        group,
        hubspotPage.records[0].id,
        config.groups[group]!.fields.flatMap((field) => field.hubspot),
      )
    await providers.deepcrm.list(
      group,
      config.groups[group]!.fields.map((field) => field.deepcrm),
    )
  }
  return withSyncLock(deps.prisma, scope, async (tx) => {
    if (
      !(await tx.hubspotSyncConnection.findFirst({
        where: { id: connection.id, connected: true, updatedAt: connection.updatedAt },
      }))
    )
      throw new HubSpotSyncError('CONFIGURATION_CHANGED')
    if (
      await tx.hubspotSyncRun.count({
        where: { connectionId: connection.id, state: { notIn: ['completed', 'stopped', 'failed'] } },
      })
    ) {
      throw new HubSpotSyncError('SYNC_ALREADY_ACTIVE')
    }
    if (
      await tx.hubspotSyncItem.count({
        where: { run: { connectionId: connection.id }, operation: { not: Prisma.DbNull } },
      })
    ) {
      throw new HubSpotSyncError('UNRECONCILED_DELIVERY')
    }
    const run = await tx.hubspotSyncRun.create({
      data: {
        connectionId: connection.id,
        requesterUserId: scope.actor.actor.actorId,
        portalId: connection.portalId,
        config: config as Prisma.InputJsonValue,
        cursor: ScanCursor.parse({}),
      },
    })
    await auditSync(tx, scope, 'integration.hubspot_sync.run', run.id, { transition: 'preview_started' })
    return run
  })
}
export const resolveSyncRun = async (
  deps: SyncDependencies,
  scope: SyncScope,
  id: string,
  owner = true,
): Promise<HubspotSyncRun> => {
  const connection = connected(scope)
  const run = await deps.prisma.hubspotSyncRun.findFirst({ where: { id, connectionId: connection.id } })
  if (run && run.portalId !== connection.portalId) throw new HubSpotSyncError('HUBSPOT_PORTAL_MISMATCH')
  if (!run) throw new HubSpotSyncError('SYNC_RUN_NOT_FOUND', 404)
  if (owner && run.requesterUserId !== scope.actor.actor.actorId)
    throw new HubSpotSyncError('SYNC_ADOPT_REQUIRED', 403)
  return run
}
export const transitionSyncRun = async (
  deps: SyncDependencies,
  scope: SyncScope,
  id: string,
  action: 'stop' | 'resume' | 'apply' | 'adopt',
) =>
  withSyncLock(deps.prisma, scope, async (tx) => {
    const run = await resolveSyncRun(deps, scope, id, action !== 'stop' && action !== 'adopt')
    if (
      ['completed', 'failed'].includes(run.state) ||
      (run.state === 'stopped' && !['resume', 'adopt'].includes(action))
    )
      throw new HubSpotSyncError('SYNC_RUN_FINISHED')
    const cursor = ScanCursor.parse(run.cursor)
    let state = action === 'stop' ? 'stopped' : action === 'apply' ? 'applying' : run.state
    if (action !== 'stop' && stableJson(run.config) !== stableJson(connected(scope).config))
      throw new HubSpotSyncError('CONFIGURATION_CHANGED')
    if (action !== 'stop' && run.leaseUntil && run.leaseUntil > new Date())
      throw new HubSpotSyncError('SYNC_BUSY')
    if (action === 'apply' && run.state !== 'review') throw new HubSpotSyncError('SYNC_PREVIEW_REQUIRED')
    if (
      action === 'apply' &&
      (await tx.hubspotSyncItem.count({
        where: { runId: id, state: { in: ['review', 'stale', 'unknown', 'failed'] } },
      }))
    ) {
      throw new HubSpotSyncError('SYNC_REVIEW_REQUIRED')
    }
    if (action === 'resume' || (action === 'adopt' && run.state === 'stopped')) {
      if (
        await tx.hubspotSyncRun.count({
          where: {
            connectionId: run.connectionId,
            id: { not: id },
            state: { notIn: ['completed', 'stopped', 'failed'] },
          },
        })
      ) {
        throw new HubSpotSyncError('SYNC_ALREADY_ACTIVE')
      }
      await tx.hubspotSyncItem.updateMany({
        where: { runId: id, operation: { not: Prisma.DbNull }, state: { notIn: ['done', 'skipped'] } },
        data: { state: 'unknown', errorCode: 'DELIVERY_UNKNOWN_RECONCILE_REQUIRED' },
      })
      if (action === 'resume' && !['paused', 'stopped'].includes(run.state))
        throw new HubSpotSyncError('SYNC_NOT_PAUSED')
      state = cursor.position < runSources(run).length ? 'scanning' : 'review'
    }
    if (action === 'adopt') {
      await tx.hubspotSyncItem.updateMany({
        where: {
          runId: id,
          state: { in: ['ready', 'review', 'stale', 'failed'] },
          operation: { equals: Prisma.AnyNull },
        },
        data: { state: 'review', decision: Prisma.DbNull, reason: 'adopted_run_review' },
      })
      state = cursor.position < runSources(run).length ? 'scanning' : 'review'
    }
    const updated = await tx.hubspotSyncRun.update({
      where: { id },
      data: {
        state,
        ...((action === 'resume' || action === 'adopt') && cursor.pages >= SCAN_PAGE_LIMIT
          ? { cursor: { ...cursor, pages: 0 } }
          : {}),
        ...(action === 'adopt' ? { requesterUserId: scope.actor.actor.actorId } : {}),
        errorCode: null,
        leaseToken: null,
        leaseUntil: null,
      },
    })
    await auditSync(tx, scope, 'integration.hubspot_sync.run', id, { transition: action })
    return updated
  })
export const claimSyncStep = async (
  deps: SyncDependencies,
  scope: SyncScope,
  run: HubspotSyncRun,
): Promise<string> => {
  const token = randomUUID()
  const claimed = await withSyncLock(deps.prisma, scope, (tx) =>
    tx.hubspotSyncRun.updateMany({
      where: {
        id: run.id,
        requesterUserId: scope.actor.actor.actorId,
        state: { in: ['scanning', 'applying'] },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }],
      },
      data: { leaseToken: token, leaseUntil: new Date(Date.now() + 120_000) },
    }),
  )
  if (claimed.count !== 1) throw new HubSpotSyncError('SYNC_BUSY')
  return token
}
/** A stopped, adopted or expired request can never change its journal afterwards. */
export const withSyncFence = async <T>(
  deps: SyncDependencies,
  scope: SyncScope,
  runId: string,
  token: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  withSyncLock(deps.prisma, scope, async (tx) => {
    const renewed = await tx.hubspotSyncRun.updateMany({
      where: {
        id: runId,
        leaseToken: token,
        leaseUntil: { gt: new Date() },
        state: { in: ['scanning', 'applying'] },
        requesterUserId: scope.actor.actor.actorId,
        connection: {
          connected: true,
          portalId: connected(scope).portalId,
          connectionRef: connected(scope).connectionRef,
        },
      },
      data: { leaseUntil: new Date(Date.now() + 120_000) },
    })
    if (renewed.count !== 1) throw new HubSpotSyncError('SYNC_FENCED')
    return work(tx)
  })
export const assertSyncFence = async (
  deps: SyncDependencies,
  scope: SyncScope,
  runId: string,
  token: string,
): Promise<void> => withSyncFence(deps, scope, runId, token, async () => undefined)
