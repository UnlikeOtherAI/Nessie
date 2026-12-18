import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  INTERNAL_EVENT_DELIVERY_SOURCE,
  INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
  INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON,
  InternalEventDeliveryPayloadSchema,
  HumanAuthorizationOriginSchema,
  internalEventByName,
  internalEventConfigArm,
  internalEventDeliveryKey,
  internalEventPayloadBytes,
  withActionContext,
  type InternalEventDefinition,
  type InternalEventDeliveryOutcome,
  type InternalEventKickoffEvent,
} from '@nessie/schemas'
import {
  findLiveInternalEventTriggers,
  recordTriggerHealthFailureInTransaction,
  stripServerOwnedTriggerConfig,
  type LiveInternalEventTrigger,
} from '@nessie/team-admin'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import {
  fireHooksFor,
  fixedThreadPlace,
  type InternalEventFireInput,
  type InternalEventAuthorization,
  type InternalEventThreadPlace,
  type InternalEventTriggerRow,
  type RecheckOutcome,
} from './internal-event-hooks.js'
import { findPendingInternalEventKickoff } from './internal-event-kickoff.js'
import { subjectWakeAllowance } from './internal-event-wake-limit.js'
import { claimThreadRunOrPend, lockThreadRunSlot } from '../run/thread-serialization.js'

/**
 * Firing an internal event (docs/standards/internal-events.md → "The fire
 * path"). The source calls it inside the transaction that made its fact
 * durable, under whatever locks it holds; this takes, after them, the
 * (trigger, subject) lock of a new generic thread and the thread's run slot.
 * One indexed read finds the live triggers; each gets one delivery, deduped
 * on (trigger, `ie:<event>:<dedupeKey>`), its subject's wake limit counted
 * where the event has one, a recheck, its thread, and either a new kickoff and
 * a run or its payload folded into a kickoff still waiting.
 *
 * It never catches. A throw — from Prisma, a hook or `startAgentRun` —
 * propagates to the source, whose transaction rolls back fact, delivery and
 * all, and whose own retry fires it again. So the delivery-retry poller has
 * no arm here, and no failed row is ever written.
 */

export type { InternalEventFireInput } from './internal-event-hooks.js'

export type InternalEventFireOutcome =
  | { kind: 'no_trigger' }
  | {
      kind: 'fired'
      deliveries: Array<{
        triggerId: string
        deliveryId: string
        threadId: string | null
        outcome: InternalEventDeliveryOutcome | 'duplicate'
        skipReason?: string
      }>
    }

type Delivered = Extract<InternalEventFireOutcome, { kind: 'fired' }>['deliveries'][number]

/** A payload over `INTERNAL_EVENT_PAYLOAD_MAX_BYTES`: a source with more to say passes a reference. */
export class InternalEventPayloadTooLarge extends Error {
  constructor(event: string, bytes: number) {
    super(
      `The ${event} payload is ${bytes} bytes, over the ${INTERNAL_EVENT_PAYLOAD_MAX_BYTES}-byte inline limit: `
      + 'pass a reference the agent reads with a tool instead.',
    )
    this.name = 'InternalEventPayloadTooLarge'
  }
}

type Fire = {
  authorization: InternalEventAuthorization
  entry: InternalEventDefinition
  input: InternalEventFireInput
  payload: Record<string, unknown>
  summary: Record<string, unknown>
  now: Date
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The trigger as a hook sees it, or why it cannot fire at all. */
const triggerRowOf = (
  live: LiveInternalEventTrigger,
  fire: Fire,
): { row: InternalEventTriggerRow } | { pause: Extract<RecheckOutcome, { kind: 'pause' }> } => {
  const config = asRecord(live.config)
  if (!live.targetChannelId) {
    return { pause: { kind: 'pause', reason: 'agent_channel_access_lost', message: 'Its target channel is gone.' } }
  }
  if (!internalEventConfigArm(fire.entry).safeParse(stripServerOwnedTriggerConfig(config)).success) {
    return {
      pause: {
        kind: 'pause',
        reason: 'internal_event_config_invalid',
        message: 'This trigger\'s settings no longer parse; edit it and save it again.',
      },
    }
  }
  const installed = config['installedByUserId']
  return {
    row: {
      id: live.id,
      agentId: live.agentId,
      organizationId: fire.input.organizationId,
      config,
      targetChannelId: live.targetChannelId,
      targetThreadId: live.targetThreadId,
      reportThreadId: live.reportThreadId,
      installedByUserId: typeof installed === 'string' ? installed : null,
    },
  }
}

/** The delivery row, or null when this (trigger, dedupe key) was already handled. */
const insertDelivery = async (tx: Prisma.TransactionClient, triggerId: string, fire: Fire): Promise<string | null> => {
  // A raw insert, not Prisma's create: a unique violation inside an interactive
  // transaction aborts it, and would take the source's fact with it.
  const subjectKey = fire.input.subject?.key ?? null
  const envelope = { event: fire.entry.name, subjectKey, summary: fire.summary }
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    INSERT INTO "agent_trigger_deliveries"
      ("id", "trigger_id", "dedupe_key", "status", "source", "payload", "subject_key")
    VALUES (
      ${randomUUID()}::uuid, ${triggerId}::uuid, ${internalEventDeliveryKey(fire.entry.name, fire.input.dedupeKey)},
      'pending'::"AgentTriggerDeliveryStatus", ${INTERNAL_EVENT_DELIVERY_SOURCE}, ${JSON.stringify(envelope)}::jsonb,
      ${subjectKey}
    )
    ON CONFLICT ("trigger_id", "dedupe_key") DO NOTHING
    RETURNING "id"
  `)
  return rows[0]?.id ?? null
}

/** The delivery settled: its envelope, in the entry's words, and — delivered — the trigger's last fire. */
const settle = async (
  tx: Prisma.TransactionClient,
  input: { deliveryId: string; triggerId: string; fire: Fire; outcome: InternalEventDeliveryOutcome
    skipReason?: string; threadId?: string },
): Promise<void> => {
  const payload = InternalEventDeliveryPayloadSchema.parse({
    event: input.fire.entry.name,
    subjectKey: input.fire.input.subject?.key ?? null,
    summary: input.fire.summary,
    outcome: input.outcome,
    ...(input.skipReason ? { skipReason: input.skipReason } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
  }) as Prisma.InputJsonValue
  const skipped = input.outcome === 'skipped'
  await tx.agentTriggerDelivery.update({
    where: { id: input.deliveryId },
    data: skipped
      ? { status: 'skipped', errorMessage: input.skipReason ?? null, nextRetryAt: null, payload }
      // The thread this occurrence was given, stamped in the transaction that queues it.
      : { status: 'delivered', deliveredAt: input.fire.now, errorMessage: null, payload,
        ...(input.threadId ? { runThreadId: input.threadId } : {}) },
  })
  if (!skipped) {
    await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { lastFiredAt: input.fire.now } })
  }
}

/** The delivery settled as skipped, and what the fire answers for it. */
const skip = async (
  tx: Prisma.TransactionClient,
  input: { deliveryId: string; live: LiveInternalEventTrigger; fire: Fire; reason: string },
): Promise<Delivered> => {
  const { deliveryId, fire, live, reason } = input
  await settle(tx, { deliveryId, triggerId: live.id, fire, outcome: 'skipped', skipReason: reason })
  return { triggerId: live.id, deliveryId, threadId: null, outcome: 'skipped', skipReason: reason }
}

const recheckOf = async (
  tx: Prisma.TransactionClient,
  live: LiveInternalEventTrigger,
  fire: Fire,
): Promise<{ row: InternalEventTriggerRow; checked: RecheckOutcome } | { pause: Extract<RecheckOutcome, { kind: 'pause' }> }> => {
  const built = triggerRowOf(live, fire)
  if ('pause' in built) return built
  const checked = await fireHooksFor(fire.entry.name).recheck(tx, {
    entry: fire.entry, trigger: built.row, fire: fire.input, ...fire.authorization,
  })
  if (checked.kind === 'skip' && !Object.hasOwn(fire.entry.skipReasons, checked.reason)) {
    throw new Error(`${fire.entry.name} has no skip reason ${checked.reason}.`)
  }
  return { row: built.row, checked }
}

/**
 * Fold into the kickoff still waiting, or write a new one and claim or pend
 * its run — unless the subject is at its wake limit, when only a fold is
 * allowed and a kickoff a drain took meanwhile leaves nothing to fold into.
 */
const wake = async (
  tx: Prisma.TransactionClient,
  input: { row: InternalEventTriggerRow; fire: Fire; place: InternalEventThreadPlace; deliveryId: string
    launchRevision: string; facts: Record<string, unknown>; foldOnly: boolean },
): Promise<'started' | 'pended' | 'folded' | 'limited'> => {
  const { deliveryId, facts, fire, place, row } = input
  const hooks = fireHooksFor(fire.entry.name)
  const subject = fire.input.subject
  await lockThreadRunSlot(tx, { agentId: row.agentId, threadId: place.threadId })
  const event: InternalEventKickoffEvent = { deliveryId, at: fire.now.toISOString(), payload: fire.payload }
  const pending = await findPendingInternalEventKickoff(tx, {
    agentId: row.agentId, threadId: place.threadId, triggerId: row.id, subjectKey: subject?.key ?? null,
    purpose: fire.entry.purpose, launchRevision: input.launchRevision,
  })
  if (pending) {
    const events = [...pending.kickoff.events, event]
    await tx.message.update({
      where: { id: pending.messageId },
      data: {
        content: hooks.kickoff({ entry: fire.entry, trigger: row, facts, subject, events }),
        metadata: { internalEventKickoff: { ...pending.kickoff, events } } as Prisma.InputJsonValue,
      },
    })
    return 'folded'
  }
  if (input.foldOnly) return 'limited'
  const kickoff = await tx.message.create({
    data: {
      threadId: place.threadId,
      role: 'system',
      content: hooks.kickoff({ entry: fire.entry, trigger: row, facts, subject, events: [event] }),
      metadata: {
        internalEventKickoff: {
          triggerId: row.id, event: fire.entry.name, subjectKey: subject?.key ?? null, events: [event],
        },
      } as Prisma.InputJsonValue,
    },
    select: { id: true },
  })
  // As the agent, and never as a person: not the source's, not the installer.
  // The room's owning team, never `Channel.teamId`: a shared room's is the
  // channel root's hidden system team, which run admission refuses.
  const authorizer = HumanAuthorizationOriginSchema.safeParse(row.config['authorizerOrigin'])
  const actorContext = withActionContext(buildAgentActorContext({
    agentId: row.agentId,
    channelId: place.channel.id,
    effectiveUserId: null,
    ...(authorizer.success ? { authorizerOrigin: authorizer.data } : {}),
    organizationId: row.organizationId,
    projectId: place.channel.projectId,
    source: fire.entry.purpose,
    teamId: await resolveChannelOwningTeamId(tx, { channelId: place.channel.id, organizationId: row.organizationId }),
    threadId: place.threadId,
  }), { internalEventDeliveryId: deliveryId })
  const claim = await claimThreadRunOrPend(tx, {
    agentId: row.agentId,
    threadId: place.threadId,
    pending: {
      actorContext,
      channelId: place.channel.id,
      interactive: false,
      messageId: kickoff.id,
      replyPlacement: 'channel',
      triggerId: row.id,
      triggerDeliveryId: deliveryId,
    },
  })
  if (claim !== 'claimed') return 'pended'
  await startAgentRun(tx, {
    actorContext,
    agentId: row.agentId,
    channelId: place.channel.id,
    messageId: kickoff.id,
    organizationId: row.organizationId,
    purpose: hooks.runPurpose({ entry: fire.entry, facts, subject }),
    threadId: place.threadId,
    triggerDeliveryId: deliveryId,
    triggerId: row.id,
  })
  return 'started'
}

const fireOne = async (
  tx: Prisma.TransactionClient,
  live: LiveInternalEventTrigger,
  fire: Fire,
): Promise<Delivered> => {
  const deliveryId = await insertDelivery(tx, live.id, fire)
  if (!deliveryId) {
    const dedupeKey = internalEventDeliveryKey(fire.entry.name, fire.input.dedupeKey)
    const existing = await tx.agentTriggerDelivery.findUnique({
      where: { triggerId_dedupeKey: { triggerId: live.id, dedupeKey } },
      select: { id: true },
    })
    return { triggerId: live.id, deliveryId: existing?.id ?? '', threadId: null, outcome: 'duplicate' }
  }
  const limited = (): Promise<Delivered> =>
    skip(tx, { deliveryId, live, fire, reason: INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON })
  const allowance = await subjectWakeAllowance(tx, {
    launchRevision: live.launchRevision,
    entry: fire.entry, triggerId: live.id, agentId: live.agentId, subjectKey: fire.input.subject?.key ?? null,
  })
  if (allowance === 'limited') return limited()
  const rechecked = await recheckOf(tx, live, fire)
  const paused = 'pause' in rechecked ? rechecked.pause : rechecked.checked.kind === 'pause' ? rechecked.checked : null
  if (paused) {
    await recordTriggerHealthFailureInTransaction(tx, {
      error: { isReauthorizable: false, message: paused.message, reason: paused.reason },
      triggerId: live.id,
    })
    return skip(tx, { deliveryId, live, fire, reason: paused.reason })
  }
  if (!('row' in rechecked) || rechecked.checked.kind !== 'ok') {
    const reason = 'row' in rechecked && rechecked.checked.kind === 'skip' ? rechecked.checked.reason : 'unknown'
    return skip(tx, { deliveryId, live, fire, reason })
  }
  const { row } = rechecked
  const facts = rechecked.checked.facts
  const hooks = fireHooksFor(fire.entry.name)
  const place = fire.entry.threads === 'fixed'
    ? await fixedThreadPlace(tx, row)
    : await hooks.subjectThread(tx, { entry: fire.entry, trigger: row, fire: fire.input, facts, ...fire.authorization })
  const outcome = await wake(tx, {
    row, fire, place, deliveryId, facts, launchRevision: live.launchRevision, foldOnly: allowance === 'fold_only',
  })
  if (outcome === 'limited') return limited()
  await settle(tx, { deliveryId, triggerId: live.id, fire, outcome, threadId: place.threadId })
  return { triggerId: live.id, deliveryId, threadId: place.threadId, outcome }
}

/**
 * Fire `input.event` inside the source's transaction. Answers `no_trigger`
 * when no enabled trigger listens on the scope (nothing is written), else
 * what each trigger's delivery did. Throws for a programming error — an event
 * not in the catalogue, a payload or summary its schemas refuse, a payload
 * too large, a subject missing or given where the event takes none.
 */
export const fireInternalEvent = async (
  tx: Prisma.TransactionClient,
  input: InternalEventFireInput,
  authorization: InternalEventAuthorization = {},
): Promise<InternalEventFireOutcome> => {
  const entry = internalEventByName(input.event)
  if (!entry) throw new Error(`${input.event} is not an internal event of the catalogue.`)
  const payload = asRecord(entry.payloadSchema.parse(input.payload))
  const summary = asRecord(entry.summarySchema.parse(input.summary))
  const bytes = internalEventPayloadBytes(payload)
  if (bytes > INTERNAL_EVENT_PAYLOAD_MAX_BYTES) throw new InternalEventPayloadTooLarge(entry.name, bytes)
  if ((entry.threads === 'per_subject') !== (input.subject !== null)) {
    throw new Error(`${entry.name} ${entry.threads === 'per_subject' ? 'needs' : 'takes no'} subject.`)
  }
  const scope = input.scope ?? { kind: 'organization' as const, ref: input.organizationId }
  if ((entry.scope?.kind ?? 'organization') !== scope.kind) {
    throw new Error(`${entry.name} is scoped to ${entry.scope?.kind ?? 'organization'}, and was fired for ${scope.kind}.`)
  }
  const live = await findLiveInternalEventTriggers(tx, {
    event: entry.name,
    scopeKind: scope.kind,
    scopeRef: scope.ref,
    ...(input.agentId ? { agentId: input.agentId } : {}),
  })
  if (live.length === 0) return { kind: 'no_trigger' }
  const fire: Fire = { entry, input, payload, summary, now: input.now ?? new Date(), authorization }
  const deliveries: Delivered[] = []
  // Inserting a delivery locks its trigger. Secure all live parents first
  // because a concurrent retirement holds the agent while deleting its rules.
  const agents = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM agents WHERE id = ANY(${live.map((row) => row.agentId)}::uuid[])
      AND deleted_at IS NULL ORDER BY id FOR KEY SHARE`
  // Resume deletes waiting kickoffs under the rule lock. Hold the same
  // lock through both folding and settlement, before entering any run slot.
  // Use the current report thread for moves that kept the launch revision.
  const rules = await tx.$queryRaw<Array<{ id: string; agentId: string; launchRevision: string; reportThreadId: string | null }>>`
    SELECT id, agent_id AS "agentId", launch_revision AS "launchRevision", report_thread_id AS "reportThreadId"
    FROM agent_triggers WHERE id = ANY(${live.map(row => row.id)}::uuid[])
      AND agent_id = ANY(${agents.map(row => row.id)}::uuid[]) AND enabled AND status = 'active'
    ORDER BY id FOR NO KEY UPDATE`
  const current = new Map(rules.map(rule => [rule.id, rule]))
  for (const trigger of live) {
    const rule = current.get(trigger.id)
    if (rule?.agentId !== trigger.agentId || rule.launchRevision !== trigger.launchRevision) continue
    deliveries.push(await fireOne(tx, { ...trigger, reportThreadId: rule.reportThreadId }, fire))
  }
  if (!deliveries.length) return { kind: 'no_trigger' }
  return { kind: 'fired', deliveries }
}
