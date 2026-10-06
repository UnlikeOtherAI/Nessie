import { Prisma, type PrismaClient } from '@prisma/client'
import {
  ScheduledTriggerLaunchOriginSchema,
  type AgentTriggerRecord,
  type AgentTriggerType,
  type ScheduledTriggerLaunchOrigin,
} from '@nessie/schemas'

import {
  ensureWebhookConfig,
  mapTriggerRecord,
  normalizeNextRunAt,
  SCHEDULER_TRIGGER_TYPES,
  TRIGGER_ADMIN_AUDIENCE,
} from './trigger-core.js'
import { stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { isLaunchOriginTeamMember } from './trigger-launch-origin.js'
import { workflowTriggerTypeRefusal } from './trigger-type-availability.js'

/**
 * The launch identity to stamp on a workflow trigger that has none, or nothing.
 *
 * A fire has no session, and a workflow has no agent whose standing could
 * stand in, so a step that Ledger signs as a person — a classifier, a web
 * search — needs the person who armed the trigger. It is the same pair a
 * schedule stores (`createdByUserId` with `launchOrigin`), taken only from the
 * live session of whoever is saving the trigger, in the trigger's organisation
 * and in a team they belong to. Anything else stores nothing, and such a step
 * then fails and says the trigger names nobody.
 *
 * Creating a trigger and saving one that predates capture both come through
 * here. A trigger that already names a person is left exactly as it is: who a
 * trigger signs as never changes as a side effect of somebody else's edit.
 */
export const resolveWorkflowTriggerLaunchIdentity = async (
  prisma: PrismaClient,
  input: {
    config: Record<string, unknown>
    launchOrigin: ScheduledTriggerLaunchOrigin | undefined
    organizationId: string
  },
): Promise<Record<string, unknown>> => {
  if (Object.hasOwn(input.config, 'createdByUserId') || Object.hasOwn(input.config, 'launchOrigin')) return {}
  const parsed = ScheduledTriggerLaunchOriginSchema.safeParse(input.launchOrigin)
  if (!parsed.success || parsed.data.organizationId !== input.organizationId) return {}
  if (!await isLaunchOriginTeamMember(prisma, parsed.data)) return {}
  return { createdByUserId: parsed.data.userId, launchOrigin: parsed.data }
}

/**
 * The one workflow-trigger write used by both the Admin route and an agent
 * acting for an owner. A workflow schedule belongs to an installation, not to
 * the template's designer-only trigger markers.
 *
 * `authorUserId` is the person who set it up — the owner clicking, or the
 * person an agent was acting for — recorded in `config.authorUserId` exactly
 * as an agent trigger's is. Authorship only: nothing reads it as an identity.
 *
 * `launchOrigin` is that person's live identity, captured the way a schedule's
 * is (`captureScheduledLaunchOrigin`) and stamped as `createdByUserId` with
 * it. It is read: a step of the fired run that Ledger signs as a person — a
 * classifier, a web search — is attributed to and signed as that person,
 * re-checked when the step runs (docs/standards/personal-assistant-tools.md).
 * It is not a grant. A workflow fire still acts as its installation, and the
 * origin changes nothing about what the run may read or do.
 */
export const createWorkflowTrigger = async (
  prisma: PrismaClient,
  workflowInstallationId: string,
  input: {
    config?: Record<string, unknown>
    description?: string
    enabled?: boolean
    name?: string
    nextRunAt?: string
    type: AgentTriggerType
  },
  trusted: { authorUserId?: string; launchOrigin?: ScheduledTriggerLaunchOrigin } = {},
): Promise<AgentTriggerRecord | null> => {
  // The surfaces refuse an agent-only type with its own sentence first; this
  // is the floor under them, before anything is read or written.
  if (workflowTriggerTypeRefusal(input.type)) return null
  const clientConfig = {
    ...stripServerOwnedTriggerConfig(input.config),
    ...(trusted.authorUserId ? { authorUserId: trusted.authorUserId } : {}),
  }
  const unsignedConfig = input.type === 'webhook'
    ? ensureWebhookConfig(clientConfig)
    : clientConfig
  const nextRunAt = normalizeNextRunAt({
    config: unsignedConfig,
    nextRunAt: input.nextRunAt,
    type: input.type,
  })

  if (SCHEDULER_TRIGGER_TYPES.includes(input.type) && !nextRunAt) {
    return null
  }

  const installation = await prisma.workflowInstallation.findUnique({
    where: { id: workflowInstallationId },
    select: { id: true, organizationId: true },
  })
  if (!installation) return null

  const config = {
    ...unsignedConfig,
    ...await resolveWorkflowTriggerLaunchIdentity(prisma, {
      config: unsignedConfig,
      launchOrigin: trusted.launchOrigin,
      organizationId: installation.organizationId,
    }),
  }
  const trigger = await prisma.agentTrigger.create({
    data: {
      workflowInstallationId,
      type: input.type,
      enabled: input.enabled ?? true,
      status: input.enabled === false ? 'paused' : 'active',
      name: input.name,
      description: input.description,
      config: config as Prisma.InputJsonValue,
      nextRunAt: nextRunAt ?? undefined,
    },
  })

  return mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)
}
