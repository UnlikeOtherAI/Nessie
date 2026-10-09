import { Prisma, type PrismaClient } from '@prisma/client'
import { claimThreadRunOrPend, channelRoomTeamId } from '@nessie/db'
import { TERMINAL_SESSION_STOPPED_TOPIC } from '@nessie/schemas'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'

/** A terminal reports its process stopped; wake its launching agent once in the same conversation. */
export const dispatchTerminalSessionStopped = async (prisma: PrismaClient, watchId: string): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'terminal-stop:' + watchId}, 0))`)
    const watch = await tx.executorTerminalWatch.findUnique({ where: { id: watchId },
      include: { originRun: { include: { thread: { include: { channel: {
        include: { project: { select: { teamId: true } } },
      } } } } }, executor: true } })
    if (!watch || watch.deliveredAt) return
    const session = await tx.executorHostSession.findUnique({
      where: { executorId_sessionId: { executorId: watch.executorId, sessionId: watch.sessionId } },
    })
    if (!session || session.ownerKey !== watch.ownerKey || session.agent !== 'terminal'
      || !['closed', 'failed', 'interrupted'].includes(session.status)) return
    const origin = watch.originRun
    const channel = origin.thread.channel
    const [membership, binding, member] = await Promise.all([
      tx.organizationMember.findFirst({ where: { organizationId: channel.organizationId,
        userId: watch.actorUserId, deactivatedAt: null }, select: { id: true } }),
      tx.agentBinding.findFirst({ where: { agentId: origin.agentId, channelId: channel.id }, select: { id: true } }),
      tx.channelMember.findFirst({ where: { channelId: channel.id, userId: watch.actorUserId }, select: { id: true } }),
    ])
    // Settle withdrawn callbacks too; rejoining a room later must not replay an old launch.
    await tx.executorTerminalWatch.update({ where: { id: watchId }, data: { deliveredAt: new Date() } })
    if (channel.deletedAt || channel.archivedAt || !membership || !binding
      || (channel.visibility !== 'public' && !member)
      || watch.executor.organizationId !== channel.organizationId
      || watch.executor.pairingOwnerUserId !== watch.actorUserId || watch.executor.scopeKind !== 'private') return
    const content = `Your terminal session ${watch.sessionId} on executor ${watch.executorId} stopped: ${session.status}`
      + (session.exitCode === null ? '.' : ` (exit code ${session.exitCode}).`)
      + (session.reason ? ` Reason: ${session.reason}.` : '')
      + ' This is the callback for the CLI you started. Read its final screen if needed and report the relevant outcome'
      + ' in this conversation. Do not restart it unless the existing task requires that.'
    const kickoff = await tx.message.create({ data: { threadId: origin.threadId, role: 'system', content,
      ...(origin.replyRootMessageId ? { rootMessageId: origin.replyRootMessageId } : {}),
      metadata: { terminalSessionStopped: { watchId } },
    }, select: { id: true } })
    const actorContext = buildAgentActorContext({ agentId: origin.agentId, channelId: channel.id,
      organizationId: channel.organizationId, projectId: channel.projectId, teamId: channelRoomTeamId(channel),
      threadId: origin.threadId, source: TERMINAL_SESSION_STOPPED_TOPIC })
    const principal = origin.principalUserId ? { principalUserId: origin.principalUserId } : {}
    const claim = await claimThreadRunOrPend(tx, { agentId: origin.agentId, threadId: origin.threadId, ...principal,
      pending: { actorContext, channelId: channel.id, interactive: false, messageId: kickoff.id } })
    if (claim === 'claimed') await startAgentRun(tx, { actorContext, agentId: origin.agentId, channelId: channel.id,
      messageId: kickoff.id, organizationId: channel.organizationId, purpose: content,
      threadId: origin.threadId, ...principal })
  })
}
