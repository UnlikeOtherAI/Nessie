import type { MessageEnvelopePublisher } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import {
  isRejectedMcpCredential,
  recordMcpCredentialFailure,
  recordTriggerMcpDependency,
  type CredentialUse,
} from '@nessie/mcp-manage'

class KnownRejectedCredential extends Error {}

/** Worker adapter for connector health; managed product transports retain their own lifecycle. */
export const createMcpCredentialRecovery = (prisma: PrismaClient, context: {
  realtime?: MessageEnvelopePublisher
}) => ({
  admit: async (use: CredentialUse) => {
    const allowed = await recordTriggerMcpDependency(prisma, use)
    if (!allowed) throw new KnownRejectedCredential()
  },
  reject: async (use: CredentialUse, error: unknown): Promise<boolean> => {
    if (!(isRejectedMcpCredential(error) || error instanceof KnownRejectedCredential)) return false
    await recordMcpCredentialFailure(prisma, use, { realtime: context.realtime })
    return true
  },
})
