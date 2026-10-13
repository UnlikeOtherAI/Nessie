import type { AgentMailbox, PrismaClient } from '@prisma/client'
import { resolveAgentMailboxAuthority } from '@nessie/runtime'
import { MessageEmbedOriginSchema } from '@nessie/schemas'

/** Durable mailbox consent names its authorized enabler, never the correspondent. */
export const mailboxExecutionOrigin = (mailbox: Pick<AgentMailbox,
  'inferenceOrigin' | 'principalUserId' | 'createdByUserId'>) => {
  const captured = MessageEmbedOriginSchema.safeParse(mailbox.inferenceOrigin)
  const origin = captured.success ? captured.data : null
  const localOrigin = MessageEmbedOriginSchema.pick({ userId: true }).safeParse(mailbox.inferenceOrigin)
  return { origin, authorizerId: origin?.userId ?? (localOrigin.success ? localOrigin.data.userId : null)
    ?? mailbox.principalUserId ?? mailbox.createdByUserId }
}

export const assertMailboxExecutionAuthority = async (
  prisma: PrismaClient, mailbox: Pick<AgentMailbox,
    'id' | 'agentId' | 'organizationId' | 'teamId' | 'principalUserId' | 'createdByUserId' | 'inferenceOrigin'>,
): Promise<void> => {
  const { origin, authorizerId } = mailboxExecutionOrigin(mailbox)
  if (!authorizerId) throw new Error('Mailbox authority unavailable')
  const authority = await resolveAgentMailboxAuthority(prisma, {
    agentId: mailbox.agentId, organizationId: mailbox.organizationId, teamId: mailbox.teamId,
    userId: authorizerId, ...(origin ? { uoaIdentity: origin.uoaIdentity } : {}),
  })
  if (!authority.canManage || authority.principalUserId !== mailbox.principalUserId) {
    throw new Error('Mailbox grant revoked')
  }
  const current = await prisma.agentMailbox.findFirst({ where: {
    id: mailbox.id, retiredAt: null, deletedAt: null, status: 'active',
    // Exact consent changes fence a call that loaded an older grant.
    ...(mailbox.inferenceOrigin ? { inferenceOrigin: { equals: mailbox.inferenceOrigin } } : {}),
  }, select: { id: true } })
  if (!current) throw new Error('Mailbox consent changed')
}
