import { channelInTeamWhere, publicEventOccurrenceKey, selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { isJsonRecord, QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { EmailTriggerSourceSchema, type TriggerEventDispatchJobPayload } from '@nessie/schemas'
import { readMailArrivalRouting, mailArrivalRoutingAllowsTrigger } from './mail-automation-routing.js'
import { prepareOpenEventPublisher } from './open-event-publisher.js'
import { queueTriggerRun } from './trigger-run.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import { queueWorkflowTriggerRun } from './workflow-trigger-run.js'
import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'
import { canReceiveEmailArrival, loadEmailArrivalOwner } from './comms-arrival-access.js'
import { readScopedEmailWatch, emailArrivalSenderFacts, emailReceiptPayloads,
  type EmailArrivalReadDeps } from './email-trigger-arrival-matching.js'

const matchesEventTriggerConfig = (
  config: unknown,
  eventType: string,
  payload: Record<string, unknown>,
): boolean => {
  if (!isJsonRecord(config)) {
    return false
  }

  const configuredEvents = Array.isArray(config['events'])
    ? config['events'].filter((value): value is string => typeof value === 'string')
    : []
  if (!configuredEvents.includes(eventType)) {
    return false
  }

  const filter = isJsonRecord(config['filter']) ? config['filter'] : null
  if (!filter) {
    return true
  }

  return Object.entries(filter).every(([key, value]) => payload[key] === value)
}

export const dispatchEventTriggers = async (
  prisma: PrismaClient,
  input: TriggerEventDispatchJobPayload,
  emailArrivalReadDeps: EmailArrivalReadDeps = {},
  humanAuthorityAdmission?: HumanAuthorityAdmission,
  queueJobId?: string,
): Promise<void> => {
  const isMailArrival = input.eventType === EMAIL_RECEIVED_EVENT_TYPE
  const mail = isMailArrival && input.actorContext.actor.actorType === 'user'
    ? await loadEmailArrivalOwner(prisma, {
      connectionId: input.payload['connectionId'],
      source: input.payload['source'],
      ownershipRevision: input.payload['ownershipRevision'],
      teamId: input.actorContext.tenant.teamId,
      organizationId: input.actorContext.tenant.organizationId,
      ownerUserId: input.actorContext.actor.actorId,
    }, { humanAuthorityAdmission }) : null
  if (isMailArrival && !mail) return
  // The event's team: the mail account's for an arrival, otherwise the team the
  // event was raised in. Only triggers whose room or installation is in it
  // match — an event of one team never wakes another's automation
  // (docs/standards/team-model.md).
  const eventTeamId = mail?.teamId ?? selectedTeamIdOf(input.actorContext.tenant)
  const routing = mail ? await readMailArrivalRouting(prisma, {
    organizationId: input.actorContext.tenant.organizationId, teamId: mail.teamId,
    ownerUserId: mail.ownerUserId, payload: input.payload,
  }) : null
  if (routing?.action === 'none' && !routing.ownerWatchers) return
  const triggers = await prisma.agentTrigger.findMany({
    where: {
      ...(input.eventPosition ? { launchRevision: { lte: input.eventPosition } } : {}),
      enabled: true,
      status: 'active',
      type: 'event',
      eventName: null,
      admittedMailboxId: null,
      // An old event cannot exercise authority granted by a later edit. Old
      // queue rows lack an immutable acceptance time and can use only unchanged triggers.
      ...(input.acceptedAt ? { AND: [{ OR: [
        { visibilityChangedAt: null },
        { visibilityChangedAt: { lt: new Date(input.acceptedAt) } },
      ] }] } : { visibilityChangedAt: null }),
      OR: [
        {
          targetChannel: {
            is: {
              organizationId: input.actorContext.tenant.organizationId,
              ...channelInTeamWhere(eventTeamId),
            },
          },
        },
        {
          workflowInstallation: {
            organizationId: input.actorContext.tenant.organizationId,
            ...workflowInstallationInTeamWhere(eventTeamId),
          },
        },
      ],
    },
    select: {
      agent: {
        select: {
          agentKind: true,
          organizationId: true,
          projectId: true,
          teamId: true,
        },
      },
      agentId: true,
      config: true,
      launchRevision: true,
      id: true,
      reportThreadId: true,
      targetChannelId: true,
      targetThreadId: true,
      type: true,
      workflowInstallation: {
        select: {
          active: true,
          channelId: true,
          id: true,
          organizationId: true,
          projectId: true,
          status: true,
          teamId: true,
        },
      },
    },
  })

  const scoped = new Map<string, Awaited<ReturnType<typeof readScopedEmailWatch>>>()
  if (mail && routing) for (const trigger of triggers) {
    if (mailArrivalRoutingAllowsTrigger(routing, trigger) && matchesEventTriggerConfig(trigger.config,
      input.eventType, input.payload) && await canReceiveEmailArrival(prisma, { ownerUserId: mail.ownerUserId,
      organizationId: input.actorContext.tenant.organizationId, config: trigger.config,
      targetChannelId: trigger.targetChannelId, teamId: mail.teamId,
      agentId: trigger.agentId, connectionId: input.payload['connectionId'], source: input.payload['source'],
      workflow: trigger.workflowInstallation !== null })) {
      const watch = await readScopedEmailWatch(prisma, trigger, input.payload)
      if (watch) scoped.set(trigger.id, watch)
    }
  }
  const facts = scoped.size && mail ? await emailArrivalSenderFacts(prisma, { payload: input.payload,
    organizationId: input.actorContext.tenant.organizationId, teamId: mail.teamId,
    userId: mail.ownerUserId }, emailArrivalReadDeps) : null
  const watchedAddresses = new Map<string, Set<string>>()
  for (const trigger of triggers) {
    const watch = scoped.get(trigger.id)
    if (!watch || !trigger.agentId || !trigger.targetThreadId
      || isJsonRecord(trigger.config) && trigger.config['emailReplyBehavior'] === 'automatic' && !watch.approved) continue
    const addresses = watchedAddresses.get(trigger.agentId) ?? new Set<string>()
    addresses.add(watch.address)
    watchedAddresses.set(trigger.agentId, addresses)
  }

  const isPublished = input.source === `event:${input.eventType}`
  if (isPublished && (!queueJobId || input.actorContext.actor.actorType !== 'user')) return
  const occurrence = isPublished && input.dedupeKey
    ? publicEventOccurrenceKey(input.actorContext, input.eventType, input.dedupeKey) : undefined
  const publisher = isPublished && triggers.length ? await prepareOpenEventPublisher({
    organizationId: input.actorContext.tenant.organizationId, teamId: eventTeamId,
    userId: input.actorContext.actor.actorId, uoaIdentity: input.actorContext.actionContext.uoaIdentity,
  }, humanAuthorityAdmission, queueJobId) : undefined

  let failure: { error: unknown } | undefined
  const dispatchMatch = async (dispatch: () => Promise<void | 'scope_changed'>): Promise<void> => {
    try {
      await dispatch()
    } catch (error) {
      // The agent dispatcher has already settled this match as a terminal
      // delivery and written trigger health. Other matches still own the event.
      if (error instanceof TriggerLaunchOriginError) return
      if (!failure || error instanceof QueueRetryAfterError && !(failure.error instanceof QueueRetryAfterError)) {
        failure = { error }
      }
    }
  }
  for (const trigger of triggers) {
    if (routing && !mailArrivalRoutingAllowsTrigger(routing, trigger)) continue
    if (mail && !(await canReceiveEmailArrival(prisma, {
      ownerUserId: mail.ownerUserId,
      organizationId: input.actorContext.tenant.organizationId,
      config: trigger.config,
      targetChannelId: trigger.targetChannelId,
      teamId: mail.teamId,
      agentId: trigger.agentId, connectionId: input.payload['connectionId'], source: input.payload['source'],
      workflow: trigger.workflowInstallation !== null,
    }))) continue
    if (!matchesEventTriggerConfig(trigger.config, input.eventType, input.payload)) {
      continue
    }

    const watch = scoped.get(trigger.id)
    const source = EmailTriggerSourceSchema.safeParse(isJsonRecord(trigger.config) ? trigger.config['emailSource'] : null)
    if (source.success && source.data.senderAccount && !watch) continue
    if (source.success && isJsonRecord(trigger.config) && trigger.config['emailReplyBehavior'] === 'automatic'
      && !watch?.approved) continue
    // A live exact watch replaces the same agent's generic work for its sender.
    // Other recipients and unmatched messages retain their own delivery.
    const receiptPayloads = facts ? emailReceiptPayloads(input.payload, facts, fact => watch
      ? fact.normal && fact.from === watch.address
      : !fact.normal || !fact.from || !watchedAddresses.get(trigger.agentId ?? '')?.has(fact.from)) : [input.payload]
    for (const receiptPayload of receiptPayloads) {
      const suffix = receiptPayload['source'] === 'mailbox' && facts ? `:uid:${String(receiptPayload['uidFrom'])}` : ''
      const dedupeKey = occurrence ? `${occurrence}:${trigger.id}`
        : input.dedupeKey ? `event:${trigger.id}:${input.dedupeKey}${suffix}`
        : queueJobId ? `event-job:${trigger.id}:${queueJobId}${suffix}` : undefined
      const payload = {
        ...receiptPayload,
        eventType: input.eventType,
        ...(watch?.approved ? { emailReplyScopeHash: watch.scopeHash } : {}),
      }

      const { agent, agentId, targetChannelId, targetThreadId, workflowInstallation } = trigger
      if (workflowInstallation) {
        await dispatchMatch(() => queueWorkflowTriggerRun(prisma, {
          publisher, dedupeKey,
          payload,
          source: input.source,
          trigger: { id: trigger.id, launchRevision: trigger.launchRevision, type: trigger.type, workflowInstallation },
        }))
        continue
      }
      if (!agentId || !agent || !targetChannelId || !targetThreadId) continue

      await dispatchMatch(() => queueTriggerRun(prisma, {
        publisher, humanAuthorityAdmission,
        emailArrivalReadDeps,
        dedupeKey,
        payload,
        source: input.source,
        trigger: {
          agent,
          agentId,
          config: trigger.config,
          id: trigger.id,
          reportThreadId: trigger.reportThreadId,
          targetChannelId,
          targetThreadId,
          launchRevision: trigger.launchRevision,
          type: trigger.type,
        },
      }))
    }
  }
  if (failure) throw failure.error
}
