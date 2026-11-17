import { consumeActorHumanAuthority } from './actor-human-authority.js'
import type { UoaAssuranceResolver } from './uoa-assurance-custody.js'
import { isAdminRole } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { isAgentAccessibleToActor } from './agent-access.js'
import { resolveLiveEntitlements, type LiveEntitlements } from './uoa-live-entitlements.js'

export const AGENT_EDIT_AUTHORITY_ERROR_CODES = {
  CORE_CANONICAL_WRITE_REQUIRED: 'AGENT_CORE_CANONICAL_WRITE_REQUIRED',
  MEMBERSHIP_INACTIVE: 'AGENT_EDIT_MEMBERSHIP_INACTIVE',
  NOT_ENTITLED: 'AGENT_EDIT_NOT_ENTITLED',
  OWNERSHIP_FORBIDDEN: 'AGENT_OWNERSHIP_CHANGE_FORBIDDEN',
  OWNER_ONLY: 'AGENT_EDIT_OWNER_ONLY',
  PRIVATE_OWNER_ONLY: 'AGENT_EDIT_PRIVATE_OWNER_ONLY',
  SYSTEM_IMMUTABLE: 'SYSTEM_AGENT_IMMUTABLE',
  TODOS_OWNER_REQUIRED: 'AGENT_TODOS_OWNER_REQUIRED',
} as const

export type AgentEditAuthorityErrorCode =
  (typeof AGENT_EDIT_AUTHORITY_ERROR_CODES)[keyof typeof AGENT_EDIT_AUTHORITY_ERROR_CODES]

export class AgentEditAuthorityError extends Error {
  override readonly name = 'AgentEditAuthorityError'
  constructor(public readonly code: AgentEditAuthorityErrorCode, message: string) {
    super(message)
  }
}

export type AgentEditActor = {
  /** Same-request read facts only; sourceActor mutations always ignore these. */
  readFacts?: AgentEditReadFacts
  organizationId: string
  sourceActor?: AuthorizedActionContext
  assuranceResolver?: UoaAssuranceResolver
  /**
   * The actor's selected team, when the caller has one. A team-owned agent is
   * reached inside it; without one, inside the agent's own team (the caller
   * already found the agent through a team-scoped read).
   */
  teamId?: string | null
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type AgentEditReadFacts = {
  agentId: string; organizationId: string; userId: string; teamId: string | null
  uoaMembershipVerified: boolean; accessible: boolean
  localMembership: { role: string | null; deactivatedAt: Date | null } | null
}

/** Original request/attempt custody is consumed again when editing under product locks. */
export const resolveAgentActorEntitlements = async (
  prisma: PrismaClient | Prisma.TransactionClient, actor: AgentEditActor,
): Promise<LiveEntitlements> => {
  const source = actor.sourceActor
  if (!source) return resolveLiveEntitlements(prisma, {
    organizationId: actor.organizationId, userId: actor.userId, uoaIdentity: actor.uoaIdentity,
  })
  const human = source.actionContext.effectiveUserId
    ?? (source.actor.actorType === 'user' ? source.actor.actorId : undefined)
  const teamId = source.tenant.teamId ?? source.actionContext.teamId
  const original = source.actionContext.uoaIdentity
  const claimed = actor.uoaIdentity
  if (human !== actor.userId || source.tenant.organizationId !== actor.organizationId
    || !teamId || actor.teamId && actor.teamId !== teamId
    || original?.subject !== claimed?.subject || original?.organizationId !== claimed?.organizationId
    || original?.teamId !== claimed?.teamId || original?.tokenVersion !== claimed?.tokenVersion
    || original?.assuranceCredentialId !== claimed?.assuranceCredentialId) return { kind: 'denied' }
  const current = await consumeActorHumanAuthority(prisma, source)
  return current.status === 'allowed' ? current.entitlements : { kind: 'denied' }
}

export type EditableAgentRow = {
  id: string
  organizationId: string | null
  ownerUserId: string | null
  systemManaged: boolean
  visibility: string
}

export type AgentOwnershipState = 'private' | 'person_owned' | 'team_owned' | 'system'

export type AgentEditAuthority = {
  canEdit: boolean
  isLiveOwner: boolean
  isOrgAdmin: boolean
  ownership: AgentOwnershipState
  refusal?: { code: AgentEditAuthorityErrorCode; message: string }
}

export const agentOwnershipState = (agent: EditableAgentRow): AgentOwnershipState => {
  if (agent.systemManaged) return 'system'
  if (agent.visibility === 'private') return 'private'
  return agent.ownerUserId ? 'person_owned' : 'team_owned'
}

export const resolveAgentEditAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AgentEditActor,
  agent: EditableAgentRow,
  verifiedEntitlements?: LiveEntitlements,
): Promise<AgentEditAuthority> => {
  const ownership = agentOwnershipState(agent)
  const deny = (
    code: AgentEditAuthorityErrorCode,
    message: string,
    parts: Pick<AgentEditAuthority, 'isLiveOwner' | 'isOrgAdmin'>,
  ): AgentEditAuthority => ({ canEdit: false, ownership, refusal: { code, message }, ...parts })
  if (ownership === 'system') return deny(
    AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
    'This agent is managed by Nessie itself and cannot be edited.',
    { isLiveOwner: false, isOrgAdmin: false },
  )
  if (agent.organizationId !== actor.organizationId) return deny(
    AGENT_EDIT_AUTHORITY_ERROR_CODES.NOT_ENTITLED,
    'This agent belongs to another team.',
    { isLiveOwner: false, isOrgAdmin: false },
  )
  const entitlements = actor.sourceActor ? await resolveAgentActorEntitlements(prisma, actor)
    : verifiedEntitlements ?? await resolveAgentActorEntitlements(prisma, actor)
  if (
    entitlements.kind === 'denied'
    || entitlements.organizationId !== actor.organizationId
    || entitlements.userId !== actor.userId
  ) return deny(
    AGENT_EDIT_AUTHORITY_ERROR_CODES.MEMBERSHIP_INACTIVE,
    'Your access to this team is not active, so you cannot edit agents in it.',
    { isLiveOwner: false, isOrgAdmin: false },
  )
  const facts = actor.readFacts
  const prepared = !actor.sourceActor && facts?.agentId === agent.id
    && facts.organizationId === actor.organizationId && facts.userId === actor.userId
    && facts.teamId === actor.teamId && facts.uoaMembershipVerified === (entitlements.kind === 'uoa') ? facts : null
  const membership = entitlements.kind === 'local'
    ? prepared ? prepared.localMembership : await prisma.organizationMember.findUnique({
      select: { deactivatedAt: true, role: true },
      where: { organizationId_userId: { organizationId: actor.organizationId, userId: actor.userId } },
    })
    : null
  if (entitlements.kind === 'local' && (!membership || membership.deactivatedAt)) return deny(
    AGENT_EDIT_AUTHORITY_ERROR_CODES.MEMBERSHIP_INACTIVE,
    'Your access to this team is not active, so you cannot edit agents in it.',
    { isLiveOwner: false, isOrgAdmin: false },
  )
  const isOrgAdmin = entitlements.kind === 'uoa'
    ? isAdminRole(entitlements.organizationRole)
    : isAdminRole(membership?.role)
  const isLiveOwner = agent.ownerUserId === actor.userId
  const parts = { isLiveOwner, isOrgAdmin }
  if (ownership === 'private') return isLiveOwner
    ? { canEdit: true, ownership, ...parts }
    : deny(AGENT_EDIT_AUTHORITY_ERROR_CODES.PRIVATE_OWNER_ONLY,
      'This is a private agent. Only the person who owns it can edit it.', parts)
  if (ownership === 'person_owned') return isLiveOwner || isOrgAdmin
    ? { canEdit: true, ownership, ...parts }
    : deny(AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNER_ONLY,
      'This agent is owned by another person; ask them or an organisation owner or admin to change it.', parts)
  if (isOrgAdmin) return { canEdit: true, ownership, ...parts }
  const teamId = actor.teamId !== undefined
    ? actor.teamId
    : (await prisma.agent.findUnique({ where: { id: agent.id }, select: { teamId: true } }))?.teamId ?? null
  const entitled = prepared ? prepared.accessible : await isAgentAccessibleToActor(prisma as PrismaClient, {
    actionContext: { requestId: `agent-edit-authority:${agent.id}`, ...(actor.uoaIdentity ? { uoaIdentity: actor.uoaIdentity } : {}) },
    actor: { actorId: actor.userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: actor.organizationId, ...(teamId ? { teamId } : {}) },
  } as AuthorizedActionContext, agent.id, entitlements)
  return entitled ? { canEdit: true, ownership, ...parts } : deny(
    AGENT_EDIT_AUTHORITY_ERROR_CODES.NOT_ENTITLED,
    'This agent is team-owned, but you cannot reach it from any channel you can see.', parts)
}

export const canEditAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AgentEditActor,
  agent: EditableAgentRow,
): Promise<boolean> => (await resolveAgentEditAuthority(prisma, actor, agent)).canEdit

export const assertAgentEditAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AgentEditActor,
  agent: EditableAgentRow,
  verifiedEntitlements?: LiveEntitlements,
): Promise<AgentEditAuthority> => {
  const authority = await resolveAgentEditAuthority(prisma, actor, agent, verifiedEntitlements)
  if (!authority.canEdit && authority.refusal) {
    throw new AgentEditAuthorityError(authority.refusal.code, authority.refusal.message)
  }
  return authority
}

export type AgentEditPatch = { ownerUserId?: string | null; todosEnabled?: boolean }

export const assertAgentFieldAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AgentEditActor,
  agent: EditableAgentRow & { todosEnabled: boolean },
  patch: AgentEditPatch,
  verifiedEntitlements?: LiveEntitlements,
): Promise<AgentEditAuthority> => {
  const authority = await assertAgentEditAuthority(prisma, actor, agent, verifiedEntitlements)
  const changesOwnership = patch.ownerUserId !== undefined
    && (patch.ownerUserId ?? null) !== agent.ownerUserId
  if (changesOwnership && !(authority.isLiveOwner || authority.isOrgAdmin)) {
    throw new AgentEditAuthorityError(
      AGENT_EDIT_AUTHORITY_ERROR_CODES.OWNERSHIP_FORBIDDEN,
      patch.ownerUserId === null
        ? 'Only this agent’s owner or an organisation owner or admin can release it to the team.'
        : 'Only this agent’s owner or an organisation owner or admin can change who owns it.',
    )
  }
  const changesTodos = patch.todosEnabled !== undefined && patch.todosEnabled !== agent.todosEnabled
  if (changesTodos && !authority.isOrgAdmin) {
    throw new AgentEditAuthorityError(
      AGENT_EDIT_AUTHORITY_ERROR_CODES.TODOS_OWNER_REQUIRED,
      'Only organisation owners or admins can turn an agent’s to-dos on or off.',
    )
  }
  return authority
}
