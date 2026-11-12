import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { AgentAccessUnavailableError, consumeActorHumanAuthority,
  extractTriggerEffectiveUserId, extractTriggerLaunchOrigin,
  isJsonRecord, prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext,
  type ScheduledTriggerLaunchOrigin } from '@nessie/schemas'
import type { AgentTriggerType } from '../contracts/triggers.js'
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
    sourceActor?: AuthorizedActionContext
    agent: {
      agentKind: 'personal_assistant' | 'shared'
      id: string
      organizationId: string | null
    } | null
    config: unknown
    healthReason: string | null
    organizationId: string
    targetChannelId: string | null
    targetThreadId: string | null
    type: AgentTriggerType
  },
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
  if (!userId || !origin) {
    const schedulerRequiresOrigin =
      SCHEDULER_TRIGGER_TYPES.includes(input.type)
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

  await assertSavedOwnerAdmission(prisma, origin, input.sourceActor)
  const channelMember = await prisma.channelMember.findFirst({
    where: { channelId: input.targetChannelId, userId,
      channel: channelInTeamWhere(origin.teamId) }, select: { id: true },
  })
  if (!channelMember) {
    throw new TriggerResumeError('Add the person back to the target channel before resuming.')
  }
}

/** The saved author is admitted independently of the person pressing Resume. */
const assertSavedOwnerAdmission = async (
  prisma: PrismaClient, origin: ScheduledTriggerLaunchOrigin, reader?: AuthorizedActionContext,
): Promise<void> => {
  const team = await prisma.team.findFirst({ where: {
    id: origin.teamId, ...(origin.projectId ? { projectId: origin.projectId } : {}),
    project: { organizationId: origin.organizationId },
  }, select: { externalOrgId: true, externalTeamId: true,
    project: { select: { organization: { select: { externalOrgId: true } } } } } })
  if (!team) throw new TriggerResumeError('Restore the person\'s team access before resuming.')
  if (team.project.organization.externalOrgId) {
    const saved = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: origin.userId },
      tenant: { organizationId: origin.organizationId, teamId: origin.teamId },
      actionContext: { requestId: 'trigger-resume-owner', uoaIdentity: origin.uoaIdentity },
    })
    const prepared = reader ? await prepareSavedActorHumanAuthority(reader, saved, { fresh: true }) : null
    const current = prepared?.actorContext
      ? await consumeActorHumanAuthority(prisma, prepared.actorContext) : prepared?.decision
    if (current?.status === 'unavailable' || current?.status === 'expired') throw new AgentAccessUnavailableError()
    if (current?.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || current.entitlements.userId !== origin.userId || !current.entitlements.teamIds.includes(origin.teamId)) {
      throw new TriggerResumeError('Repair this schedule\'s saved launch identity before resuming it.')
    }
    return
  }
  if (origin.uoaIdentity || team.externalOrgId || team.externalTeamId) {
    throw new TriggerResumeError('Repair this schedule\'s saved launch identity before resuming it.')
  }
  const member = await prisma.organizationMember.findFirst({ where: {
    organizationId: origin.organizationId, userId: origin.userId, deactivatedAt: null,
    user: { uoaSub: null },
  }, select: { id: true } })
  if (!member) throw new TriggerResumeError('Restore the person\'s organization access before resuming.')
  if (!await prisma.teamMember.count({ where: { teamId: origin.teamId, userId: origin.userId } })) {
    throw new TriggerResumeError('Restore the person\'s team access before resuming.')
  }
}
