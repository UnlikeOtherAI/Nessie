import { Prisma, type PrismaClient } from '@prisma/client'
import { supportEditorOrigin } from './support-triage-access.js'
import { SUPPORT_TRIAGE, type AgentTriggerRecord } from '@nessie/schemas'

import { findLiveInternalEventTriggers } from './internal-event-scope.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import {
  defaultTriggerConversation, followTriggerDestination, placeTriggerConversation, type TriggerConversationChoice,
} from './agent-source-conversation.js'
import { lockLiveAgent } from './agent-source-transaction.js'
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
 * out of the way. A resolver that finds nothing to write to answers null before
 * it writes anything itself, since what it wrote commits with `write`.
 */
export const commitInternalEventTrigger = async <T, R extends InternalEventResolution | null>(
  prisma: PrismaClient,
  input: {
    resolve: (tx: Prisma.TransactionClient) => Promise<R>
    write: (tx: Prisma.TransactionClient, resolution: R) => Promise<T>
    excludeTriggerId?: string
  },
): Promise<T> => {
  const claim: { resolution: InternalEventResolution | null } = { resolution: null }
  try {
    return await prisma.$transaction(async (tx) => {
      const resolution = await input.resolve(tx)
      claim.resolution = resolution
      return input.write(tx, resolution)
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

/** The columns an internal-event trigger's resolution writes: every writer of such a row spreads these. */
export const internalEventTriggerColumns = (resolution: InternalEventResolution) => ({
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
      conversation?: TriggerConversationChoice
    }
  },
): Promise<AgentTriggerRecord> => {
  const enabled = input.input.enabled ?? true
  const trigger = await commitInternalEventTrigger(prisma, {
    resolve: (tx) => resolveInternalEventTrigger(tx, {
      agent: input.agent,
      author: input.author,
      config: input.clientConfig,
      enabled,
      nextRunAt: input.input.nextRunAt,
      targetChannelId: input.input.targetChannelId,
      targetThreadId: input.input.targetThreadId,
    }),
    write: async (tx, resolution) => {
      const created = await tx.agentTrigger.create({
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
          ...internalEventTriggerColumns(resolution),
        },
        select: { id: true },
      })
      // Its own conversation unless the caller chose, or named, the thread it was set up in (D1).
      await placeTriggerConversation(tx, { triggerId: created.id,
        conversation: input.input.conversation ?? defaultTriggerConversation(input.input) })
      return tx.agentTrigger.findUniqueOrThrow({ where: { id: created.id } })
    },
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
): Promise<AgentTriggerRecord | null> => {
  const agentId = existing.agentId
  if (!agentId) return null
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, name: true, organizationId: true, teamId: true },
  })
  if (!agent?.organizationId) return null
  const organizationId = agent.organizationId
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const meta = { description: input.description, enabled, name: input.name, status }
  if (!reresolve) {
    const renamed = await prisma.agentTrigger.update({ where: { id: existing.id }, data: meta })
    return mapTriggerRecord(renamed, TRIGGER_ADMIN_AUDIENCE)
  }
  const config = mergeInternalEventConfigPatch(
    internalEventConfigAsInput(existing.config),
    stripServerOwnedTriggerConfig(input.config),
  )
  const authorizerOrigin = existing.eventName === SUPPORT_TRIAGE && editor
    ? await supportEditorOrigin(prisma, organizationId, agent.teamId, editor) : null
  if (existing.eventName === SUPPORT_TRIAGE && !authorizerOrigin) {
    throw new TriggerConfigRefusalError([{ path: 'config', reason: 'Sign in to update triage.' }])
  }
  const updated = await commitInternalEventTrigger(prisma, {
    excludeTriggerId: existing.id,
    // The agent before anything the resolver locks or writes: an install hook may put it in a room.
    resolve: async (tx) => await lockLiveAgent(tx, agentId) ? resolveInternalEventTrigger(tx, {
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
    }) : null,
    write: async (tx, resolution) => {
      if (!resolution) return null
      const before = await tx.agentTrigger.findUniqueOrThrow({ where: { id: existing.id },
        select: { config: true, reportThreadId: true, targetChannelId: true, targetThreadId: true, type: true } })
      await tx.agentTrigger.update({
        where: { id: existing.id },
        data: {
          ...meta,
          config: {
            ...mergeTriggerConfigPreservingIdentity(existing.config, resolution.config),
            ...(editor ? { installedByUserId: editor.userId } : {}),
            ...(authorizerOrigin ? { authorizerOrigin } : {}),
          } as Prisma.InputJsonValue,
          ...internalEventTriggerColumns(resolution),
        },
      })
      // Another room is a real destination edit: a fresh conversation (D1).
      await followTriggerDestination(tx, { triggerId: existing.id, before })
      return tx.agentTrigger.findUniqueOrThrow({ where: { id: existing.id } })
    },
  })
  return updated ? mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE) : null
}
