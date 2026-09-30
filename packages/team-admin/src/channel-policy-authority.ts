import type { PrismaClient } from '@prisma/client'
import {
  freshTeamAuthority,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  isAdminRole,
  UserIdSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { ChannelDecisionPolicyError } from './channel-decision-policy.js'
import { canModifyChannel } from './resource-authority.js'

type PolicyScope = { channelId: string; organizationId: string }

/** Capture references from the authenticated writer, never from a policy body. */
export const captureChannelPolicyAuthorizer = (
  context: AuthorizedActionContext | undefined,
  input: PolicyScope & { userId: string },
): AuthorizedActionContext => {
  if (!context
    || context.actor.actorType !== 'user'
    || context.actor.actorId !== input.userId
    || context.tenant.organizationId !== input.organizationId
    || (context.actionContext.effectiveUserId && context.actionContext.effectiveUserId !== input.userId)) {
    throw new ChannelDecisionPolicyError('Saving a decision policy requires its authenticated human authorizer')
  }
  // Preserve the authenticated team exactly like a schedule's launch origin.
  // Transient session, approval and verification proofs are never standing grants.
  const teamId = context.tenant.teamId ?? context.actionContext.teamId
  return AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: input.userId },
    tenant: {
      organizationId: context.tenant.organizationId,
      ...(context.tenant.projectId ? { projectId: context.tenant.projectId } : {}),
      ...(teamId ? { teamId } : {}),
    },
    actionContext: {
      channelId: input.channelId,
      effectiveUserId: input.userId,
      purpose: 'channel.policy',
      requestId: context.actionContext.requestId,
      ...(teamId ? { teamId } : {}),
      ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
    },
  })
}

/** Rechecked at dispatch AND run start, including pending drains and restarts. */
export const resolveChannelPolicyAuthorizer = async (
  prisma: PrismaClient,
  input: PolicyScope & {
    authorizer: unknown
    target?: { agentId: string; principalUserId?: string | null }
  },
  _deps: ResolveLiveEntitlementsDeps = {},
): Promise<AuthorizedActionContext> => {
  const parsed = AuthorizedActionContextSchema.safeParse(input.authorizer)
  if (!parsed.success) throw new ChannelDecisionPolicyError('The decision policy needs to be saved again to authorize work')
  const context = parsed.data
  const userId = UserIdSchema.safeParse(context.actor.actorId)
  if (!userId.success
    || context.actor.actorType !== 'user'
    || context.tenant.organizationId !== input.organizationId
    || context.actionContext.channelId !== input.channelId
    || context.actionContext.effectiveUserId !== context.actor.actorId
    || context.actionContext.purpose !== 'channel.policy') {
    throw new ChannelDecisionPolicyError('The saved decision policy authorizer does not match this channel')
  }
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== userId.data || authority.scope.teamId !== context.tenant.teamId) {
    throw new ChannelDecisionPolicyError('The policy must retain its original person, Team and source.')
  }
  const identity = context.actionContext.uoaIdentity
  if (identity && (!authority.uoaIdentity || identity.organizationId !== authority.uoaIdentity.organizationId
    || identity.teamId !== authority.uoaIdentity.teamId || identity.subject !== authority.uoaIdentity.subject
    || identity.tokenVersion !== authority.uoaIdentity.tokenVersion)) {
    throw new ChannelDecisionPolicyError('The original policy authorizer has lost its authenticated Team scope.')
  }
  const role = authority.organizationRole
  if (!role) throw new ChannelDecisionPolicyError('The policy authorizer has no current organisation standing.')
  const manageable = await canModifyChannel(prisma, {
    ...input, userId: userId.data, isOrganizationAdmin: isAdminRole(role),
  })
  if (!manageable || manageable.channel.type !== 'standard' || manageable.channel.archivedAt) {
    throw new ChannelDecisionPolicyError('The decision policy authorizer can no longer manage this active channel')
  }
  if (input.target) {
    if (manageable.channel.visibility !== 'public' && !await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId: input.channelId, userId: userId.data } },
      select: { id: true },
    })) {
      throw new ChannelDecisionPolicyError('The decision policy authorizer cannot read this channel; join it first')
    }
    const principalUserId = input.target.principalUserId ?? null
    if (principalUserId && principalUserId !== userId.data) {
      throw new ChannelDecisionPolicyError('A decision policy cannot act as another person’s Personal Assistant')
    }
    const binding = await prisma.agentBinding.findFirst({
      where: {
        agentId: input.target.agentId, channelId: input.channelId, principalUserId,
        agent: { organizationId: input.organizationId, visibility: { not: 'private' } },
      },
      select: { id: true },
    })
    if (!binding) throw new ChannelDecisionPolicyError('The decision policy agent is no longer in this channel')
  }
  // Preserve fresh per-run/thread/task fields supplied by dispatch or resume.
  return { ...context, actor: { ...context.actor, roles: [role] } }
}
