import type { CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { CommsReplyAuthor } from './comms-reply-admission.js'
import { prepareCommsAgentEndpointAuthority } from './comms-agent-endpoint-authority.js'
import { CommsSourceAuthorityError, type CommsSourceAuthorityDeps } from './comms-source-authority.js'

/** Every provider prepares the saved delegation before its send transaction. */
export const prepareCommsReplyAgentAuthority = async (
  prisma: PrismaClient, input: { organizationId: string; streamId: string; author: CommsReplyAuthor;
    sourceAuthority?: CommsSourceAuthorityDeps; expectedAuthority?: CommsEndpointAuthorityBinding | null },
): Promise<((tx: Prisma.TransactionClient) => Promise<boolean>) | undefined> => {
  if (input.author.kind !== 'agent') return undefined
  const stream = await prisma.commsStream.findFirst({ where: { id: input.streamId,
    endpoint: { organizationId: input.organizationId } }, select: { endpointId: true,
    endpoint: { select: { teamId: true } } } })
  if (!stream) throw new CommsSourceAuthorityError('denied')
  const consume = await prepareCommsAgentEndpointAuthority(prisma, { endpointId: stream.endpointId,
    organizationId: input.organizationId, teamId: stream.endpoint.teamId,
    agentId: input.author.agentId, sending: true, expectedBinding: input.expectedAuthority }, input.sourceAuthority)
  return async tx => {
    const current = await tx.commsStream.findFirst({ where: { id: input.streamId, endpointId: stream.endpointId,
      endpoint: { organizationId: input.organizationId, teamId: stream.endpoint.teamId } }, select: { id: true } })
    return current !== null && consume(tx)
  }
}
