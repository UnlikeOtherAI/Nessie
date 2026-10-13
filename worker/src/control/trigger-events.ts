import { channelInTeamWhere, selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import type { TriggerEventDispatchJobPayload } from '@nessie/schemas'
import { readMailArrivalRouting, mailArrivalRoutingAllowsTrigger } from './mail-automation-routing.js'
import { queueTriggerRun } from './trigger-run.js'
import { queueWorkflowTriggerRun } from './workflow-trigger-run.js'
import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'
import { canReceiveEmailArrival, loadEmailArrivalOwner } from './comms-arrival-access.js'
import { isNativeMailArrivalEligible } from './comms-mail-automation.js'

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
    }) : null
  if (isMailArrival && !mail) return
  if (isMailArrival && !await isNativeMailArrivalEligible(prisma, input.payload)) return
  // The event's team: the mail account's for an arrival, otherwise the team the
  // event was raised in. Only triggers whose room or installation is in it
  // match — an event of one team never wakes another's automation
  // (docs/standards/team-model.md).
  const eventTeamId = mail?.teamId ?? selectedTeamIdOf(input.actorContext.tenant)
  const routing = mail ? await readMailArrivalRouting(prisma, {
    organizationId: input.actorContext.tenant.organizationId, teamId: mail.teamId,
    ownerUserId: mail.ownerUserId, payload: input.payload,
  }) : null
  if (routing?.action === 'none') return
  const triggers = await prisma.agentTrigger.findMany({
    where: {
      enabled: true,
      status: 'active',
      type: 'event',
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
      id: true,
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

  for (const trigger of triggers) {
    if (routing && !mailArrivalRoutingAllowsTrigger(routing, trigger)) continue
    if (mail && !(await canReceiveEmailArrival(prisma, {
      ownerUserId: mail.ownerUserId,
      organizationId: input.actorContext.tenant.organizationId,
      config: trigger.config,
      targetChannelId: trigger.targetChannelId,
      teamId: mail.teamId,
      workflow: trigger.workflowInstallation !== null,
    }))) continue
    if (!matchesEventTriggerConfig(trigger.config, input.eventType, input.payload)) {
      continue
    }

    const dedupeKey = input.dedupeKey ? `event:${trigger.id}:${input.dedupeKey}` : undefined
    const payload = {
      eventType: input.eventType,
      ...input.payload,
    }

    if (trigger.workflowInstallation) {
      await queueWorkflowTriggerRun(prisma, {
        dedupeKey,
        payload,
        source: input.source,
        trigger: {
          id: trigger.id,
          type: trigger.type,
          workflowInstallation: trigger.workflowInstallation,
        },
      })
      continue
    }

    if (!trigger.agentId || !trigger.agent || !trigger.targetChannelId || !trigger.targetThreadId) {
      continue
    }

    const targetChannelId = trigger.targetChannelId
    const targetThreadId = trigger.targetThreadId
    const agentId = trigger.agentId
    const agent = trigger.agent

    await queueTriggerRun(prisma, {
      dedupeKey,
      payload,
      source: input.source,
      trigger: {
        agent,
        agentId,
        // Its prompt and launch origin, as every other fire path passes them;
        // dropping it ran every event trigger on the generic kickoff.
        config: trigger.config,
        id: trigger.id,
        targetChannelId,
        targetThreadId,
        type: trigger.type,
      },
    })
  }
}
