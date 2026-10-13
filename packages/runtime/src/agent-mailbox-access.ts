import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { isAdminRole, type UoaSessionIdentity } from '@nessie/schemas'
import { isAgentVisibleToUser } from './agent-access.js'
import { resolveAgentEditAuthority } from './agent-edit-authority.js'
import { resolveLiveEntitlements, type ResolveLiveEntitlementsDeps } from './uoa-live-entitlements.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'

export type MailboxViewer = {
  agentId: string; organizationId: string; teamId: string | null; userId: string
  uoaIdentity?: UoaSessionIdentity
}

/** Live identity, selected team and the agent's own privacy/edit authority. */
export const resolveAgentMailboxAuthority = async (
  prisma: PrismaClient,
  input: MailboxViewer,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<{ canRead: boolean; canManage: boolean; principalUserId: string | null }> => {
  const denied = { canRead: false, canManage: false, principalUserId: null }
  if (!input.teamId) return denied
  const live = await resolveLiveEntitlements(prisma, { ...input, allowStoredIdentity: true }, deps)
  if (!liveEntitlementsMatchReader(live, input.organizationId, input.userId, input.teamId)) return denied
  if (live.kind === 'local' && !await prisma.teamMember.count({
    where: { teamId: input.teamId, userId: input.userId },
  })) return denied
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(input.teamId)] },
    select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true,
      agentKind: true, visibility: true, parentAgentId: true, executionMode: true },
  })
  if (!agent || agent.parentAgentId) return denied
  const member = live.kind === 'local' ? await prisma.organizationMember.findUnique({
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
    || await isAgentVisibleToUser(prisma, { ...input, uoaMembershipVerified: live.kind === 'uoa' })
  if (!canRead) return denied
  return { canRead, canManage: (await resolveAgentEditAuthority(prisma, input, agent, live)).canEdit,
    principalUserId: agent.visibility === 'private' ? agent.ownerUserId : null }
}

export const canReadAgentMailbox = async (
  prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'> & { mailboxId: string },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<boolean> => {
  if (!input.teamId) return false
  const mailbox = await prisma.agentMailbox.findFirst({
    where: { id: input.mailboxId, organizationId: input.organizationId, teamId: input.teamId ?? '',
      retiredAt: null, deletedAt: null },
    select: { agentId: true, principalUserId: true },
  })
  if (!mailbox) return false
  const authority = await resolveAgentMailboxAuthority(prisma, { ...input, agentId: mailbox.agentId }, deps)
  return authority.canRead && authority.principalUserId === mailbox.principalUserId
}
