import { selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentTriggerRecord, AgentTriggerType, AuthorizedActionContext } from '@nessie/schemas'

import {
  ensureWebhookConfig,
  mapTriggerRecord,
  normalizeNextRunAt,
  SCHEDULER_TRIGGER_TYPES,
  TRIGGER_ADMIN_AUDIENCE,
} from './trigger-core.js'
import { stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { workflowTriggerTypeRefusal } from './trigger-type-availability.js'

/**
 * The one workflow-trigger write used by both the Admin route and an agent
 * acting for an owner. A workflow schedule belongs to an installation, not to
 * the template's designer-only trigger markers.
 *
 * `authorUserId` is the person who set it up — the owner clicking, or the
 * person an agent was acting for — recorded in `config.authorUserId` exactly
 * as an agent trigger's is. Authorship only: a workflow fire still runs as
 * the installation with no person attached, and nothing reads this as the
 * identity it acts as (docs/standards/ticket-work.md).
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
  trusted: { authorUserId?: string; actorContext: AuthorizedActionContext },
): Promise<AgentTriggerRecord | null> => {
  // The surfaces refuse an agent-only type with its own sentence first; this
  // is the floor under them, before anything is read or written.
  if (workflowTriggerTypeRefusal(input.type)) return null
  const clientConfig = {
    ...stripServerOwnedTriggerConfig(input.config),
    ...(trusted.authorUserId ? { authorUserId: trusted.authorUserId } : {}),
  }
  const config = input.type === 'webhook'
    ? ensureWebhookConfig(clientConfig)
    : clientConfig
  const nextRunAt = normalizeNextRunAt({
    config,
    nextRunAt: input.nextRunAt,
    type: input.type,
  })

  if (SCHEDULER_TRIGGER_TYPES.includes(input.type) && !nextRunAt) {
    return null
  }

  const installation = await prisma.workflowInstallation.findFirst({
    where: { id: workflowInstallationId, organizationId: trusted.actorContext.tenant.organizationId,
      ...workflowInstallationInTeamWhere(selectedTeamIdOf(trusted.actorContext.tenant)) },
    select: { id: true },
  })
  if (!installation) return null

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
