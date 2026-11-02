import type { AgentMailbox, PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, resolveAgentMailboxAuthority,
  type MailboxViewer, type LiveEntitlements } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from '../../run/human-authority.js'
import { prepareMailboxAuthority, consumeMailboxAuthority, type MailboxAuthorityDeps } from './original-authority.js'
import { MessageEmbedOriginSchema } from '@nessie/schemas'

/** Original proof is prepared outside effects and its receipt consumed before this exact mailbox read. */
const withFreshMailboxAuthority = async <T>(
  prisma: PrismaClient, input: Omit<MailboxViewer, 'agentId'>, deps: MailboxAuthorityDeps,
  read: (liveEntitlements: Exclude<LiveEntitlements, { kind: 'denied' }>) => Promise<T>,
): Promise<T | null> => {
  if (!input.teamId) return null
  const scope = { ...input, teamId: input.teamId }
  const prepared = await prepareMailboxAuthority(prisma, scope, deps)
  if (prepared.status !== 'allowed') throw new HumanAuthorityDeferredError(prepared.status)
  const decision = await consumeMailboxAuthority(prisma, prepared.proof, scope)
  if (decision.status !== 'allowed') throw new HumanAuthorityDeferredError(
    decision.status === 'denied' ? 'denied' : 'unavailable')
  return read(decision.entitlements)
}

export const readMailboxExecutionAuthority = async (
  prisma: PrismaClient, input: Omit<MailboxViewer, 'agentId'> & { mailboxId: string },
  deps: MailboxAuthorityDeps = {},
): Promise<boolean> => await withFreshMailboxAuthority(prisma, input, deps,
  liveEntitlements => canReadAgentMailbox(prisma, input, { liveEntitlements })) ?? false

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
  deps: MailboxAuthorityDeps = {},
): Promise<void> => {
  const { origin, authorizerId } = mailboxExecutionOrigin(mailbox)
  if (!authorizerId) throw new HumanAuthorityDeferredError('denied')
  const reader = {
    agentId: mailbox.agentId, organizationId: mailbox.organizationId, teamId: mailbox.teamId,
    userId: authorizerId, ...(origin ? { uoaIdentity: origin.uoaIdentity } : {}),
  }
  const authority = await withFreshMailboxAuthority(prisma, reader, deps,
    liveEntitlements => resolveAgentMailboxAuthority(prisma, reader, { liveEntitlements }))
  if (!authority?.canManage || authority.principalUserId !== mailbox.principalUserId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const current = await prisma.agentMailbox.findFirst({ where: {
    id: mailbox.id, enabled: true, retiredAt: null, deletedAt: null, status: 'active',
    // Exact consent changes fence a call that loaded an older grant.
    ...(mailbox.inferenceOrigin ? { inferenceOrigin: { equals: mailbox.inferenceOrigin } } : {}),
  }, select: { id: true } })
  if (!current) throw new HumanAuthorityDeferredError('denied')
}
