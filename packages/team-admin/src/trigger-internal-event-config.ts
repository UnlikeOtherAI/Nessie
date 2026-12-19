import type { Prisma } from '@prisma/client'
import {
  internalEventByName,
  internalEventConfigArm,
  internalEventNames,
  type InternalEventDefinition,
  type InternalEventName,
  type InternalEventScopeKind,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { ensureDefaultThread } from './channel-records.js'
import { installHooksFor } from './internal-event-install-hooks.js'
import {
  findLiveInternalEventTriggers,
  INTERNAL_EVENT_SCOPE_RESOLVERS,
  lockInternalEventScope,
} from './internal-event-scope.js'
import { stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { refusalsFromZodError, TriggerConfigRefusalError, type TriggerConfigRefusal } from './trigger-config-refusal.js'
import { resolveTriggerTargetChannel } from './trigger-target-channel.js'

/**
 * An internal-event trigger's configuration, resolved on the server
 * (docs/standards/internal-events.md → "Install"), inside the transaction that
 * writes the row, exactly as a ticket trigger's is:
 *
 * 1. the config parsed by its event's arm, a refusal per issue on its field;
 * 2. the scope — the config field the entry names, or the organisation — is
 *    confirmed by its kind's resolver;
 * 3. the event's install hook authorizes the person, when it has one;
 * 4. the target channel: a public project channel the agent is in, or the
 *    channel the event's install hook names;
 * 5. one live trigger per scope, when the event declares it, under the
 *    scope's lock, naming the holder.
 *
 * Every refusal is field-level (`TriggerConfigRefusalError`).
 */

export type InternalEventAuthor = { userId: string; uoaIdentity?: UoaSessionIdentity }

export type InternalEventResolveInput = {
  agent: { id: string; name: string; organizationId: string }
  /** The client config, server-owned keys already stripped. */
  config: Record<string, unknown>
  /** The person creating, editing or resuming it; null on a run with no effective user. */
  author: InternalEventAuthor | null
  /** Whether the trigger is enabled once this write lands; a disabled one holds no scope. */
  enabled?: boolean
  targetChannelId?: string | null
  targetThreadId?: string | null
  nextRunAt?: string | null
  /** An edit or a resume: the row itself, exempt from the one-live check. */
  excludeTriggerId?: string
  /** An edit: the stored event and scope, which may not change. */
  existing?: { eventName: string; scopeRef: string }
}

export type InternalEventResolution = {
  /** The parsed arm; `installedByUserId` is added by the writer. */
  config: Record<string, unknown>
  eventName: InternalEventName
  scopeKind: InternalEventScopeKind
  scopeRef: string
  scopeExclusive: boolean
  targetChannelId: string
  /** `fixed`: the channel's General thread; `per_subject`: null. */
  targetThreadId: string | null
}

export const INTERNAL_EVENT_NEEDS_A_PERSON =
  'this event\'s trigger is set up, changed and resumed by a person who may act on what it names'

const INTERNAL_EVENT_CHANNEL_WORDING = {
  missing: 'this event opens its threads in a channel: name a public channel of a project the agent is bound to',
  subject: 'an internal event trigger',
  whyPublic: 'everyone in the project can open the threads the event opens there',
}

const refuse = (refusals: TriggerConfigRefusal[]): never => {
  throw new TriggerConfigRefusalError(refusals)
}

/** Where a refusal about the scope lands: the scope field, or `config` for an organisation-wide event. */
const scopePath = (entry: InternalEventDefinition): string => entry.scope?.configKey ?? 'config'

/** The same, by the event's name, for a refusal written after the entry was resolved. */
export const internalEventScopePath = (eventName: string): string => {
  const entry = internalEventByName(eventName)
  return entry ? scopePath(entry) : 'config'
}

const entryOf = (config: Record<string, unknown>, before: TriggerConfigRefusal[]): InternalEventDefinition => {
  const name = config['event']
  const entry = typeof name === 'string' ? internalEventByName(name) : null
  if (entry) return entry
  const names = internalEventNames()
  return refuse([
    ...before,
    { path: 'event', reason: `no such internal event; one of: ${names.length > 0 ? names.join(', ') : '(none yet)'}` },
  ])
}

/** The scope a config names: its kind, and the object it is (the organisation for an organisation-wide event). */
const scopeOf = (entry: InternalEventDefinition, config: Record<string, unknown>, organizationId: string) =>
  entry.scope
    ? { kind: entry.scope.kind as InternalEventScopeKind, ref: String(config[entry.scope.configKey]) }
    : { kind: 'organization' as const, ref: organizationId }

const resolveTargetChannel = async (
  tx: Prisma.TransactionClient,
  entry: InternalEventDefinition,
  input: InternalEventResolveInput,
  scopeRef: string,
): Promise<string> => {
  if (entry.targetChannel === 'public_project_channel') {
    return (await resolveTriggerTargetChannel(tx, {
      agent: input.agent,
      targetChannelId: input.targetChannelId,
      wording: INTERNAL_EVENT_CHANNEL_WORDING,
    })).id
  }
  const hook = installHooksFor(entry.name).resolveTargetChannel
  if (!hook) throw new Error(`${entry.name} opens its threads in a channel of its own, but no install hook names it.`)
  const { channelId } = await hook(tx, {
    organizationId: input.agent.organizationId, scopeRef, agentId: input.agent.id,
  })
  if (input.targetChannelId && input.targetChannelId !== channelId) {
    refuse([{ path: 'targetChannelId', reason: 'this event opens its threads in a channel of its own; leave targetChannelId out' }])
  }
  return channelId
}

/**
 * Resolve and check an internal-event trigger's config, or throw
 * `TriggerConfigRefusalError` naming every wrong field.
 */
export const resolveInternalEventTrigger = async (
  tx: Prisma.TransactionClient,
  input: InternalEventResolveInput,
): Promise<InternalEventResolution> => {
  const early: TriggerConfigRefusal[] = []
  if (input.nextRunAt) early.push({ path: 'nextRunAt', reason: 'an internal event runs when it happens' })
  const entry = entryOf(input.config, early)
  if (input.targetThreadId) {
    early.push({ path: 'targetThreadId', reason: entry.threads === 'fixed'
      ? 'this event reports in a conversation of its own; give none'
      : `an internal event opens one thread per ${entry.subjectNoun}; give none` })
  }
  if (input.existing && input.existing.eventName !== entry.name) {
    early.push({ path: 'event', reason: 'the event of a trigger cannot change; create another trigger for another event' })
  }
  const parsed = internalEventConfigArm(entry).safeParse(input.config)
  if (!parsed.success) early.push(...refusalsFromZodError(parsed.error))
  if (early.length > 0 || !parsed.success) return refuse(early)
  const config = parsed.data as Record<string, unknown>
  const organizationId = input.agent.organizationId
  const scope = scopeOf(entry, config, organizationId)
  if (input.existing && input.existing.scopeRef !== scope.ref) {
    refuse([{ path: scopePath(entry), reason: 'what a trigger listens to cannot change; create another trigger for another channel' }])
  }

  const resolved = await INTERNAL_EVENT_SCOPE_RESOLVERS[scope.kind](tx, { organizationId, ref: scope.ref })
  if (!resolved.ok) refuse([{ path: scopePath(entry), reason: resolved.reason }])
  const hooks = installHooksFor(entry.name)
  const denied = hooks.authorize
    ? await hooks.authorize(tx, {
        organizationId,
        author: input.author ? { userId: input.author.userId } : null,
        scopeRef: scope.ref,
        agent: { id: input.agent.id, name: input.agent.name },
        triggerId: input.excludeTriggerId ?? null,
        targetChannelId: input.targetChannelId,
        config,
      })
    : null
  if (denied) refuse([denied])

  const targetChannelId = await resolveTargetChannel(tx, entry, input, scope.ref)
  if (entry.oneLivePerScope) {
    await lockInternalEventScope(tx, scope)
    const holder = input.enabled === false
      ? undefined
      : (await findLiveInternalEventTriggers(tx, { event: entry.name, scopeKind: scope.kind, scopeRef: scope.ref }))
          .find((trigger) => trigger.id !== input.excludeTriggerId)
    if (holder) {
      const agent = await tx.agent.findUnique({ where: { id: holder.agentId }, select: { name: true } })
      refuse([{
        path: scopePath(entry),
        reason: `already answered by ${agent?.name ?? 'another agent'} (triggerId=${holder.id}); stop that trigger first`,
        triggerId: holder.id,
      }])
    }
  }
  return {
    config,
    eventName: entry.name,
    scopeKind: scope.kind,
    scopeRef: scope.ref,
    scopeExclusive: entry.oneLivePerScope,
    targetChannelId,
    targetThreadId: entry.threads === 'fixed' ? await ensureDefaultThread(tx, targetChannelId) : null,
  }
}

/**
 * A stored config written back in the input's words: the arm's own keys, the
 * server-owned ones (`authorUserId`, `installedByUserId`) left behind. A
 * config that no longer parses keeps what it has, and the edit is resolved
 * — and refused where it is wrong — like any other.
 */
export const internalEventConfigAsInput = (stored: unknown): Record<string, unknown> =>
  stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stripServerOwnedTriggerConfig(stored as Record<string, unknown>)
    : {}

/**
 * An edit's patch over the stored config: a key replaces, `instructions`
 * merges one level deep. `event` and the scope key are carried through as
 * given, and the resolver refuses a change to either.
 */
export const mergeInternalEventConfigPatch = (
  stored: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...stored, ...patch }
  const before = stored['instructions']
  const next = patch['instructions']
  if (before && typeof before === 'object' && next && typeof next === 'object' && !Array.isArray(next)) {
    merged['instructions'] = { ...before as Record<string, unknown>, ...next as Record<string, unknown> }
  }
  return merged
}

/**
 * Why a stored internal-event trigger may not be switched back on, or null
 * when it may: its stored config resolved exactly as a create would, the
 * resumer in the author's place — the scope still there, the person still
 * admitted, and no other trigger live on an exclusive scope. Called inside
 * the transaction that switches it on, so the scope's lock is held to its
 * commit.
 */
export const internalEventTriggerResumeRefusal = async (
  tx: Prisma.TransactionClient,
  trigger: {
    id: string
    agent: { id: string; name: string; organizationId: string | null } | null
    config: unknown
    targetChannelId: string | null
    eventName: string | null
    scopeRef: string | null
  },
  resumer: InternalEventAuthor | null,
): Promise<string | null> => {
  const agent = trigger.agent
  if (!agent?.organizationId) return 'This trigger\'s agent is gone, so it cannot be resumed.'
  try {
    await resolveInternalEventTrigger(tx, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      author: resumer,
      config: internalEventConfigAsInput(trigger.config),
      excludeTriggerId: trigger.id,
      ...(trigger.eventName && trigger.scopeRef
        ? { existing: { eventName: trigger.eventName, scopeRef: trigger.scopeRef } }
        : {}),
      targetChannelId: trigger.targetChannelId,
    })
    return null
  } catch (error) {
    if (!(error instanceof TriggerConfigRefusalError)) throw error
    return `Edit this trigger before resuming it — ${
      error.refusals.map((refusal) => `${refusal.path}: ${refusal.reason}`).join('; ')}.`
  }
}
