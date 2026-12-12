import { Prisma, type HubspotSyncItem, type HubspotSyncRun } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  HubSpotSyncConfigSchema,
  HubSpotSyncDecisionSchema,
  HubSpotSyncItemsSchema,
  type HubSpotSyncDecision,
  type HubSpotSyncGroup,
  type HubSpotSyncSide,
} from '@nessie/schemas'
import type { ModelClient } from '@nessie/runtime'

import { syncProviders, type SyncDependencies } from './configuration.js'
import { planFields } from './fields.js'
import { readPreviewRecord } from './record-read.js'
import { withCompanyContext } from './company-context.js'
import { findSyncCandidates } from './matching.js'
import {
  HubSpotSyncError,
  exposedRecord,
  otherSide,
  isActivity,
  REFERENCE_ATTRIBUTE,
  type SyncProvider,
  type SyncRecord,
} from './protocol.js'
import { SCAN_PAGE_LIMIT, ScanCursor, assertSyncFence, resolveSyncRun, runSources } from './runs.js'
import { auditSync, connected, withSyncLock, type SyncScope } from './scope.js'

export const providerFields = (
  run: HubspotSyncRun,
  group: HubSpotSyncGroup,
  side: HubSpotSyncSide,
): string[] => {
  const config = HubSpotSyncConfigSchema.parse(run.config).groups[group]!
  return config.fields.flatMap((field) => (side === 'hubspot' ? field.hubspot : [field.deepcrm]))
}
export type HubspotSyncLinkRecord = {
  id: string
  connectionId: string
  objectGroup: string
  hubspotId: string
  deepcrmId: string
  baseline: Prisma.JsonValue
  updatedAt: Date
}

export const hubspotSyncLinkScopeId = (connectionId: string, objectGroup: string): string =>
  `${connectionId}:${objectGroup}`

export const parseHubspotSyncLink = (row: {
  id: string | null
  scopeId: string
  operationKey: string
  inputHash: string | null
  payload: unknown
  updatedAt: Date
}): HubspotSyncLinkRecord => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  const sep = row.scopeId.indexOf(':')
  const scopeConnId = sep >= 0 ? row.scopeId.slice(0, sep) : row.scopeId
  const scopeGroup = sep >= 0 ? row.scopeId.slice(sep + 1) : ''
  return {
    id: row.id ?? '',
    connectionId: typeof p.connectionId === 'string' ? p.connectionId : scopeConnId,
    objectGroup: typeof p.objectGroup === 'string' ? p.objectGroup : scopeGroup,
    hubspotId: row.operationKey,
    deepcrmId: row.inputHash ?? '',
    baseline: (p.baseline ?? null) as Prisma.JsonValue,
    updatedAt: row.updatedAt,
  }
}

export const pairFor = async (
  deps: SyncDependencies,
  scope: SyncScope,
  group: HubSpotSyncGroup,
  side: HubSpotSyncSide,
  id: string,
): Promise<HubspotSyncLinkRecord | null> => {
  const scopeId = hubspotSyncLinkScopeId(connected(scope).id, group)
  const row = await deps.prisma.operationReceipt.findFirst({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.HUBSPOT_SYNC_LINK,
      scopeId,
      ...(side === 'hubspot' ? { operationKey: id } : { inputHash: id }),
    },
  })
  return row ? parseHubspotSyncLink(row) : null
}
export const counterpart = (pair: { hubspotId: string; deepcrmId: string }, side: HubSpotSyncSide): string =>
  side === 'hubspot' ? pair.deepcrmId : pair.hubspotId

export const scanSyncStep = async (
  deps: SyncDependencies,
  scope: SyncScope,
  run: HubspotSyncRun,
  token: string,
  providers: Record<HubSpotSyncSide, SyncProvider>,
  model: ModelClient | null,
): Promise<void> => {
  const cursor = ScanCursor.parse(run.cursor)
  const sources = runSources(run)
  const source = sources[cursor.position]
  if (!source) {
    await deps.prisma.hubspotSyncRun.updateMany({
      where: { id: run.id, leaseToken: token, state: 'scanning' },
      data: { state: 'review' },
    })
    return
  }
  if (!cursor.pendingIds.length) {
    if (cursor.pages >= SCAN_PAGE_LIMIT) throw new HubSpotSyncError('SCAN_INCOMPLETE')
    const page = await providers[source.side].list(
      source.group,
      providerFields(run, source.group, source.side),
      cursor.pageCursor,
    )
    await assertSyncFence(deps, scope, run.id, token)
    cursor.pendingIds = page.records.map((record) => record.id)
    cursor.nextCursor = page.nextCursor
    cursor.pages += 1
    if (!cursor.pendingIds.length) {
      if (page.nextCursor) cursor.pageCursor = page.nextCursor
      else {
        cursor.position += 1
        cursor.pages = 0
        delete cursor.pageCursor
        delete cursor.nextCursor
      }
    }
    await deps.prisma.hubspotSyncRun.updateMany({
      where: { id: run.id, leaseToken: token, state: 'scanning' },
      data: { cursor: cursor as Prisma.InputJsonValue },
    })
    return
  }
  const id = cursor.pendingIds[0]!
  const read = await readPreviewRecord(
    providers[source.side],
    source.group,
    id,
    providerFields(run, source.group, source.side),
  )
  const record = read.record
  const pair = await pairFor(deps, scope, source.group, source.side, id)
  const destinationSide = otherSide(source.side)
  const duplicate =
    pair &&
    (await deps.prisma.hubspotSyncItem.findFirst({
      where: {
        runId: run.id,
        objectGroup: source.group,
        sourceSide: destinationSide,
        sourceId: counterpart(pair, source.side),
        targetId: id,
      },
    }))
  if (!duplicate) {
    let target: SyncRecord | null = null
    let candidateIds: string[] = []
    let reason = 'source_unavailable'
    let state = 'review'
    let errorCode: string | null = read.errorCode ?? (record ? null : 'SOURCE_RECORD_UNAVAILABLE')
    if (record) {
      if (pair) {
        target = await providers[destinationSide].get(
          source.group,
          counterpart(pair, source.side),
          providerFields(run, source.group, destinationSide),
        )
        if (target) {
          try {
            const [hubspot, deepcrm] = await Promise.all([
              providers.hubspot.schema(source.group),
              providers.deepcrm.schema(source.group),
            ])
            const plan = planFields({
              fields: source.fields,
              direction: source.direction as 'both' | 'to_hubspot' | 'from_hubspot',
              records: { [source.side]: record, [destinationSide]: target } as Record<
                HubSpotSyncSide,
                SyncRecord
              >,
              schemas: { hubspot, deepcrm },
              ring: deps.encryptionKeyRing,
              scope: `${connected(scope).id}:${source.group}:${pair.id}`,
              baseline: pair.baseline,
            })
            state = plan.conflicts.length ? 'review' : 'ready'
            reason = plan.conflicts.length ? 'field_conflict' : 'paired_records'
          } catch (error) {
            if (!(error instanceof HubSpotSyncError)) throw error
            reason = 'field_review'
            errorCode = error.code
          }
        } else {
          reason = 'paired_record_unavailable'
          errorCode = 'TARGET_RECORD_UNAVAILABLE'
        }
      } else {
        const [hubspot, deepcrm] = await Promise.all([
          providers.hubspot.schema(source.group),
          providers.deepcrm.schema(source.group),
        ])
        const reference = `hubspot:${connected(scope).portalId}:${source.group}:${record.id}`
        const history = !['contacts', 'companies', 'deals', 'tickets'].includes(source.group)
        const found = history
          ? source.side === 'hubspot'
            ? {
                candidates: (
                  await providers.deepcrm.find(
                    source.group,
                    isActivity(source.group) ? 'external_ref' : REFERENCE_ATTRIBUTE,
                    reference,
                    providerFields(run, source.group, 'deepcrm'),
                  )
                ).records,
                reason: 'history_review',
              }
            : { candidates: [], reason: 'history_review' }
          : await findSyncCandidates({
              group: source.group,
              source: record,
              fields: source.fields,
              sourceProvider: providers[source.side],
              destination: providers[destinationSide],
              schemas: { hubspot, deepcrm },
              scope,
              model,
            })
        candidateIds = found.candidates.map((candidate) => candidate.id)
        reason = found.reason
      }
    }
    await assertSyncFence(deps, scope, run.id, token)
    await deps.prisma.hubspotSyncItem.createMany({
      skipDuplicates: true,
      data: [
        {
          runId: run.id,
          objectGroup: source.group,
          sourceSide: source.side,
          sourceId: id,
          sourceStamp: record?.stamp ?? '',
          targetId: target?.id ?? (pair ? counterpart(pair, source.side) : null),
          targetStamp: target?.stamp,
          candidateIds,
          state,
          reason,
          errorCode,
          ...(state === 'ready' && target
            ? {
                decision: {
                  action: 'link',
                  targetId: target.id,
                  fields: {},
                  sourceStamp: record!.stamp,
                  targetStamp: target.stamp,
                },
              }
            : {}),
        },
      ],
    })
  }
  cursor.pendingIds.shift()
  if (!cursor.pendingIds.length) {
    if (cursor.nextCursor) cursor.pageCursor = cursor.nextCursor
    else {
      cursor.position += 1
      cursor.pages = 0
      delete cursor.pageCursor
    }
    delete cursor.nextCursor
  }
  await deps.prisma.hubspotSyncRun.updateMany({
    where: { id: run.id, leaseToken: token, state: 'scanning' },
    data: { cursor: cursor as Prisma.InputJsonValue, scanned: { increment: 1 } },
  })
}

export const readSyncItem = async (
  deps: SyncDependencies,
  scope: SyncScope,
  run: HubspotSyncRun,
  item: HubspotSyncItem,
  providers: Record<HubSpotSyncSide, SyncProvider>,
) => {
  const group = item.objectGroup as HubSpotSyncGroup
  const sourceSide = item.sourceSide as HubSpotSyncSide
  const destination = otherSide(sourceSide)
  const sourceRead = await readPreviewRecord(
    providers[sourceSide],
    group,
    item.sourceId,
    providerFields(run, group, sourceSide),
  )
  const targetRead = item.targetId
    ? await readPreviewRecord(
        providers[destination],
        group,
        item.targetId,
        providerFields(run, group, destination),
      )
    : { record: null, errorCode: null }
  let source = sourceRead.record
  let target = targetRead.record
  const candidates: SyncRecord[] = []
  for (const id of item.candidateIds) {
    const candidate = await readPreviewRecord(
      providers[destination],
      group,
      id,
      providerFields(run, group, destination),
    )
    if (candidate.record)
      candidates.push(await withCompanyContext(candidate.record, group, providers[destination]))
  }
  if (source) source = await withCompanyContext(source, group, providers[sourceSide])
  if (target) target = await withCompanyContext(target, group, providers[destination])
  let conflictFields: string[] = []
  let errorCode = sourceRead.errorCode ?? targetRead.errorCode ?? item.errorCode
  if (source && target) {
    try {
      const config = HubSpotSyncConfigSchema.parse(run.config).groups[group]!
      const [hubspot, deepcrm] = await Promise.all([
        providers.hubspot.schema(group),
        providers.deepcrm.schema(group),
      ])
      const pair = await pairFor(deps, scope, group, sourceSide, source.id)
      conflictFields = planFields({
        fields: config.fields,
        direction: config.direction as 'both' | 'to_hubspot' | 'from_hubspot',
        records: { [sourceSide]: source, [destination]: target } as Record<HubSpotSyncSide, SyncRecord>,
        schemas: { hubspot, deepcrm },
        ring: deps.encryptionKeyRing,
        scope: `${connected(scope).id}:${group}:${pair?.id ?? item.id}`,
        baseline: pair?.baseline,
      }).conflicts
    } catch (error) {
      if (!(error instanceof HubSpotSyncError)) throw error
      errorCode = error.code
    }
  }
  const stale = source?.stamp !== item.sourceStamp || (target && target.stamp !== item.targetStamp)
  return {
    id: item.id,
    group,
    sourceSide,
    state: stale && ['ready', 'review'].includes(item.state) ? 'stale' : item.state,
    source: source ? exposedRecord(source) : null,
    target: target ? exposedRecord(target) : null,
    candidates: candidates.map(exposedRecord),
    reason: item.reason,
    conflictFields,
    errorCode,
  }
}
export const listSyncItems = async (
  deps: SyncDependencies,
  scope: SyncScope,
  runId: string,
  cursor?: string,
  limit = 10,
) => {
  const pageSize = Math.min(100, Math.max(10, Math.trunc(limit)))
  const run = await resolveSyncRun(deps, scope, runId)
  const providers = await syncProviders(deps, scope)
  const items = await deps.prisma.hubspotSyncItem.findMany({
    where: { runId, ...(cursor ? { id: { gt: cursor } } : {}), state: { notIn: ['done', 'skipped'] } },
    orderBy: { id: 'asc' },
    take: pageSize + 1,
  })
  const output = []
  for (const item of items.slice(0, pageSize)) output.push(await readSyncItem(deps, scope, run, item, providers))
  return HubSpotSyncItemsSchema.parse({ items: output,
    nextCursor: items.length > pageSize ? items[pageSize - 1]!.id : null })
}
export const reviewSyncItem = async (
  deps: SyncDependencies,
  scope: SyncScope,
  runId: string,
  itemId: string,
  decision: HubSpotSyncDecision | 'refresh',
): Promise<void> => {
  const run = await resolveSyncRun(deps, scope, runId)
  if (run.state !== 'review') throw new HubSpotSyncError('SYNC_REVIEW_NOT_READY')
  const item = await deps.prisma.hubspotSyncItem.findFirst({ where: { id: itemId, runId } })
  if (!item || ['done', 'skipped'].includes(item.state))
    throw new HubSpotSyncError('SYNC_ITEM_NOT_FOUND', 404)
  const group = item.objectGroup as HubSpotSyncGroup
  const side = item.sourceSide as HubSpotSyncSide
  const skip = decision !== 'refresh' && decision.action === 'skip'
  const providers = skip ? null : await syncProviders(deps, scope)
  const source = providers
    ? await providers[side].get(group, item.sourceId, providerFields(run, group, side))
    : null
  let targetId = typeof decision === 'string' ? item.targetId : (decision.targetId ?? null)
  const target =
    targetId && providers
      ? await providers[otherSide(side)].get(group, targetId, providerFields(run, group, otherSide(side)))
      : null
  if (decision !== 'refresh' && decision.action !== 'skip') {
    if (!source) throw new HubSpotSyncError('SOURCE_RECORD_UNAVAILABLE')
    if (
      source.stamp !== item.sourceStamp ||
      source.stamp !== decision.sourceStamp ||
      (target && target.stamp !== decision.targetStamp)
    ) {
      throw new HubSpotSyncError('STALE_PREVIEW')
    }
    if (decision.action === 'link' && !target) throw new HubSpotSyncError('TARGET_RECORD_UNAVAILABLE')
    if (item.operation && decision.action === 'create')
      throw new HubSpotSyncError('DELIVERY_UNKNOWN_RECONCILE_REQUIRED')
    const existing = await pairFor(deps, scope, group, side, item.sourceId)
    if (existing && (decision.action === 'create' || counterpart(existing, side) !== targetId))
      throw new HubSpotSyncError('PAIR_ALREADY_LINKED')
    if (targetId) {
      const other = await pairFor(deps, scope, group, otherSide(side), targetId)
      if (other && counterpart(other, otherSide(side)) !== item.sourceId)
        throw new HubSpotSyncError('PAIR_ALREADY_LINKED')
    }
  }
  let reviewedState = 'ready'
  let reviewError: string | null = null
  if (decision !== 'refresh' && decision.action === 'link' && source && target && providers) {
    const config = HubSpotSyncConfigSchema.parse(run.config).groups[group]!
    const [hubspot, deepcrm] = await Promise.all([
      providers.hubspot.schema(group),
      providers.deepcrm.schema(group),
    ])
    const pair = await pairFor(deps, scope, group, side, source.id)
    try {
      const plan = planFields({
        fields: config.fields,
        direction: config.direction as 'both' | 'from_hubspot' | 'to_hubspot',
        records: { [side]: source, [otherSide(side)]: target } as Record<HubSpotSyncSide, SyncRecord>,
        schemas: { hubspot, deepcrm },
        ring: deps.encryptionKeyRing,
        scope: `${connected(scope).id}:${group}:${pair?.id ?? item.id}`,
        baseline: pair?.baseline,
        choices: decision.fields,
      })
      if (plan.conflicts.length) reviewedState = 'review'
    } catch (error) {
      if (!(error instanceof HubSpotSyncError)) throw error
      reviewedState = 'review'
      reviewError = error.code
    }
  }
  if (decision !== 'refresh' && decision.action === 'create') targetId = null
  await withSyncLock(deps.prisma, scope, async (tx) => {
    const current = await tx.hubspotSyncRun.findFirst({
      where: {
        id: runId,
        state: 'review',
        requesterUserId: scope.actor.actor.actorId,
        connection: { connected: true, connectionRef: connected(scope).connectionRef },
      },
    })
    if (!current) throw new HubSpotSyncError('SYNC_REVIEW_NOT_READY')
    const live = await tx.hubspotSyncItem.findFirst({
      where: {
        id: itemId,
        runId,
        state: item.state,
        sourceStamp: item.sourceStamp,
        targetId: item.targetId,
        targetStamp: item.targetStamp,
        decision: {
          equals: item.decision === null ? Prisma.AnyNull : (item.decision as Prisma.InputJsonValue),
        },
        operation: {
          equals: item.operation === null ? Prisma.AnyNull : (item.operation as Prisma.InputJsonValue),
        },
      },
    })
    if (!live) throw new HubSpotSyncError('STALE_PREVIEW')
    await tx.hubspotSyncItem.update({
      where: { id: itemId },
      data: {
        sourceStamp: source?.stamp ?? '',
        targetId,
        targetStamp: target?.stamp ?? null,
        state:
          decision === 'refresh'
            ? item.operation
              ? 'unknown'
              : 'review'
            : decision.action === 'skip'
              ? 'skipped'
              : reviewedState,
        decision:
          decision === 'refresh'
            ? Prisma.DbNull
            : (HubSpotSyncDecisionSchema.parse(decision) as Prisma.InputJsonValue),
        errorCode: reviewError,
        ...(decision === 'refresh' ? {} : { operation: Prisma.DbNull }),
      },
    })
    if (decision !== 'refresh' && decision.action === 'skip')
      await tx.hubspotSyncRun.update({ where: { id: runId }, data: { done: { increment: 1 } } })
    await auditSync(tx, scope, 'integration.hubspot_sync.reviewed', itemId, {
      runId,
      group,
      decision: decision === 'refresh' ? 'refresh' : decision.action,
    })
  })
}
