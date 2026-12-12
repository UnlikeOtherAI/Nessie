import { randomUUID } from 'node:crypto'
import { syncCrmWatchTrigger } from '@nessie/team-admin'
import { OPERATION_RECEIPT_SCOPE, withSweepLock, type SweepLockPool } from '@nessie/db'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission, type LedgerIdentityService,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { CrmWatchConfigSchema, type CrmWatchEvent, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { DeepCrmConnection } from '../run/deepcrm-transport.js'
import { readCrmWatchFeed, readCrmWatchRecordLabel, type CrmWatchWithAuthority } from './crm-record-watch-feed.js'
import { CrmWatchCriteriaError, crmWatchJudgementHealth, judgeCrmRecordWatch } from './crm-record-watch-judge.js'
import { deliverCrmRecordWatch } from './crm-record-watch-delivery.js'

type Feed = Awaited<ReturnType<typeof readCrmWatchFeed>>
export type CrmRecordWatchDeps = {
  prisma: PrismaClient; pool: SweepLockPool; connection: DeepCrmConnection;
  humanAuthorityAdmission?: HumanAuthorityAdmission; ledgerIdentity?: LedgerIdentityService | null;
  readFeed?: typeof readCrmWatchFeed; judge?: typeof judgeCrmRecordWatch;
  readRecordLabel?: typeof readCrmWatchRecordLabel;
  prepareAuthority?: typeof prepareSavedActorAuthority; now?: () => Date;
}
const groupKey = (event: CrmWatchEvent) => event.group_id ?? event.id
const laterCursor = (a: string, b: string) => BigInt(a) > BigInt(b) ? a : b
const groupsOf = (events: CrmWatchEvent[]) => {
  const groups: CrmWatchEvent[][] = []
  for (const event of events) {
    const previous = groups.at(-1)
    if (previous && groupKey(previous[0]!) === groupKey(event)) previous.push(event)
    else groups.push([event])
  }
  return groups
}
const setHealth = async (deps: CrmRecordWatchDeps, watch: CrmWatchWithAuthority, health: string, now: Date) => {
  if (health === 'unavailable') {
    await deps.prisma.commsCrmRecordWatch.updateMany({ where: { id: watch.id, revision: watch.revision },
      data: { health, nextCheckAt: new Date(now.getTime() + 60_000) } })
    return
  }
  await deps.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crm-watch:${watch.userId}:${watch.recordId}`}, 0))`
    const current = await tx.commsCrmRecordWatch.findFirst({ where: { id: watch.id,
      organizationId: watch.organizationId, teamId: watch.teamId, userId: watch.userId,
      enabled: true, revision: watch.revision } })
    if (!current) return
    const eventKey = `${watch.revision}:health:${health}`
    const existing = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.CRM_WATCH_DELIVERY,
          scopeId: watch.id,
          operationKey: eventKey,
        },
      },
      select: { id: true },
    })
    if (!existing) {
      const deliveryId = randomUUID()
      await tx.operationReceipt.create({
        data: {
          id: deliveryId,
          scopeKind: OPERATION_RECEIPT_SCOPE.CRM_WATCH_DELIVERY,
          scopeId: watch.id,
          operationKey: eventKey,
        },
      })
      // A platform health notice contains only this person's own watch pointer.
      // It performs no CRM read or work as an expired source. Normal message
      // reading and push delivery still admit the recipient in this exact team.
      await deliverCrmRecordWatch(tx, { watch: { ...current, target: 'me', agentId: null },
        deliveryId, eventIds: [], summary: '', structure: false, health: true })
    }
    await tx.commsCrmRecordWatch.update({ where: { id: current.id }, data: { health } })
  })
}

/** A semantic criterion sees the whole trailing mutation, not an arbitrary page fragment. */
const completeTail = async (read: (cursor: string) => Promise<Feed>, first: CrmWatchEvent[],
  cursor: string): Promise<{ events: CrmWatchEvent[]; through: string; more: boolean }> => {
  const events = [...first]
  const key = groupKey(first[0]!)
  let through = cursor
  for (let page = 0; page < 4; page++) {
    const next = await read(through)
    for (const event of next.changes) {
      if (groupKey(event) !== key) return { events, through: events.at(-1)!.seq, more: true }
      events.push(event)
    }
    through = next.next_cursor
    if (!next.has_more) return { events, through, more: false }
  }
  throw new CrmWatchCriteriaError('CRM_WATCH_EVIDENCE_TOO_LARGE')
}

const persistGroup = async (deps: CrmRecordWatchDeps, watch: CrmWatchWithAuthority,
  authority: PreparedSavedActorAuthority, actor: AuthorizedActionContext,
  input: { expectedCursor: string; cursor: string; events: CrmWatchEvent[]; match: boolean;
    summary: string; recordLabel?: string; now: Date }): Promise<boolean> => deps.prisma.$transaction(async tx => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crm-watch:${watch.userId}:${watch.recordId}`}, 0))`
  const current = await tx.commsCrmRecordWatch.findFirst({ where: { id: watch.id,
    organizationId: watch.organizationId, teamId: watch.teamId, userId: watch.userId,
    enabled: true, revision: watch.revision, cursor: input.expectedCursor } })
  if (!current || (await authority.consume(tx, current.authorizerOrigin)).status !== 'allowed') return false
  if (input.match && input.events.length) {
    const eventKey = `${watch.revision}:${groupKey(input.events[0]!)}`
    const trigger = current.target === 'agent'
      ? await tx.agentTrigger.findUnique({ where: { crmWatchId: current.id },
        select: { id: true, enabled: true, status: true } }) ?? await syncCrmWatchTrigger(tx, current)
      : null
    if (current.target === 'agent' && (!trigger?.enabled || trigger.status !== 'active')) return false
    const existing = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.CRM_WATCH_DELIVERY,
          scopeId: watch.id,
          operationKey: eventKey,
        },
      },
      select: { id: true },
    })
    if (!existing) {
      const deliveryId = randomUUID()
      await tx.operationReceipt.create({
        data: {
          id: deliveryId,
          scopeKind: OPERATION_RECEIPT_SCOPE.CRM_WATCH_DELIVERY,
          scopeId: watch.id,
          operationKey: eventKey,
        },
      })
      const label = input.events.find(event => event.record?.id === watch.recordId)?.record?.display_name
        || input.recordLabel
      const summary = input.summary || (label ? label.slice(0, 500).replace(/([\\`*_{}[\]()<>])/gu, '\\$1') : '')
      if (trigger) {
        await tx.agentTriggerDelivery.create({ data: {
          id: deliveryId, triggerId: trigger.id, dedupeKey: eventKey, source: 'crm_record_watch',
          status: 'delivered', deliveredAt: input.now,
        } })
        await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: input.now } })
      }
      await deliverCrmRecordWatch(tx, { watch: current, actor, deliveryId, triggerId: trigger?.id, summary,
        eventIds: input.events.map(event => event.id), structure: watch.level === 'structure' })
    }
  }
  await tx.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: input.cursor,
    checkedAt: input.now, health: 'ok', ...(input.match ? { matchedAt: input.now } : {}) } })
  return true
})

export const checkCrmRecordWatch = async (deps: CrmRecordWatchDeps, watch: CrmWatchWithAuthority): Promise<void> => {
  const now = deps.now?.() ?? new Date()
  const authority = await (deps.prepareAuthority ?? prepareSavedActorAuthority)(deps.prisma,
    { organizationId: watch.organizationId, teamId: watch.teamId, userId: watch.userId,
      origin: watch.authorizerOrigin }, deps.humanAuthorityAdmission, undefined, { fresh: true })
  if (authority.decision.status !== 'allowed' || !authority.actorContext) {
    await setHealth(deps, watch, authority.decision.status === 'unavailable'
      || authority.decision.status === 'expired' ? 'unavailable' : 'needs_sign_in', now)
    return
  }
  if (watch.authority.provider !== 'deepcrm' || watch.authority.organizationId !== watch.organizationId
    || watch.authority.teamId !== watch.teamId) { await setHealth(deps, watch, 'unavailable', now); return }
  const parsed = CrmWatchConfigSchema.safeParse({ enabled: watch.enabled, level: watch.level,
    criteria: watch.criteria, target: watch.target, agentId: watch.agentId })
  if (!parsed.success) {
    await setHealth(deps, watch, watch.target === 'agent' && !watch.agentId
      ? 'agent_unavailable' : 'criteria_unavailable', now); return
  }
  const actor = authority.actorContext
  const read = async (cursor: string) => {
    const page = await (deps.readFeed ?? readCrmWatchFeed)(deps.connection, watch, actor, cursor)
    let previous = BigInt(cursor)
    for (const event of page.changes) {
      if (BigInt(event.seq) <= previous) throw new Error('CRM_WATCH_INVALID_EVENT_ORDER')
      previous = BigInt(event.seq)
    }
    if (BigInt(page.next_cursor) < previous || (page.has_more && page.next_cursor === cursor))
      throw new Error('CRM_WATCH_INVALID_CURSOR')
    return page
  }
  let page: Feed
  try { page = await read(watch.cursor) } catch { await setHealth(deps, watch, 'unavailable', now); return }
  let cursor = watch.cursor
  let through = page.next_cursor
  let more = page.has_more
  const groups = groupsOf(page.changes)
  for (const [index, original] of groups.entries()) {
    let events = original
    let decision: Awaited<ReturnType<typeof judgeCrmRecordWatch>>
    try {
      if (index === groups.length - 1 && more && events[0]?.group_id
        && (watch.level === 'significant' || watch.level === 'custom')) {
        const tail = await completeTail(read, events, through)
        events = tail.events; through = tail.through; more = tail.more
      }
      decision = await (deps.judge ?? judgeCrmRecordWatch)(deps, { actor, config: parsed.data,
        events, requestId: `crm-watch:${watch.id}:${watch.revision}:${groupKey(events[0]!)}` })
    } catch (error) { await setHealth(deps, watch, crmWatchJudgementHealth(error), now); return }
    const next = events.at(-1)!.seq
    try {
      const needsLabel = decision.match && watch.target === 'me' && !decision.summary
        && events.some(event => event.kind === 'schema')
        && !events.some(event => event.record?.id === watch.recordId && event.record.display_name)
      const admittedLabel = page.changes.find(event => event.record?.id === watch.recordId)?.record?.display_name
      let recordLabel = needsLabel ? admittedLabel
        || await (deps.readRecordLabel ?? readCrmWatchRecordLabel)(deps.connection, watch, actor) : undefined
      if (recordLabel === null) {
        // Missing/merged live records must not block later lifecycle events. Re-admit
        // the pending facts before sending a pointer, since NOT_FOUND can also hide
        // a record whose current visibility changed. Never use a survivor's label.
        const current = await read(cursor)
        if (!events.every(event => current.changes.some(latest => latest.id === event.id))) {
          await setHealth(deps, watch, 'unavailable', now); return
        }
        recordLabel = current.changes.find(event => event.record?.id === watch.recordId)?.record?.display_name
          || watch.recordId
      }
      if (!await persistGroup(deps, watch, authority, actor, { expectedCursor: cursor, cursor: next,
        events, ...decision, recordLabel, now })) return
    } catch (error) {
      await setHealth(deps, watch, error instanceof Error && error.message === 'CRM_WATCH_AGENT_UNAVAILABLE'
        ? 'agent_unavailable' : 'unavailable', now); return
    }
    cursor = next
  }
  const finalCursor = laterCursor(cursor, through)
  if (!await persistGroup(deps, watch, authority, actor, { expectedCursor: cursor, cursor: finalCursor,
    events: [], match: false, summary: '', now })) return
  await deps.prisma.commsCrmRecordWatch.updateMany({ where: { id: watch.id, revision: watch.revision },
    data: { nextCheckAt: new Date(now.getTime() + (more ? 1000 : 30_000)) } })
}

export const runCrmRecordWatchSweep = (deps: CrmRecordWatchDeps) => withSweepLock(deps.pool,
  'crm-record-watch', async () => {
    const watches = await deps.prisma.commsCrmRecordWatch.findMany({ where: { enabled: true,
      health: { in: ['ok', 'unavailable'] }, nextCheckAt: { lte: deps.now?.() ?? new Date() } },
      orderBy: [{ nextCheckAt: 'asc' }, { id: 'asc' }], take: 20, include: { authority: true } })
    for (const watch of watches) {
      try { await checkCrmRecordWatch(deps, watch) }
      catch { console.error('[crm-record-watch] check failed', watch.id) }
    }
    return watches.length
  })

export const startCrmRecordWatchSweep = (deps: CrmRecordWatchDeps): { stop(): void } => {
  if (!deps.connection.identity) return { stop() {} }
  const timer = setInterval(() => {
    void runCrmRecordWatchSweep(deps).catch(() => console.error('[crm-record-watch] sweep failed'))
  }, 15_000)
  return { stop: () => clearInterval(timer) }
}
