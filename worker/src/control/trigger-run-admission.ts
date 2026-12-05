import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  prepareActorHumanAuthority,
  activeTeamMatchesAttribution, createUoaHumanAdmission, type HumanAuthorityAdmission,
  loadLedgerIdentitySettings,
  loadLedgerUoaIdentity,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AgentTriggerType } from '@nessie/schemas'
import { canReadDashboardConversation } from '@nessie/dashboard'

import {
  assertTriggerExecutionOriginTenant,
  resolveTriggerExecutionOrigin,
  TriggerLaunchOriginError,
  type TriggerExecutionOrigin,
} from './trigger-origin.js'

// Whether this deployment signs Ledger calls is deployment state, not a
// per-trigger decision. Read it once, exactly as the run dispatcher does.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

export type TriggerRunAdmissionInput = {
  agent: {
    agentKind: 'personal_assistant' | 'shared'
    organizationId: string | null
    projectId: string | null
    teamId: string | null
  }
  agentId: string
  config?: unknown
  targetChannelId: string
  targetThreadId: string
  triggerType: AgentTriggerType
}

export type TriggerRunAdmission = {
  executionOrigin: TriggerExecutionOrigin
  isPersonalAssistantTrigger: boolean
  hosted: boolean
  consumeHostedAuthority?: (tx: Prisma.TransactionClient) => Promise<boolean>
}

/**
 * Recheck every durable authority a trigger fire relies on.
 *
 * This is intentionally stricter than ordinary public-channel browsing. A
 * scheduled post is unattended authority captured from a person and an agent:
 * both must remain explicitly present in the destination roster. Removing
 * either principal therefore stops the schedule even though an active
 * organisation member may still browse and post manually in a public room.
 */
export const assertTriggerRunAdmission = async (
  prisma: PrismaClient,
  input: TriggerRunAdmissionInput,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
  options: { prepareForCommit?: boolean } = {},
): Promise<TriggerRunAdmission> => {
  const isPersonalAssistantTrigger = input.agent.agentKind === 'personal_assistant'
  const thread = await prisma.thread.findUnique({
    where: { id: input.targetThreadId },
    select: {
      channel: {
        select: {
          deletedAt: true,
          dashboardId: true,
          organizationId: true,
          systemChannelType: true,
          type: true,
          visibility: true,
        },
      },
      channelId: true,
    },
  })
  if (
    !thread
    || thread.channelId !== input.targetChannelId
    || thread.channel.deletedAt !== null
  ) {
    throw new TriggerLaunchOriginError(
      'agent_channel_access_lost',
      'its target channel or thread no longer exists',
    )
  }

  // A PA delegates its owner's authority and is not an ordinary shared-agent
  // channel member. Only that binding check is exempted; its owner is checked
  // below under the same human-membership rule as every saved launcher.
  if (!isPersonalAssistantTrigger) {
    const binding = await prisma.agentBinding.findFirst({
      where: {
        agentId: input.agentId,
        channelId: input.targetChannelId,
      },
      select: { id: true },
    })
    if (!binding) {
      throw new TriggerLaunchOriginError(
        'agent_channel_access_lost',
        'its agent is no longer in the target channel',
      )
    }
  }

  const executionOrigin = resolveTriggerExecutionOrigin({
    agent: input.agent,
    channelOrganizationId: thread.channel.organizationId,
    config: input.config,
    triggerType: input.triggerType,
  })
  // A local member who lost org or team access needs that access restored.
  // Classify it before identity admission, which otherwise reports every
  // local membership denial as a reauthorization problem.
  const organization = await prisma.organization.findUnique({
    where: { id: executionOrigin.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new TriggerLaunchOriginError('launch_origin_invalid',
    'its saved organization no longer exists')
  const hosted = Boolean(organization.externalOrgId)
  if (!hosted) await assertTriggerExecutionOriginTenant(prisma, executionOrigin)
  // The payer proves standing independently of the effective resource user.
  const payer = executionOrigin.authorizer
  const authorityUserId = executionOrigin.userId ?? payer?.userId
  const scope = authorityUserId && executionOrigin.teamId
    ? {
      organizationId: executionOrigin.organizationId, teamId: executionOrigin.teamId,
      userId: authorityUserId, uoaIdentity: executionOrigin.uoaIdentity ?? payer?.uoaIdentity,
    } : null
  const admission = scope ? humanAuthorityAdmission ?? createUoaHumanAdmission(prisma) : null
  const prepared = scope && admission && hosted && options.prepareForCommit
    ? await admission.prepare(scope, { fresh: true }) : null
  const authority = prepared?.decision ?? (scope && admission ? await admission(scope) : null)
  if (authority?.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (authorityUserId && authority?.status !== 'allowed') {
    throw new TriggerLaunchOriginError('uoa_identity_unverifiable', payer
      ? 'the person who set it up can no longer authorize it' : 'its original authorization is no longer valid')
  }
  if (hosted) await assertTriggerExecutionOriginTenant(prisma, executionOrigin,
    authority?.status === 'allowed' ? authority.entitlements : undefined)
  if (thread.channel.dashboardId && !await prisma.dashboard.findFirst({
    where: { id: thread.channel.dashboardId, organizationId: executionOrigin.organizationId, archivedAt: null },
    select: { id: true },
  })) {
    throw new TriggerLaunchOriginError('channel_access_lost',
      'its dashboard is archived or no longer exists')
  }
  const dashboardActor = thread.channel.dashboardId && executionOrigin.userId && executionOrigin.teamId
    ? AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: executionOrigin.userId },
      tenant: { organizationId: executionOrigin.organizationId, teamId: executionOrigin.teamId },
      actionContext: { requestId: 'dashboard-trigger-admission',
        ...(executionOrigin.uoaIdentity ? { uoaIdentity: executionOrigin.uoaIdentity } : {}) } }) : undefined
  const carriedDashboardActor = dashboardActor && humanAuthorityAdmission
    ? (await prepareActorHumanAuthority(humanAuthorityAdmission, dashboardActor)).actorContext : dashboardActor
  if (thread.channel.dashboardId && (!executionOrigin.userId
    || !await canReadDashboardConversation(prisma, {
      sourceActor: carriedDashboardActor,
      dashboardId: thread.channel.dashboardId, userId: executionOrigin.userId,
      organizationId: executionOrigin.organizationId, teamId: executionOrigin.teamId ?? '',
      uoaIdentity: executionOrigin.uoaIdentity,
    }))) {
    throw new TriggerLaunchOriginError('channel_access_lost',
      'its saved user can no longer open the dashboard')
  }

  // Pre-flight exactly the Ledger identity the run would sign with. A schedule
  // that can never authenticate stops here instead of creating a doomed run.
  if (ledgerSigningConfigured && executionOrigin.userId) {
    const identity = executionOrigin.uoaIdentity
      ? await loadLedgerUoaIdentity(prisma, {
          actorId: executionOrigin.userId,
          actorType: 'user',
          organizationId: executionOrigin.organizationId,
          uoaIdentity: executionOrigin.uoaIdentity,
          userId: executionOrigin.userId,
        })
      : null
    if (!identity) {
      throw new TriggerLaunchOriginError(
        'uoa_identity_unverifiable',
        'its saved UnlikeOtherAI identity is missing or no longer valid',
      )
    }
    const teamMatches = await activeTeamMatchesAttribution(
      prisma,
      {
        actorId: executionOrigin.userId,
        actorType: 'user',
        organizationId: executionOrigin.organizationId,
        ...(executionOrigin.teamId ? { teamId: executionOrigin.teamId } : {}),
        userId: executionOrigin.userId,
      },
      identity,
    )
    if (!teamMatches) {
      throw new TriggerLaunchOriginError(
        'uoa_identity_unverifiable',
        'its saved UnlikeOtherAI team no longer maps to its team',
      )
    }
  }

  if (executionOrigin.userId) {
    const membership = await prisma.channelMember.findFirst({
      where: {
        channelId: input.targetChannelId,
        userId: executionOrigin.userId,
      },
      select: { userId: true },
    })
    if (!membership) {
      throw new TriggerLaunchOriginError(
        'channel_access_lost',
        'its saved user is no longer a member of the target channel',
      )
    }
  }

  const receipt = prepared?.receipt
  return { executionOrigin, isPersonalAssistantTrigger, hosted,
    ...(scope && admission && receipt ? { consumeHostedAuthority: async (tx: Prisma.TransactionClient) => {
      const current = await admission.consume(tx, scope, receipt)
      if (current.status === 'unavailable' || current.status === 'expired') throw new HumanAuthorityDeferredError('unavailable')
      return current.status === 'allowed'
    } } : {}),
  }
}

export const isAgentChannelAdmissionError = (error: unknown): boolean =>
  error instanceof TriggerLaunchOriginError
  && error.reason === 'agent_channel_access_lost'
