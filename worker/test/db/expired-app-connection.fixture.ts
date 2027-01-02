import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'

/** App connection prompts share the expiry event with cards but have their own backing record. */
export const expireAppConnection = async (prisma: PrismaClient, runId: string, requestedByUserId: string) => {
  const { endRunWaitingOnExpiredCard } = await import('../../../api/src/services/agent-card-expiry.js')
  return prisma.$transaction(async tx => {
    const { agentId, threadId, agent: { organizationId } } = await tx.run.findUniqueOrThrow({
      where: { id: runId }, include: { agent: { select: { organizationId: true } } },
    })
    const message = await tx.message.create({ data: { threadId, agentId, role: 'assistant', content: 'Connect the app' } })
    const expiresAt = new Date(Date.now() - 60_000)
    const request = await tx.agentAppConnectionRequest.create({ data: {
      organizationId, agentId, threadId, requestedByUserId, messageId: message.id, originRunId: runId,
      consentSnapshot: {}, candidateCatalogEntryIds: [], expiresAt, offerCooldownUntil: expiresAt,
      status: 'expired', completedAt: new Date(),
    } })
    assert.ok(await endRunWaitingOnExpiredCard(tx, {
      id: request.id, organizationId, waitRunId: runId, spec: { title: 'Connect the app' },
    }))
    return request.id
  })
}
