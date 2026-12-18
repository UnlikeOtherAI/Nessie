import type { Prisma, PrismaClient } from '@prisma/client'
import {
  InternalEventDeliveryPayloadSchema,
  InternalEventScopeKindSchema,
  internalEventByName,
  internalEventKickoffOf,
  type InternalEventDefinition,
  type InternalEventKickoffMetadata,
} from '@nessie/schemas'

import {
  fireHooksFor,
  type InternalEventFireInput,
  type InternalEventAuthorization,
  type InternalEventTriggerRow,
} from './internal-event-hooks.js'

/**
 * An internal event's wake as its run starts (docs/standards/internal-events.md
 * → "When the run starts"): the kickoff the run was queued with, the trigger
 * as it is now, and the fire as the recheck needs it — rebuilt from the
 * kickoff's own record, since the source's call is long gone. The run-start
 * admission rechecks it; the kickoff is rendered again from it, so a wake that
 * waited behind another run is told the state of now.
 */

type Kickoff = InternalEventKickoffMetadata['internalEventKickoff']

export type InternalEventWake = {
  entry: InternalEventDefinition
  kickoff: Kickoff
  row: InternalEventTriggerRow
  fire: InternalEventFireInput
  /** The trigger is still switched on: a person's pause since the fire stops the run. */
  live: boolean
}

type Reader = Pick<Prisma.TransactionClient, 'agentTrigger' | 'agentTriggerDelivery' | 'thread'>

/** The wake a kickoff message stands for, or null for any other message. */
export const loadInternalEventWake = async (
  client: Reader,
  input: { metadata: unknown; agentId: string; threadId: string },
): Promise<InternalEventWake | null> => {
  const kickoff = internalEventKickoffOf(input.metadata)
  const entry = kickoff ? internalEventByName(kickoff.event) : null
  if (!kickoff || !entry) return null
  const trigger = await client.agentTrigger.findFirst({
    where: { id: kickoff.triggerId, agentId: input.agentId },
    select: {
      agentId: true, config: true, enabled: true, id: true, scopeKind: true, scopeRef: true, status: true,
      targetChannelId: true, targetThreadId: true, reportThreadId: true, agent: { select: { organizationId: true } },
    },
  })
  const organizationId = trigger?.agent?.organizationId
  if (!trigger?.agentId || !trigger.targetChannelId || !organizationId) return null
  const last = kickoff.events[kickoff.events.length - 1]!
  const [delivery, thread] = await Promise.all([
    client.agentTriggerDelivery.findUnique({
      where: { id: last.deliveryId },
      select: { dedupeKey: true, payload: true },
    }),
    client.thread.findUnique({ where: { id: input.threadId }, select: { title: true } }),
  ])
  const envelope = InternalEventDeliveryPayloadSchema.safeParse(delivery?.payload)
  const prefix = `ie:${entry.name}:`
  const scopeKind = InternalEventScopeKindSchema.safeParse(trigger.scopeKind)
  const config = trigger.config && typeof trigger.config === 'object' && !Array.isArray(trigger.config)
    ? trigger.config as Record<string, unknown>
    : {}
  const installed = config['installedByUserId']
  return {
    entry,
    kickoff,
    live: trigger.enabled && trigger.status === 'active',
    row: {
      id: trigger.id,
      agentId: trigger.agentId,
      organizationId,
      config,
      targetChannelId: trigger.targetChannelId,
      targetThreadId: trigger.targetThreadId,
      reportThreadId: trigger.reportThreadId,
      installedByUserId: typeof installed === 'string' ? installed : null,
    },
    fire: {
      event: entry.name,
      organizationId,
      scope: scopeKind.success && scopeKind.data !== 'organization' && trigger.scopeRef
        ? { kind: scopeKind.data, ref: trigger.scopeRef }
        : null,
      subject: kickoff.subjectKey ? { key: kickoff.subjectKey, label: thread?.title ?? kickoff.subjectKey } : null,
      dedupeKey: delivery?.dedupeKey?.startsWith(prefix) ? delivery.dedupeKey.slice(prefix.length) : last.deliveryId,
      payload: last.payload,
      summary: envelope.success ? envelope.data.summary : {},
      agentId: trigger.agentId,
    },
  }
}

/**
 * Every delivery folded into a wake that will not run, settled `skipped` with
 * the reason the run-start recheck gave — so the trigger's page says why the
 * agent did nothing rather than that it started.
 */
export const skipInternalEventWake = async (
  tx: Prisma.TransactionClient,
  wake: InternalEventWake,
  reason: string,
): Promise<void> => {
  for (const { deliveryId } of wake.kickoff.events) {
    const delivery = await tx.agentTriggerDelivery.findUnique({ where: { id: deliveryId }, select: { payload: true } })
    const envelope = InternalEventDeliveryPayloadSchema.safeParse(delivery?.payload)
    if (!envelope.success) continue
    await tx.agentTriggerDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'skipped',
        errorMessage: reason,
        payload: InternalEventDeliveryPayloadSchema.parse({
          ...envelope.data, outcome: 'skipped', skipReason: reason,
        }) as Prisma.InputJsonValue,
      },
    })
  }
}

/**
 * A kickoff as its run starts: rendered again through the event's hook from
 * the trigger and the facts as they are now, and written back, so the thread
 * keeps what the run was told. Null for any message that is not an internal
 * event's kickoff for this agent in this thread, which then runs on its own
 * content.
 */
export const rerenderInternalEventKickoff = async (
  prisma: PrismaClient,
  input: { messageId: string; metadata: unknown; agentId: string; threadId: string },
  authorization: InternalEventAuthorization = {},
): Promise<string | null> => {
  const wake = await loadInternalEventWake(prisma, input)
  if (!wake) return null
  const hooks = fireHooksFor(wake.entry.name)
  const checked = await hooks.recheck(prisma, {
    entry: wake.entry, trigger: wake.row, fire: wake.fire, atRunStart: true, ...authorization,
  })
  const content = hooks.kickoff({
    entry: wake.entry,
    trigger: wake.row,
    facts: checked.kind === 'ok' ? checked.facts : {},
    subject: wake.fire.subject,
    events: wake.kickoff.events,
  })
  await prisma.message.update({ where: { id: input.messageId }, data: { content } })
  return content
}
