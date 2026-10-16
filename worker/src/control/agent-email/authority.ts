import type { AgentMailbox, PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, resolveAgentMailboxAuthority, prepareUoaEntitlementRead, PreparedUoaReadExpired,
  UoaEntitlementAuthorizationError,
  QueueRetryAfterError, type MailboxViewer, type PreparedUoaEntitlementRead } from '@nessie/runtime'
import { MessageEmbedOriginSchema } from '@nessie/schemas'

/** Fresh hosted authority stays retryable during an outage; a real denial is revoked. */
const withFreshMailboxAuthority = async <T>(prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'>,
  read: (preparedUoaRead: PreparedUoaEntitlementRead | null) => Promise<T>): Promise<T | null> => {
  try {
    const prepared = await prepareUoaEntitlementRead(prisma, { ...input, allowStoredIdentity: true })
    return await read(prepared)
  } catch (error) {
    if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied') return null
    if (error instanceof PreparedUoaReadExpired
      || error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable') {
      throw new QueueRetryAfterError('Email identity authority is temporarily unavailable.', 20_000,
        { reason: 'email_authority_unavailable', cause: error })
    }
    throw error
  }
}

export const readMailboxExecutionAuthority = async (prisma: PrismaClient,
  input: Omit<MailboxViewer, 'agentId'> & { mailboxId: string }): Promise<boolean> =>
  await withFreshMailboxAuthority(prisma, input,
    preparedUoaRead => canReadAgentMailbox(prisma, input, { preparedUoaRead })) ?? false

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
  const reader = {
    agentId: mailbox.agentId, organizationId: mailbox.organizationId, teamId: mailbox.teamId,
    userId: authorizerId, ...(origin ? { uoaIdentity: origin.uoaIdentity } : {}),
  }
  const authority = await withFreshMailboxAuthority(prisma, reader,
    preparedUoaRead => resolveAgentMailboxAuthority(prisma, reader, { preparedUoaRead }))
  if (!authority?.canManage || authority.principalUserId !== mailbox.principalUserId) {
    throw new Error('Mailbox grant revoked')
  }
  const current = await prisma.agentMailbox.findFirst({ where: {
    id: mailbox.id, enabled: true, retiredAt: null, deletedAt: null, status: 'active',
    // Exact consent changes fence a call that loaded an older grant.
    ...(mailbox.inferenceOrigin ? { inferenceOrigin: { equals: mailbox.inferenceOrigin } } : {}),
  }, select: { id: true } })
  if (!current) throw new Error('Mailbox consent changed')
}
