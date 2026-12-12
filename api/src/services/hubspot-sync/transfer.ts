import { randomUUID } from 'node:crypto'
import { Prisma, type HubspotSyncItem, type HubspotSyncRun } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  HubSpotSyncConfigSchema,
  HubSpotSyncDecisionSchema,
  type HubSpotSyncGroup,
  type HubSpotSyncSide,
} from '@nessie/schemas'

import { type SyncDependencies, validateGroup } from './configuration.js'
import { encodeField, fieldValue, makeBaseline, planFields } from './fields.js'
import { counterpart, hubspotSyncLinkScopeId, pairFor, providerFields } from './preview.js'
import { HubSpotSyncError, isActivity, otherSide, type SyncProvider, type SyncRecord } from './protocol.js'
import { assertSyncFence, withSyncFence } from './runs.js'
import { auditSync, connected, type SyncScope } from './scope.js'

const reviewedItem = async (
  deps: SyncDependencies,
  scope: SyncScope,
  run: HubspotSyncRun,
  item: HubspotSyncItem,
  token: string,
  code: string,
  target?: SyncRecord,
): Promise<void> => {
  await assertSyncFence(deps, scope, run.id, token)
  await withSyncFence(deps, scope, run.id, token, async (tx) => {
    const fenced = await tx.hubspotSyncRun.updateMany({
      where: { id: run.id, leaseToken: token, state: 'applying' },
      data: { state: 'review', errorCode: code },
    })
    if (!fenced.count) throw new HubSpotSyncError('SYNC_FENCED')
    await tx.hubspotSyncItem.update({
      where: { id: item.id },
      data: {
        state: item.operation ? 'unknown' : 'stale',
        errorCode: code,
        decision: Prisma.DbNull,
        ...(target ? { targetId: target.id, targetStamp: target.stamp } : {}),
      },
    })
  })
}

const translatedAssociations = async (
  deps: SyncDependencies,
  scope: SyncScope,
  group: HubSpotSyncGroup,
  record: SyncRecord,
  provider: SyncProvider,
) => {
  const source = await provider.associations(group, record.id)
  const result: Array<{ group: HubSpotSyncGroup; id: string }> = []
  for (const association of source) {
    const pair = await pairFor(deps, scope, association.group, record.side, association.id)
    if (!pair) throw new HubSpotSyncError('LINKED_RECORD_REQUIRED')
    if (provider.side === 'deepcrm') {
      const related = await provider.get(association.group, association.id, [])
      if (!related || related.visibility !== 'team')
        throw new HubSpotSyncError('PRIVATE_RECORD_EXPORT_FORBIDDEN', 403)
    }
    result.push({ group: association.group, id: counterpart(pair, record.side) })
  }
  return result
}

/** One reviewed record, fenced before every provider mutation by the transports. */
export const transferSyncItem = async (
  deps: SyncDependencies,
  scope: SyncScope,
  run: HubspotSyncRun,
  item: HubspotSyncItem,
  token: string,
  providers: Record<HubSpotSyncSide, SyncProvider>,
): Promise<void> => {
  if (item.operation) {
    await reviewedItem(deps, scope, run, item, token, 'DELIVERY_UNKNOWN_RECONCILE_REQUIRED')
    return
  }
  const decision = HubSpotSyncDecisionSchema.parse(item.decision)
  const group = item.objectGroup as HubSpotSyncGroup
  const sourceSide = item.sourceSide as HubSpotSyncSide
  const targetSide = otherSide(sourceSide)
  const source = await providers[sourceSide].get(group, item.sourceId, providerFields(run, group, sourceSide))
  let target = item.targetId
    ? await providers[targetSide].get(group, item.targetId, providerFields(run, group, targetSide))
    : null
  if (
    !source ||
    source.stamp !== item.sourceStamp ||
    (item.targetId && (!target || target.stamp !== item.targetStamp))
  ) {
    await reviewedItem(deps, scope, run, item, token, 'STALE_PREVIEW', target ?? undefined)
    return
  }
  const connection = connected(scope)
  const config = HubSpotSyncConfigSchema.parse(run.config).groups[group]!
  const [hubspot, deepcrm] = await Promise.all([
    providers.hubspot.schema(group),
    providers.deepcrm.schema(group),
  ])
  validateGroup(group, config, { hubspot, deepcrm })
  const schemas = { hubspot, deepcrm }
  const existing = await pairFor(deps, scope, group, sourceSide, source.id)
  if (existing && (!target || counterpart(existing, sourceSide) !== target.id))
    throw new HubSpotSyncError('PAIR_ALREADY_LINKED')
  if (target) {
    const existingTarget = await pairFor(deps, scope, group, targetSide, target.id)
    if (existingTarget && counterpart(existingTarget, targetSide) !== source.id)
      throw new HubSpotSyncError('PAIR_ALREADY_LINKED')
  }
  if (
    (sourceSide === 'deepcrm' ? source : target) &&
    config.direction !== 'from_hubspot' &&
    (sourceSide === 'deepcrm' ? source : target)?.visibility !== 'team'
  ) {
    throw new HubSpotSyncError('PRIVATE_RECORD_EXPORT_FORBIDDEN', 403)
  }
  const linkId = existing?.id ?? randomUUID()
  const baselineScope = `${connection.id}:${group}:${linkId}`
  let patches: Record<HubSpotSyncSide, Record<string, unknown>> = { hubspot: {}, deepcrm: {} }
  const associations: Partial<Record<HubSpotSyncSide, Array<{ group: HubSpotSyncGroup; id: string }>>> = {}
  if (config.direction !== 'to_hubspot') {
    const from = sourceSide === 'hubspot' ? source : target
    if (from) associations.deepcrm = await translatedAssociations(deps, scope, group, from, providers.hubspot)
  }
  if (config.direction !== 'from_hubspot') {
    const from = sourceSide === 'deepcrm' ? source : target
    if (from) associations.hubspot = await translatedAssociations(deps, scope, group, from, providers.deepcrm)
  }
  if (!target) {
    if (decision.action !== 'create') throw new HubSpotSyncError('SYNC_REVIEW_REQUIRED')
    for (const field of config.fields)
      Object.assign(
        patches[targetSide],
        encodeField(targetSide, field, fieldValue(source, field, schemas[sourceSide]), schemas[targetSide]),
      )
    if (
      targetSide === 'hubspot' &&
      !['contacts', 'companies', 'deals', 'tickets'].includes(group) &&
      !patches.hubspot.hs_timestamp
    )
      throw new HubSpotSyncError('ACTIVITY_DATE_REQUIRED')
    if (group === 'emails' && targetSide === 'hubspot' && !patches.hubspot.hubspot_email_metadata)
      throw new HubSpotSyncError('EMAIL_METADATA_MAPPING_REQUIRED')
    if (isActivity(group) && !associations[targetSide]?.length)
      throw new HubSpotSyncError('ACTIVITY_CUSTOMER_REQUIRED')
  } else {
    const plan = planFields({
      fields: config.fields,
      direction: config.direction as 'both' | 'to_hubspot' | 'from_hubspot',
      records: { [sourceSide]: source, [targetSide]: target } as Record<HubSpotSyncSide, SyncRecord>,
      schemas,
      ring: deps.encryptionKeyRing,
      scope: baselineScope,
      baseline: existing?.baseline,
      choices: decision.fields,
    })
    if (plan.conflicts.length) {
      await reviewedItem(deps, scope, run, item, token, 'FIELD_CONFLICT', target)
      return
    }
    patches = plan.patches
  }
  const reference =
    targetSide === 'hubspot' ? source.id : `hubspot:${connection.portalId}:${group}:${source.id}`
  if (
    !target &&
    (targetSide === 'deepcrm' || ['contacts', 'companies', 'deals', 'tickets'].includes(group))
  ) {
    const recovered = await providers[targetSide].find(
      group,
      targetSide === 'hubspot' ? 'nessie_deepcrm_id' : isActivity(group) ? 'external_ref' : 'hubspot_sync_id',
      reference,
      providerFields(run, group, targetSide),
    )
    if (recovered.records.length || recovered.nextCursor) {
      await reviewedItem(deps, scope, run, item, token, 'PAIR_ALREADY_LINKED', recovered.records[0])
      return
    }
  }
  const lastSource = await providers[sourceSide].get(group, source.id, providerFields(run, group, sourceSide))
  if (!lastSource || lastSource.stamp !== source.stamp) {
    await reviewedItem(deps, scope, run, item, token, 'STALE_PREVIEW')
    return
  }
  await assertSyncFence(deps, scope, run.id, token)
  // This journal stores operation identity, never payloads. A lost process after
  // dispatch requires reconciliation; no engagement POST can be retried blind.
  await withSyncFence(deps, scope, run.id, token, (tx) =>
    tx.hubspotSyncItem.update({
      where: { id: item.id },
      data: {
        operation: {
          kind: target ? 'update' : 'create',
          started: true,
          targetId: target?.id ?? null,
        },
      },
    }),
  )
  const operation = `hubspot-sync:${run.id}:${item.id}`
  const records = { [sourceSide]: source, [targetSide]: target } as Record<HubSpotSyncSide, SyncRecord | null>
  try {
    if (!target) {
      const created = await providers[targetSide].create(
        group,
        patches[targetSide],
        reference,
        operation,
        associations[targetSide] ?? [],
      )
      target = created
      records[targetSide] = created
      patches[targetSide] = {}
      await withSyncFence(deps, scope, run.id, token, (tx) =>
        tx.hubspotSyncItem.update({
          where: { id: item.id },
          data: {
            targetId: created.id,
            targetStamp: created.stamp,
            operation: { kind: 'created', started: true, targetId: created.id },
          },
        }),
      )
    }
    for (const side of ['hubspot', 'deepcrm'] as const) {
      if (Object.keys(patches[side]).length) {
        // HubSpot has no general compare-and-swap. This catches edits up to the
        // last read; a simultaneous edit during PATCH remains an upstream race.
        const before = await providers[side].get(group, records[side]!.id, providerFields(run, group, side))
        if (!before || before.stamp !== records[side]!.stamp) throw new HubSpotSyncError('STALE_PREVIEW')
        records[side] = await providers[side].update(group, before, patches[side], `${operation}:${side}`)
      }
      for (const association of associations[side] ?? []) {
        await providers[side].link({ group, id: records[side]!.id }, association)
      }
    }
    const finalRecords = records as Record<HubSpotSyncSide, SyncRecord>
    const baseline = makeBaseline(deps.encryptionKeyRing, baselineScope, config.fields, finalRecords, schemas)
    await withSyncFence(deps, scope, run.id, token, async (tx) => {
      const fenced = await tx.hubspotSyncRun.updateMany({
        where: { id: run.id, leaseToken: token, state: 'applying' },
        data: { done: { increment: 1 } },
      })
      if (!fenced.count) throw new HubSpotSyncError('SYNC_FENCED')
      const linkKey = {
        scopeKind: OPERATION_RECEIPT_SCOPE.HUBSPOT_SYNC_LINK,
        scopeId: hubspotSyncLinkScopeId(connection.id, group),
        operationKey: finalRecords.hubspot.id,
      }
      const payload = {
        connectionId: connection.id,
        objectGroup: group,
        baseline,
      } as unknown as Prisma.InputJsonValue
      await tx.operationReceipt.upsert({
        where: { scopeKind_scopeId_operationKey: linkKey },
        create: {
          ...linkKey,
          id: linkId,
          inputHash: finalRecords.deepcrm.id,
          payload,
        },
        update: { payload },
      })
      await tx.hubspotSyncItem.update({
        where: { id: item.id },
        data: { state: 'done', operation: Prisma.DbNull, errorCode: null },
      })
      await auditSync(tx, scope, 'integration.hubspot_sync.applied', item.id, {
        runId: run.id,
        group,
        hubspotId: finalRecords.hubspot.id,
        deepcrmId: finalRecords.deepcrm.id,
      })
    })
  } catch (error) {
    if (error instanceof HubSpotSyncError && error.code === 'SYNC_FENCED') throw error
    await reviewedItem(
      deps,
      scope,
      run,
      { ...item, operation: { started: true } },
      token,
      error instanceof HubSpotSyncError ? error.code : 'PROVIDER_DELIVERY_UNKNOWN',
      target ?? undefined,
    )
  }
}
