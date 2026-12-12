import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { assertRunAdmission, resolveChannelOwningTeamId } from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { seedAdmittedChat } from './chat-launch-fixture.js'

/** Establish the original chat admission before testing an existing run's lifecycle. */
export const admitFixtureChatRun = async (prisma: PrismaClient, runId: string) => {
  await prisma.$transaction(async tx => {
    const run = await tx.run.findUniqueOrThrow({ where: { id: runId }, include: {
      triggerMessage: true, thread: { include: { channel: true } },
    } })
    const message = run.triggerMessage
    assert.ok(message?.userId && message.role === 'user' && message.threadId === run.threadId)
    const channel = run.thread.channel
    const teamId = await resolveChannelOwningTeamId(tx, {
      channelId: channel.id, organizationId: channel.organizationId,
    })
    assert.ok(teamId)
    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: message.userId, roles: ['member'] },
      tenant: { organizationId: channel.organizationId, teamId },
      actionContext: { requestId: randomUUID() },
    })
    const ingress = await seedAdmittedChat(tx, {
      runId, actorContext, agentId: run.agentId, channelId: channel.id, messageId: message.id,
      threadId: run.threadId, principalUserId: run.principalUserId ?? undefined,
    })
    await assertRunAdmission(tx, { runId, agentId: run.agentId, threadId: run.threadId, actorContext })
    await tx.queueJob.delete({ where: { id: ingress.id } })
  })
}
