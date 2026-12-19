import { channelInTeamWhere } from '@nessie/db'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { extractTriggerLaunchOrigin, isJsonRecord, PreparedUoaReadExpired } from '@nessie/runtime'
import { mailAutomationTeamSettings, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveExecutionTarget } from './trigger-core.js'
import { prepareEmailTriggerAuthority } from './email-trigger-authority.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import { lockLiveAgent } from './agent-source-transaction.js'

/** Match standing trigger admission: browsing a public room does not authorize unattended posts into it. */
export const assertMailRoutingLaunchMember = async (tx: Prisma.TransactionClient,
  channelId: string, userId: string,
): Promise<void> => {
  if (!await tx.channelMember.findFirst({ where: { channelId, userId }, select: { userId: true } })) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED',
      `The saved launch person must join this channel before email setup can run. Open /channels/${channelId} to join.`, 409)
  }
}

export const resolveMailRoutingDestination = async (
  tx: Prisma.TransactionClient, input: { agentId: string; organizationId: string; teamId: string; userId: string;
    launchUserId?: string; destination: { targetChannelId?: string | null; targetThreadId?: string | null } },
) => {
  const target = await resolveExecutionTarget(tx, input.agentId, input.destination)
  const channel = target && await tx.channel.findFirst({ where: { id: target.channelId,
    organizationId: input.organizationId, deletedAt: null, archivedAt: null,
    AND: [channelInTeamWhere(input.teamId, input.userId), { OR: [{ visibility: 'public' },
      { members: { some: { userId: input.userId } } }] }] }, select: { id: true } })
  if (!target || !channel) throw new EmailTriggerSetupError('EMAIL_TRIGGER_DESTINATION_UNAVAILABLE',
    'Choose a readable channel in this team where the agent is already bound.')
  await assertMailRoutingLaunchMember(tx, target.channelId, input.launchUserId ?? input.userId)
  return target
}

/** One existing trigger writer, run under its account lock and the same prepared selected-team proof. */
export const withMailRoutingDestination = async <T>(prisma: PrismaClient,
  input: { triggerId: string; agentId: string; organizationId: string; config: unknown;
    actorContext?: AuthorizedActionContext;
    destination: { targetChannelId?: string | null; targetThreadId?: string | null } },
  write: (tx: Prisma.TransactionClient, target: { channelId: string; threadId: string }) => Promise<T>,
): Promise<T> => {
  const route = isJsonRecord(input.config) && isJsonRecord(input.config['mailboxRouting'])
    ? input.config['mailboxRouting'] : null
  const actor = input.actorContext
  const origin = extractTriggerLaunchOrigin(input.config)
  if (!actor || !origin || !route || typeof route['teamId'] !== 'string' || typeof route['accountId'] !== 'string'
    || (route['source'] !== 'mailbox' && route['source'] !== 'provider')) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'Current email setup scope is unavailable.', 404)
  }
  const teamId = route['teamId'], accountId = route['accountId']
  const viewer = { organizationId: input.organizationId, teamId, userId: actor.actor.actorId, isManager: true }
  const authority = await prepareEmailTriggerAuthority(prisma, viewer, actor)
  return prisma.$transaction(async tx => {
    if (route['source'] === 'mailbox') {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${accountId}::uuid FOR UPDATE`
    } else await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${accountId}::uuid FOR UPDATE`
    if (!await lockLiveAgent(tx, input.agentId)) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'Current email setup scope is unavailable.', 404)
    }
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${input.triggerId}::uuid FOR UPDATE`
    const current = await authority.viewer(tx as unknown as PrismaClient).catch(error => {
      if (error instanceof PreparedUoaReadExpired) throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
        'Current email authority must be refreshed. Try again.', 503)
      throw error
    })
    if (!current) throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'Current email access is unavailable.', 404)
    const account = route['source'] === 'mailbox'
      ? await tx.mailboxConnection.findFirst({ where: { id: accountId, organizationId: input.organizationId,
        status: 'active', OR: [{ ownerUserId: current.userId, teamId: null },
          ...(current.isManager ? [{ ownerUserId: null, teamId }] : [])] }, select: { mailAutomationSettings: true } })
      : await tx.commsConnection.findFirst({ where: { id: accountId, organizationId: input.organizationId,
        ownerUserId: current.userId, teamId, status: 'active', provider: { in: ['google', 'microsoft'] } },
      select: { mailAutomationSettings: true } })
    const settings = mailAutomationTeamSettings(account?.mailAutomationSettings, teamId)
    const stored = await tx.agentTrigger.findUnique({ where: { id: input.triggerId }, select: { config: true } })
    if (settings?.routingTriggerIds[input.agentId] !== input.triggerId
      || JSON.stringify(stored?.config) !== JSON.stringify(input.config)) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'The saved email trigger changed. Review it again.', 409)
    }
    if (!await mailAutomationAgentAuthorized(tx as unknown as PrismaClient, { accountId,
      source: route['source'] as 'mailbox' | 'provider', organizationId: input.organizationId,
      teamId, ownerUserId: current.userId, agentId: input.agentId,
      uoaMembershipVerified: current.uoaMembershipVerified })) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_READER_ACCESS_REQUIRED', 'Current mailbox reader access is unavailable.', 403)
    }
    const target = await resolveMailRoutingDestination(tx, { ...viewer,
      agentId: input.agentId, launchUserId: origin.userId,
      destination: input.destination })
    return write(tx, target)
  })
}
