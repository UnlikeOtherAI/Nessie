import type { Agent, AgentMailbox, PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { isAdminRole, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { isAgentVisibleToUser } from './agent-access.js'
import { resolveAgentEditAuthority, type AgentEditReadFacts } from './agent-edit-authority.js'
import { resolveLiveEntitlements, type ResolveLiveEntitlementsDeps, type LiveEntitlements } from './uoa-live-entitlements.js'
import { consumeActorHumanAuthority } from './actor-human-authority.js'
import { matchesCapturedHumanAuthority } from './captured-human-authority.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'

export type MailboxAuthorityDeps = ResolveLiveEntitlementsDeps & { liveEntitlements?: LiveEntitlements;
  preparedRead?: { agent: Agent & { mailboxInTeam: boolean; userVisible: boolean };
    authority: AgentEditReadFacts; teamMember: boolean; mailbox?: AgentMailbox }
  actorContext?: AuthorizedActionContext }

export type MailboxViewer = {
  agentId: string; organizationId: string; teamId: string | null; userId: string
  uoaIdentity?: UoaSessionIdentity
}

/** Live identity, selected team and the agent's own privacy/edit authority. */
export const resolveAgentMailboxAuthority = async (
  prisma: PrismaClient,
  input: MailboxViewer,
  deps: MailboxAuthorityDeps = {},
): Promise<{ canRead: boolean; canManage: boolean; principalUserId: string | null }> => {
  const denied = { canRead: false, canManage: false, principalUserId: null }
  if (!input.teamId) return denied
  let live = deps.liveEntitlements
  if (!live && deps.actorContext && input.uoaIdentity) {
    const expected = { actor: { actorType: 'user' as const, actorId: input.userId },
      tenant: { organizationId: input.organizationId, teamId: input.teamId },
      actionContext: { requestId: 'mailbox-access', uoaIdentity: input.uoaIdentity } } as AuthorizedActionContext
    if (!matchesCapturedHumanAuthority(expected, deps.actorContext)) return denied
    const decision = await consumeActorHumanAuthority(prisma, deps.actorContext)
    if (decision.status !== 'allowed') return denied
    live = decision.entitlements
  }
  live ??= await resolveLiveEntitlements(prisma, input, deps)
  if (!liveEntitlementsMatchReader(live, input.organizationId, input.userId, input.teamId)) return denied
  const candidate = deps.preparedRead
  const facts = candidate?.authority
  const prepared = candidate?.agent.id === input.agentId && candidate.agent.organizationId === input.organizationId
    && !candidate.agent.deletedAt && facts?.agentId === input.agentId && facts.organizationId === input.organizationId
    && facts.userId === input.userId && facts.teamId === input.teamId
    && facts.uoaMembershipVerified === (live.kind === 'uoa') ? candidate : undefined
  if (live.kind === 'local' && !(prepared ? prepared.teamMember : await prisma.teamMember.count({
    where: { teamId: input.teamId, userId: input.userId },
  }))) return denied
  const agent = prepared ? prepared.agent.mailboxInTeam ? prepared.agent : null : await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(input.teamId)] },
    select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true,
      agentKind: true, visibility: true, parentAgentId: true, executionMode: true },
  })
  if (!agent || agent.parentAgentId) return denied
  const member = live.kind === 'local' ? prepared ? prepared.authority.localMembership
    : await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true },
  }) : null
  const isOrgAdmin = isAdminRole(live.kind === 'uoa' ? live.organizationRole : member?.role)
  if (agent.agentKind === 'personal_assistant' || agent.executionMode === 'external_mcp') {
    return { canRead: true, canManage: true, principalUserId: input.userId }
  }
  if (agent.systemManaged) {
    return { canRead: true, canManage: isOrgAdmin,
      principalUserId: null }
  }
  const canRead = (agent.visibility !== 'private' && isOrgAdmin)
    || (prepared ? prepared.agent.userVisible
      : await isAgentVisibleToUser(prisma, { ...input, uoaMembershipVerified: live.kind === 'uoa' }))
  if (!canRead) return denied
  return { canRead, canManage: (await resolveAgentEditAuthority(prisma,
    { ...input, ...(prepared ? { readFacts: prepared.authority } : {}) }, agent, live)).canEdit,
    principalUserId: agent.visibility === 'private' ? agent.ownerUserId : null }
}

export const canReadAgentMailbox = async (
  prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'> & { mailboxId: string },
  deps: MailboxAuthorityDeps = {},
): Promise<boolean> => {
  if (!input.teamId) return false
  const known = deps.preparedRead?.mailbox
  const mailbox = known?.id === input.mailboxId && known.organizationId === input.organizationId
    && known.teamId === input.teamId && !known.retiredAt && !known.deletedAt
    ? known : await prisma.agentMailbox.findFirst({
    where: { id: input.mailboxId, organizationId: input.organizationId, teamId: input.teamId ?? '',
      retiredAt: null, deletedAt: null },
    select: { agentId: true, principalUserId: true },
  })
  if (!mailbox) return false
  const authority = await resolveAgentMailboxAuthority(prisma, { ...input, agentId: mailbox.agentId }, deps)
  return authority.canRead && authority.principalUserId === mailbox.principalUserId
}
