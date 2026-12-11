import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { RunContext } from './types.js'
import { presenceSourceFor } from './shared-presence-authority.js'

export class PersonalAssistantPresencePlacementError extends Error {
  override readonly name = 'PersonalAssistantPresencePlacementError'
  readonly code = 'PERSONAL_ASSISTANT_PRESENCE_INVALID_PLACEMENT'

  constructor() {
    super('This Personal Assistant presence is no longer active in the channel.')
  }
}

/**
 * A queued run can outlive a channel leave or owner deactivation. Verify the
 * exact principal binding immediately before inference so an old queue item
 * cannot keep acting after placement consent has been withdrawn.
 */
export const assertPersonalAssistantPresenceRunPlacement = async (
  prisma: PrismaClient,
  context: RunContext,
  actor?: AuthorizedActionContext,
): Promise<void> => {
  const principalUserId = context.run.principalUserId
  if (!principalUserId) return

  const source = context.agent.parentAgentId ? await prisma.agent.findFirst({
    where: {
      id: context.agent.parentAgentId, agentKind: 'personal_assistant',
      organizationId: context.channel.organizationId, deletedAt: null,
    }, select: { id: true },
  }) : null
  if ((context.agent.agentKind !== 'personal_assistant' && !source)
    || context.channel.systemChannelType === 'personal_assistant') {
    throw new PersonalAssistantPresencePlacementError()
  }

  const binding = await prisma.agentBinding.findFirst({
    where: {
      agentId: source?.id ?? context.agent.id,
      channelId: context.channel.id,
      principalUserId,
      channel: {
        members: { some: { userId: principalUserId } },
        organizationId: context.channel.organizationId,
      },
    },
    select: { id: true },
  })
  if (!binding) throw new PersonalAssistantPresencePlacementError()
  const verified = actor && presenceSourceFor(actor)
  if (verified?.owner.actionContext.uoaIdentity && verified.placement.runId === context.run.id
    && verified.placement.bindingId === binding.id) return
  const activeMembership = await prisma.organizationMember.findFirst({
    where: {
      deactivatedAt: null,
      organizationId: context.channel.organizationId,
      userId: principalUserId,
    },
    select: { id: true },
  })
  if (!activeMembership) {
    throw new PersonalAssistantPresencePlacementError()
  }
}
