import type { PrismaClient } from '@prisma/client'
import { resolveAgentMailboxAuthority } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { RunContext } from './types.js'

const MAIL_TOOL_IDS = ['email_list', 'email_read', 'email_search', 'email_send']
type ToolPolicy = Record<string, boolean> | null
type MailboxCapability = { channelId: string; enabled: boolean; canSend: boolean; personal: boolean }

/** A run-local capability: never save mailbox consent on a shared agent blueprint. */
export const projectMailboxToolPolicy = (
  policy: ToolPolicy,
  mailbox: MailboxCapability | null,
  channelId: string,
): { toolPolicy: ToolPolicy; withheldToolIds: Set<string> } => {
  const withheldToolIds = new Set(MAIL_TOOL_IDS)
  if (!mailbox?.enabled || (mailbox.personal && mailbox.channelId !== channelId)) {
    return { toolPolicy: policy, withheldToolIds }
  }
  for (const id of MAIL_TOOL_IDS) if (policy?.[id] !== false) withheldToolIds.delete(id)
  // An explicit deny remains authoritative even where the PA's generic policy
  // normally holds every builtin. Revocation is also rechecked before sending.
  if (!mailbox.canSend || policy?.email_send === false) withheldToolIds.add('email_send')
  const toolPolicy = withheldToolIds.has('email_send') ? policy : { ...policy, email_send: true }
  return { toolPolicy, withheldToolIds }
}

export const resolveRunMailboxTools = async (
  prisma: PrismaClient,
  input: { context: RunContext; payload: RunExecuteJobPayload; policy: ToolPolicy;
    enabledToolIds: ReadonlySet<string> },
) => {
  const { context, payload, policy } = input
  const absent = () => projectMailboxToolPolicy(policy, null, context.channel.id)
  if (context.agent.parentAgentId || !MAIL_TOOL_IDS.some((id) => input.enabledToolIds.has(id))) return absent()
  const userId = payload.actorContext.actionContext.effectiveUserId
    ?? context.run.principalUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null)
  const teamId = context.channel.owningTeamId ?? payload.actorContext.tenant.teamId ?? null
  if (!userId || !teamId) return absent()
  const authority = await resolveAgentMailboxAuthority(prisma, {
    agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId, userId, uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
  })
  if (!authority.canRead) return absent()
  const mailbox = await prisma.agentMailbox.findFirst({
    where: { agentId: context.agent.id, organizationId: context.channel.organizationId, teamId,
      principalUserId: authority.principalUserId, deletedAt: null, retiredAt: null, status: 'active' },
    select: { channelId: true, enabled: true, canSend: true },
  })
  return projectMailboxToolPolicy(policy, mailbox && { ...mailbox, personal: authority.principalUserId !== null },
    context.channel.id)
}
