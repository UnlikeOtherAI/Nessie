import type { MessageEnvelopePublisher } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import {
  isRejectedMcpCredential,
  offerAppConnectionRecovery,
  recordMcpCredentialFailure,
  recordTriggerMcpDependency,
  type CredentialUse,
} from '@nessie/mcp-manage'

class KnownRejectedCredential extends Error {}

/** Worker adapter for connector health; managed product transports retain their own lifecycle. */
export const createMcpCredentialRecovery = (prisma: PrismaClient, context: {
  realtime?: MessageEnvelopePublisher
  organizationId: string; agentId: string; userId: string | null
  run?: { triggerId: string | null; threadId: string; runId: string }
}) => ({
  admit: async (use: CredentialUse) => {
    if (!context.run) return
    const allowed = await recordTriggerMcpDependency(prisma, { ...use, triggerId: context.run.triggerId })
    if (!allowed) throw new KnownRejectedCredential()
  },
  reject: async (use: CredentialUse, error: unknown): Promise<boolean> => {
    if (!context.run || !(isRejectedMcpCredential(error) || error instanceof KnownRejectedCredential)) return false
    await recordMcpCredentialFailure(prisma, use)
    await offerAppConnectionRecovery(prisma, { ...use, organizationId: context.organizationId,
      ...(context.userId ? { current: { userId: context.userId, agentId: context.agentId,
        threadId: context.run.threadId, originRunId: context.run.runId, triggerId: context.run.triggerId } } : {}) },
      context.realtime)
    return true
  },
})
