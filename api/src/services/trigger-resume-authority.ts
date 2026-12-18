import { projectInTeamWhere, resolveChannelOwningTeamId } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, extractTriggerEffectiveUserId, extractTriggerLaunchOrigin, isJsonRecord,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { HumanAuthorizationOriginSchema, type HumanAuthorizationOrigin } from '@nessie/schemas'
import type { AgentTriggerType } from '../contracts/triggers.js'
import { SCHEDULER_TRIGGER_TYPES } from './trigger-shared.js'

export class TriggerResumeError extends Error {
  readonly code = 'TRIGGER_RESUME_BLOCKED'

  constructor(message: string, readonly statusCode: 409 | 503 = 409) {
    super(message)
    this.name = 'TriggerResumeError'
  }
}

const prepareTeamPayer = async (
  prisma: PrismaClient,
  payer: HumanAuthorizationOrigin,
  input: { organizationId: string; channelId: string; agentTeamId: string | null | undefined; hosted: boolean },
  admission?: HumanAuthorityAdmission,
): Promise<(tx: Prisma.TransactionClient) => Promise<void>> => {
  const { organizationId, teamId, userId, uoaIdentity } = payer
  if (organizationId !== input.organizationId || (input.agentTeamId != null && input.agentTeamId !== teamId)) {
    throw new TriggerResumeError('Restore this schedule\'s original team and target before resuming.')
  }
  if (input.hosted && (!admission || !uoaIdentity)) throw new TriggerResumeError('Reauthorize the saved trigger grant.')
  if (!input.hosted && uoaIdentity) throw new TriggerResumeError('Repair the saved organization binding.')
  const authority = admission ?? createUoaHumanAdmission(prisma)
  const { receipt, decision } = await authority.prepare(payer, { fresh: true })
  if (decision.status === 'unavailable') throw new TriggerResumeError('Could not reach the identity provider. Try again.', 503)
  if (!receipt || decision.status !== 'allowed') {
    throw new TriggerResumeError('Could not verify the person who armed this schedule.')
  }
  return async tx => {
    const live = await authority.consume(tx, payer, receipt)
    if (live.status === 'unavailable' || live.status === 'expired') {
      throw new TriggerResumeError('Could not confirm the saved grant. Try again.', 503)
    }
    if (live.status !== 'allowed' || live.entitlements.userId !== userId
      || live.entitlements.organizationId !== organizationId
      || (input.hosted
        ? live.entitlements.kind !== 'uoa' || !live.entitlements.teamIds.includes(teamId)
        : live.entitlements.kind !== 'local' || !await tx.teamMember.count({ where: { teamId, userId } }))) {
      throw new TriggerResumeError('Restore team access for the person who armed this schedule before resuming.')
    }
    if (await resolveChannelOwningTeamId(tx, { organizationId, channelId: input.channelId }) !== teamId) {
      throw new TriggerResumeError('Restore this schedule\'s original team and target before resuming.')
    }
  }
}

export const prepareTriggerResume = async (
  prisma: PrismaClient,
  input: {
    agent: {
      agentKind: 'personal_assistant' | 'shared'
      id: string
      organizationId: string | null
      teamId?: string | null
    } | null
    config: unknown
    healthReason: string | null
    organizationId: string
    targetChannelId: string | null
    targetThreadId: string | null
    type: AgentTriggerType
  },
  admission?: HumanAuthorityAdmission,
): Promise<((tx: Prisma.TransactionClient) => Promise<void>) | undefined> => {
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
  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!userId || !origin) {
    const isSchedule = SCHEDULER_TRIGGER_TYPES.includes(input.type)
    const payer = HumanAuthorizationOriginSchema.safeParse(config?.['authorizerOrigin'])
    if (isSchedule && !hasSavedUser && !hasLaunchOrigin && payer.success) {
      if (input.agent.organizationId !== input.organizationId) {
        throw new TriggerResumeError('Restore this schedule\'s original team and target before resuming.')
      }
      return prepareTeamPayer(prisma, payer.data, {
        organizationId: input.organizationId, channelId: input.targetChannelId,
        agentTeamId: input.agent.teamId, hosted: Boolean(organization.externalOrgId),
      }, admission)
    }
    const schedulerRequiresOrigin = isSchedule && config?.['createdViaTool'] !== true
    if (
      organization.externalOrgId || hasSavedUser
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

  const checkSavedProject = async (tx: Prisma.TransactionClient) => {
    if (origin.projectId && !await tx.project.count({ where: {
      id: origin.projectId, organizationId: origin.organizationId, deletedAt: null,
      ...projectInTeamWhere(origin.teamId, origin.userId),
    } })) throw new TriggerResumeError('Restore the saved project before resuming.')
  }
  if (organization.externalOrgId) {
    if (!admission || !origin.uoaIdentity) throw new TriggerResumeError('Reauthorize the saved trigger grant.')
    const { receipt, decision } = await admission.prepare(origin, { fresh: true })
    if (decision.status === 'unavailable') throw new TriggerResumeError('Could not reach the identity provider. Try again.', 503)
    if (!receipt || decision.status !== 'allowed') throw new TriggerResumeError('Could not verify the original trigger grant.')
    const channelId = input.targetChannelId
    return async (tx) => {
      const live = await admission.consume(tx, origin, receipt)
      if (live.status === 'unavailable' || live.status === 'expired') {
        throw new TriggerResumeError('Could not confirm the saved grant. Try again.', 503)
      }
      if (live.status !== 'allowed' || live.entitlements.kind !== 'uoa'
        || live.entitlements.userId !== userId || live.entitlements.organizationId !== input.organizationId
        || !live.entitlements.teamIds.includes(origin.teamId)) {
        throw new TriggerResumeError('The original trigger grant is no longer active.')
      }
      await checkSavedProject(tx)
      if (!await tx.channelMember.count({ where: { channelId, userId } })) {
        throw new TriggerResumeError('Add the person back to the target channel before resuming.')
      }
    }
  }
  if (origin.uoaIdentity) throw new TriggerResumeError('Repair the saved organization binding.')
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
  return checkSavedProject
}
