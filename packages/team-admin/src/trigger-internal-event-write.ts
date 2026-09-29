import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentTriggerRecord } from '@nessie/schemas'

import { findLiveInternalEventTriggers } from './internal-event-scope.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import {
  internalEventConfigAsInput,
  internalEventScopePath,
  mergeInternalEventConfigPatch,
  resolveInternalEventTrigger,
  type InternalEventAuthor,
  type InternalEventResolution,
} from './trigger-internal-event-config.js'

/**
 * Writing an internal-event trigger (docs/standards/internal-events.md →
 * "Install"): resolved and written in one transaction, the scope lock held
 * from the one-live check to the commit. The partial unique index
 * `agent_triggers_internal_event_one_live` is the backstop under the check: a
 * write it refuses is a race the check lost, and is answered as the check's
 * own refusal, naming the trigger that holds the scope.
 */

/** Whether a write was refused by the one-live-per-scope index. */
export const isInternalEventOneLiveViolation = (error: unknown): boolean => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false
  const target = JSON.stringify(error.meta ?? {})
  return target.includes('internal_event_one_live') || target.includes('scope_ref') || target.includes('scopeRef')
}

/** The check's own refusal for a scope another live trigger holds, read after the refused write rolled back. */
export const internalEventOneLiveRefusal = async (
  prisma: PrismaClient,
  scope: Pick<InternalEventResolution, 'eventName' | 'scopeKind' | 'scopeRef'>,
  path: string,
  excludeTriggerId?: string,
): Promise<TriggerConfigRefusalError> => {
  const holder = (await findLiveInternalEventTriggers(prisma, {
    event: scope.eventName, scopeKind: scope.scopeKind, scopeRef: scope.scopeRef,
  })).find((trigger) => trigger.id !== excludeTriggerId)
  const agent = holder ? await prisma.agent.findUnique({ where: { id: holder.agentId }, select: { name: true } }) : null
  return new TriggerConfigRefusalError([{
    path,
    reason: holder
      ? `already answered by ${agent?.name ?? 'another agent'} (triggerId=${holder.id}); stop that trigger first`
      : 'another trigger took this scope while this one was saved; try again',
    ...(holder ? { triggerId: holder.id } : {}),
  }])
}

/**
 * Resolve and write in one transaction, answering the one-live index's
 * refusal as the resolver's. `resolve` is the resolver in production; a
 * test hands in a resolution of its own to reach the index with the check
 * out of the way.
 */
type InternalEventCommit<T> = {
  resolve: (tx: Prisma.TransactionClient) => Promise<InternalEventResolution>
  write: (tx: Prisma.TransactionClient, resolution: InternalEventResolution) => Promise<T>
  excludeTriggerId?: string
}

export const commitInternalEventTrigger = async <T>(
  prisma: PrismaClient,
  input: InternalEventCommit<T>,
): Promise<T> => {
  const claim: { resolution: InternalEventResolution | null } = { resolution: null }
  try {
    return await prisma.$transaction(async (tx) => {
      claim.resolution = await input.resolve(tx)
      return input.write(tx, claim.resolution)
    })
  } catch (error) {
    const resolution = claim.resolution
    if (resolution?.scopeExclusive && isInternalEventOneLiveViolation(error)) {
      throw await internalEventOneLiveRefusal(
        prisma, resolution, internalEventScopePath(resolution.eventName), input.excludeTriggerId,
      )
    }
    throw error
  }
}

/**
 * Resolve and write in the caller's transaction when it hands one in — a
 * caller that writes more than the trigger in the same commit, which then
 * answers the index's refusal itself — else in a transaction of its own.
 */
const resolveAndWrite = async <T>(
  prisma: PrismaClient,
  transaction: Prisma.TransactionClient | undefined,
  input: InternalEventCommit<T>,
): Promise<T> => transaction
  ? input.write(transaction, await input.resolve(transaction))
  : commitInternalEventTrigger(prisma, input)

/** The columns an internal-event trigger's resolution writes. */
const resolvedColumns = (resolution: InternalEventResolution) => ({
  eventName: resolution.eventName,
  scopeKind: resolution.scopeKind,
  scopeRef: resolution.scopeRef,
  scopeExclusive: resolution.scopeExclusive,
  targetChannelId: resolution.targetChannelId,
  targetThreadId: resolution.targetThreadId,
})

/**
 * The create arm of `createAgentTrigger` for a config that names a catalogue
 * event. `installedByUserId` is the person whose standing a recheck asks, and
 * `authorUserId` who set it up; both are the server's.
 */
export const createInternalEventTrigger = async (
  prisma: PrismaClient,
  input: {
    agent: { id: string; name: string; organizationId: string }
    author: InternalEventAuthor | null
    authorship: Record<string, unknown>
    clientConfig: Record<string, unknown>
    input: {
      description?: string
      enabled?: boolean
      name?: string
      nextRunAt?: string
      targetChannelId?: string
      targetThreadId?: string
    }
    /** The caller's transaction, which then answers the one-live index's refusal itself. */
    transaction?: Prisma.TransactionClient
  },
): Promise<AgentTriggerRecord> => {
  const enabled = input.input.enabled ?? true
  const trigger = await resolveAndWrite(prisma, input.transaction, {
    resolve: (tx) => resolveInternalEventTrigger(tx, {
      agent: input.agent,
      author: input.author,
      config: input.clientConfig,
      enabled,
      nextRunAt: input.input.nextRunAt,
      targetChannelId: input.input.targetChannelId,
      targetThreadId: input.input.targetThreadId,
    }),
    write: (tx, resolution) => tx.agentTrigger.create({
      data: {
        agentId: input.agent.id,
        type: 'event',
        enabled,
        status: enabled ? 'active' : 'paused',
        name: input.input.name,
        description: input.input.description,
        config: {
          ...resolution.config,
          ...input.authorship,
          ...(input.author ? { installedByUserId: input.author.userId } : {}),
        } as Prisma.InputJsonValue,
        ...resolvedColumns(resolution),
      },
    }),
  })
  return mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)
}

/**
 * The edit arm of `updateAgentTrigger`: the patch over the stored config in
 * the input's words, resolved again as a create is — `event` and the scope
 * field may not change — whenever the config, the channel or the trigger's
 * being switched on changes; a name or description edit resolves nothing.
 * A person's resolved edit re-stamps `installedByUserId`.
 */
export const updateInternalEventTrigger = async (
  prisma: PrismaClient,
  existing: {
    agentId: string | null
    config: unknown
    enabled: boolean
    eventName: string | null
    id: string
    scopeRef: string | null
    targetChannelId: string | null
  },
  input: {
    config?: Record<string, unknown>
    description?: string | null
    enabled?: boolean
    name?: string | null
    nextRunAt?: string | null
    status?: 'active' | 'paused' | 'error' | 'needs_reauthorization'
    targetChannelId?: string | null
    targetThreadId?: string | null
  },
  editor: InternalEventAuthor | null,
  /** The caller's transaction, which then answers the one-live index's refusal itself. */
  transaction?: Prisma.TransactionClient,
): Promise<AgentTriggerRecord | null> => {
  const agentId = existing.agentId
  if (!agentId) return null
  const client = transaction ?? prisma
  const agent = await client.agent.findUnique({
    where: { id: agentId },
    select: { id: true, name: true, organizationId: true },
  })
  if (!agent?.organizationId) return null
  const organizationId = agent.organizationId
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const meta = {
    description: input.description,
    enabled,
    name: input.name,
    status,
    // Switched back on, and resolved again as a create is: whatever stopped
    // it no longer holds, so its health reason goes with the stop.
    ...(enabled === true && (status ?? 'active') === 'active' ? { healthDetail: null, healthReason: null } : {}),
  }
  if (!reresolve) {
    const renamed = await client.agentTrigger.update({ where: { id: existing.id }, data: meta })
    return mapTriggerRecord(renamed, TRIGGER_ADMIN_AUDIENCE)
  }
  const config = mergeInternalEventConfigPatch(
    internalEventConfigAsInput(existing.config),
    stripServerOwnedTriggerConfig(input.config),
  )
  const updated = await resolveAndWrite(prisma, transaction, {
    excludeTriggerId: existing.id,
    resolve: (tx) => resolveInternalEventTrigger(tx, {
      agent: { id: agent.id, name: agent.name, organizationId },
      author: editor,
      config,
      enabled: enabled ?? existing.enabled,
      excludeTriggerId: existing.id,
      ...(existing.eventName && existing.scopeRef
        ? { existing: { eventName: existing.eventName, scopeRef: existing.scopeRef } }
        : {}),
      nextRunAt: input.nextRunAt,
      targetChannelId: input.targetChannelId === undefined ? existing.targetChannelId : input.targetChannelId,
      targetThreadId: input.targetThreadId,
    }),
    write: (tx, resolution) => tx.agentTrigger.update({
      where: { id: existing.id },
      data: {
        ...meta,
        config: {
          ...mergeTriggerConfigPreservingIdentity(existing.config, resolution.config),
          ...(editor ? { installedByUserId: editor.userId } : {}),
        } as Prisma.InputJsonValue,
        ...resolvedColumns(resolution),
      },
    }),
  })
  return mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE)
}
