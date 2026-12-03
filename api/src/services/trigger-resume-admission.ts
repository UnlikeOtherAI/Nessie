import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  createUoaHumanAdmission,
  extractTriggerEffectiveUserId,
  extractTriggerLaunchOrigin,
  isJsonRecord,
  type HumanAuthorityAdmission,
} from '@nessie/runtime'
import { HumanAuthorizationOriginSchema, type AgentTriggerType } from '@nessie/schemas'
import { SCHEDULER_TRIGGER_TYPES } from './trigger-shared.js'

export class TriggerResumeError extends Error {
  readonly code = 'TRIGGER_RESUME_BLOCKED'

  constructor(message: string) {
    super(message)
    this.name = 'TriggerResumeError'
  }
}

export const assertTriggerCanResume = async (
  prisma: PrismaClient,
  input: {
    agent: {
      agentKind: 'personal_assistant' | 'shared'
      id: string
      organizationId: string | null
      teamId: string | null
    } | null
    config: unknown
    healthReason: string | null
    organizationId: string
    targetChannelId: string | null
    targetThreadId: string | null
    type: AgentTriggerType
  },
  humanAuthority?: HumanAuthorityAdmission,
): Promise<void> => {
  if (!input.agent || !input.targetChannelId || !input.targetThreadId) {
    throw new TriggerResumeError('Restore this schedule\'s agent and target before resuming it.')
  }
  const thread = await prisma.thread.findFirst({
    where: {
      id: input.targetThreadId,
      channelId: input.targetChannelId,
      channel: { deletedAt: null, organizationId: input.organizationId },
    },
    select: { id: true },
  })
  if (!thread) {
    throw new TriggerResumeError('Restore this schedule\'s target channel before resuming it.')
  }
  if (input.agent.agentKind !== 'personal_assistant') {
    const binding = await prisma.agentBinding.findFirst({
      where: { agentId: input.agent.id, channelId: input.targetChannelId },
      select: { id: true },
    })
    if (!binding) {
      throw new TriggerResumeError('Add the agent back to the target channel before resuming.')
    }
  }

  const config = isJsonRecord(input.config) ? input.config : null
  const hasSavedUser = config !== null && Object.hasOwn(config, 'createdByUserId')
  const hasLaunchOrigin = config !== null && Object.hasOwn(config, 'launchOrigin')
  const userId = extractTriggerEffectiveUserId(config)
  const origin = extractTriggerLaunchOrigin(config)
  const isSchedule = SCHEDULER_TRIGGER_TYPES.includes(input.type)
  if (!userId || !origin) {
    const payer = HumanAuthorizationOriginSchema.safeParse(config?.['authorizerOrigin'])
    if (isSchedule && !hasSavedUser && !hasLaunchOrigin && payer.success) {
      const { organizationId, teamId, userId, uoaIdentity } = payer.data
      if (organizationId !== input.organizationId || input.agent.organizationId !== organizationId
        || (input.agent.teamId !== null && input.agent.teamId !== teamId)
        || await resolveChannelOwningTeamId(prisma, { channelId: input.targetChannelId, organizationId }) !== teamId) {
        throw new TriggerResumeError('Restore this schedule\'s original team and target before resuming.')
      }
      const authority = await (humanAuthority ?? createUoaHumanAdmission(prisma))({
        organizationId, teamId, userId, uoaIdentity,
      })
      if (authority.status === 'unavailable') {
        throw new TriggerResumeError('The person who armed this schedule could not be verified. Try again.')
      }
      if (authority.status !== 'allowed' || (authority.entitlements.kind === 'uoa'
        && !authority.entitlements.teamIds.includes(teamId))) {
        throw new TriggerResumeError('Restore access for the person who armed this schedule before resuming.')
      }
      if (authority.entitlements.kind === 'local' && !await prisma.teamMember.count({ where: { teamId, userId } })) {
        throw new TriggerResumeError('Restore team access for the person who armed this schedule before resuming.')
      }
      return
    }
    const schedulerRequiresOrigin =
      isSchedule
      && config?.['createdViaTool'] !== true
    if (
      hasSavedUser
      || hasLaunchOrigin
      || schedulerRequiresOrigin
      || input.healthReason === 'channel_access_lost'
    ) {
      throw new TriggerResumeError(
        'Repair this schedule\'s saved launch identity before resuming it.',
      )
    }
    return
  }
  if (
    origin.userId !== userId
    || origin.organizationId !== input.organizationId
    || (
      input.agent.organizationId !== null
      && origin.organizationId !== input.agent.organizationId
    )
  ) {
    throw new TriggerResumeError('Repair this schedule\'s saved launch identity before resuming it.')
  }

  const [channelMember, organizationMember, team] = await Promise.all([
    prisma.channelMember.findFirst({
      where: { channelId: input.targetChannelId, userId },
      select: { id: true },
    }),
    prisma.organizationMember.findFirst({
      where: {
        deactivatedAt: null,
        organizationId: input.organizationId,
        userId,
      },
      select: { id: true },
    }),
    origin.teamId
      ? prisma.team.findFirst({
          where: {
            id: origin.teamId,
            ...(origin.projectId ? { projectId: origin.projectId } : {}),
            members: { some: { userId } },
            project: { organizationId: input.organizationId },
          },
          select: { id: true },
        })
      : Promise.resolve({ id: 'no-team-required' }),
  ])
  if (!organizationMember) {
    throw new TriggerResumeError('Restore the person\'s organization access before resuming.')
  }
  if (!team) {
    throw new TriggerResumeError('Restore the person\'s team access before resuming.')
  }
  if (!channelMember) {
    throw new TriggerResumeError('Add the person back to the target channel before resuming.')
  }
}
