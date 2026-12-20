import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, buildVisibleAgentWhere, isTeamGuest } from '@nessie/db'
import { isAdminRole, isUoaGuestRole, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { isAgentVisibleToUser } from './agent-access.js'
import { resolveAgentEditAuthority } from './agent-edit-authority.js'
import { resolveLiveEntitlements, type ResolveLiveEntitlementsDeps, type LiveEntitlements } from './uoa-live-entitlements.js'
import { consumeActorHumanAuthority } from './actor-human-authority.js'
import { matchesCapturedHumanAuthority } from './captured-human-authority.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'

export type MailboxAuthorityDeps = ResolveLiveEntitlementsDeps & { liveEntitlements?: LiveEntitlements;
  actorContext?: AuthorizedActionContext }

export type MailboxViewer = {
  agentId: string; organizationId: string; teamId: string | null; userId: string
  uoaIdentity?: UoaSessionIdentity
}

type MailboxReader = { live: Exclude<LiveEntitlements, { kind: 'denied' }>; isOrgAdmin: boolean }

const MAILBOX_AGENT_SELECT = {
  id: true, organizationId: true, ownerUserId: true, systemManaged: true,
  agentKind: true, visibility: true, parentAgentId: true, executionMode: true,
} as const

type MailboxAgent = {
  id: string; organizationId: string | null; ownerUserId: string | null; systemManaged: boolean
  agentKind: string; visibility: string; parentAgentId: string | null; executionMode: string
}

/** The live reader standing in the selected team, or null: identity first, then team membership. */
const resolveMailboxReader = async (
  prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'>,
  deps: MailboxAuthorityDeps,
): Promise<MailboxReader | null> => {
  if (!input.teamId) return null
  let live = deps.liveEntitlements
  if (!live && deps.actorContext && input.uoaIdentity) {
    const expected = { actor: { actorType: 'user' as const, actorId: input.userId },
      tenant: { organizationId: input.organizationId, teamId: input.teamId },
      actionContext: { requestId: 'mailbox-access', uoaIdentity: input.uoaIdentity } } as AuthorizedActionContext
    if (!matchesCapturedHumanAuthority(expected, deps.actorContext)) return null
    const decision = await consumeActorHumanAuthority(prisma, deps.actorContext)
    if (decision.status !== 'allowed') return null
    live = decision.entitlements
  }
  live ??= await resolveLiveEntitlements(prisma, input, deps)
  if (live.kind === 'uoa' && (input.uoaIdentity ? isUoaGuestRole(live.teamRoles[input.uoaIdentity.teamId])
    : Object.values(live.teamRoles).some(isUoaGuestRole) && await isTeamGuest(prisma, input))) return null
  if (live.kind === 'denied' || !liveEntitlementsMatchReader(live, input.organizationId, input.userId, input.teamId)) {
    return null
  }
  if (live.kind === 'local' && !await prisma.teamMember.count({
    where: { teamId: input.teamId, userId: input.userId },
  })) return null
  const member = live.kind === 'local' ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true },
  }) : null
  return { live, isOrgAdmin: isAdminRole(live.kind === 'uoa' ? live.organizationRole : member?.role) }
}

/**
 * Whether this reader may read the agent's mail, and whose mailbox of it that
 * is: a Personal Assistant's or an external program's is the reader's own, a
 * private agent's is its owner's, every other agent's is the team's.
 */
const mailboxReadFor = async (
  agent: MailboxAgent,
  reader: MailboxReader,
  userId: string,
  visible: () => Promise<boolean>,
): Promise<{ canRead: boolean; principalUserId: string | null }> => {
  if (agent.agentKind === 'personal_assistant' || agent.executionMode === 'external_mcp') {
    return { canRead: true, principalUserId: userId }
  }
  if (agent.systemManaged) return { canRead: true, principalUserId: null }
  const canRead = (agent.visibility !== 'private' && reader.isOrgAdmin) || await visible()
  return { canRead, principalUserId: canRead && agent.visibility === 'private' ? agent.ownerUserId : null }
}

/** Live identity, selected team and the agent's own privacy/edit authority. */
export const resolveAgentMailboxAuthority = async (
  prisma: PrismaClient,
  input: MailboxViewer,
  deps: MailboxAuthorityDeps = {},
): Promise<{ canRead: boolean; canManage: boolean; principalUserId: string | null }> => {
  const denied = { canRead: false, canManage: false, principalUserId: null }
  const reader = await resolveMailboxReader(prisma, input, deps)
  if (!reader || !input.teamId) return denied
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(input.teamId, input.userId)] },
    select: MAILBOX_AGENT_SELECT,
  })
  if (!agent || agent.parentAgentId) return denied
  const read = await mailboxReadFor(agent, reader, input.userId, () => isAgentVisibleToUser(prisma,
    { ...input, uoaMembershipVerified: reader.live.kind === 'uoa' }))
  if (!read.canRead) return denied
  const canManage = agent.agentKind === 'personal_assistant' || agent.executionMode === 'external_mcp'
    ? true
    : agent.systemManaged
      ? reader.isOrgAdmin
      : (await resolveAgentEditAuthority(prisma, input, agent, reader.live)).canEdit
  return { canRead: true, canManage, principalUserId: read.principalUserId }
}

export const canReadAgentMailbox = async (
  prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'> & { mailboxId: string },
  deps: MailboxAuthorityDeps = {},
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

/**
 * Every agent mailbox in the selected team this person may read now, decided
 * by the same rule as `canReadAgentMailbox` for the whole team at once: the
 * reach a mail search puts inside its query, resolved before it runs.
 */
export const listReadableAgentMailboxIds = async (
  prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'>,
  deps: MailboxAuthorityDeps = {},
): Promise<string[]> => {
  const reader = await resolveMailboxReader(prisma, input, deps)
  if (!reader || !input.teamId) return []
  const mailboxes = await prisma.agentMailbox.findMany({
    where: {
      organizationId: input.organizationId, teamId: input.teamId, retiredAt: null, deletedAt: null,
      agent: { organizationId: input.organizationId, deletedAt: null, parentAgentId: null,
        AND: [agentWorkingInTeamWhere(input.teamId, input.userId)] },
    },
    select: { id: true, principalUserId: true, agent: { select: MAILBOX_AGENT_SELECT } },
    orderBy: { id: 'asc' },
  })
  // One visibility read for every agent whose decision rests on it.
  const asked = mailboxes.map((mailbox) => mailbox.agent).filter((agent) =>
    agent.agentKind !== 'personal_assistant' && agent.executionMode !== 'external_mcp' && !agent.systemManaged
    && !(agent.visibility !== 'private' && reader.isOrgAdmin))
  const visible = new Set(asked.length === 0 ? [] : (await prisma.agent.findMany({
    where: {
      AND: [buildVisibleAgentWhere({ organizationId: input.organizationId, teamId: input.teamId,
        uoaMembershipVerified: reader.live.kind === 'uoa', userId: input.userId })],
      id: { in: [...new Set(asked.map((agent) => agent.id))] },
    },
    select: { id: true },
  })).map((agent) => agent.id))
  const readable: string[] = []
  for (const mailbox of mailboxes) {
    const read = await mailboxReadFor(mailbox.agent, reader, input.userId, async () => visible.has(mailbox.agent.id))
    if (read.canRead && read.principalUserId === mailbox.principalUserId) readable.push(mailbox.id)
  }
  return readable
}
