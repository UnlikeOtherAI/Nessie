import type { PrismaClient } from '@prisma/client'
import {
  resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import type { RunContext } from './types.js'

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
  uoaIdentity?: UoaSessionIdentity,
  deps: ResolveLiveEntitlementsDeps = {},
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

  const organization = await prisma.organization.findUnique({
    where: { id: context.channel.organizationId }, select: { externalOrgId: true },
  })
  if (organization?.externalOrgId && !uoaIdentity) {
    throw new PersonalAssistantPresencePlacementError()
  }
  const authority = await resolveLiveEntitlementDecision(prisma, {
    organizationId: context.channel.organizationId,
    userId: principalUserId,
    ...(uoaIdentity ? { uoaIdentity } : {}),
  }, deps)
  if (authority.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
  if (authority.status !== 'allowed') throw new PersonalAssistantPresencePlacementError()

  const owningTeamId = context.channel.owningTeamId ?? context.channel.teamId
  let hasTeamEntitlement = false
  if (authority.entitlements.kind === 'uoa') {
    hasTeamEntitlement = authority.entitlements.teamIds.includes(owningTeamId)
  } else {
    hasTeamEntitlement = Boolean(await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId: owningTeamId, userId: principalUserId } },
      select: { userId: true },
    }))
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
  if (!binding || !hasTeamEntitlement) {
    throw new PersonalAssistantPresencePlacementError()
  }
}
