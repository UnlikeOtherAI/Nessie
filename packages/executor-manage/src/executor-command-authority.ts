import { isLocalTicketAgent } from './executor-local-ticket-coding.js'
import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'

// Once a ticket start has reached the Computer, a cancellation is collected through its separate
// cancellation poll. Its eventual machine receipt must remain admissible.
export const collectableExecutorCommand = {
  queueJob: { status: 'processing' }, state: 'leased',
  OR: [{ cancelRequestedAt: null }, { ticketStartDelivered: false }, { ticketStartDelivered: null }],
} satisfies Prisma.ExecutorCommandWhereInput

/** Read only after daemon signature admission, before taking effect locks. */
export const readExecutorCommandAuthority = (prisma: Prisma.TransactionClient, executorId: string, now: Date) =>
  prisma.executorCommand.findFirst({ where: { binding: { executorId }, payloadExpiresAt: { gt: now },
    ...collectableExecutorCommand }, orderBy: { createdAt: 'asc' },
  select: { id: true, humanAuthority: true,
    binding: { select: { executor: { select: { organization: { select: { externalOrgId: true } } } } } } } })

export const prepareExecutorCommandAuthority = async (
  command: NonNullable<Awaited<ReturnType<typeof readExecutorCommandAuthority>>>,
  admission?: HumanAuthorityAdmission,
): Promise<{ commandId: string; actorContext?: AuthorizedActionContext } | null> => {
  const bound = Boolean(command.binding.executor.organization.externalOrgId)
  const parsed = AuthorizedActionContextSchema.safeParse(command.humanAuthority)
  if (!parsed.success) return { commandId: command.id }
  if (command.binding.executor.organization.externalOrgId === null && isLocalTicketAgent(parsed.data)) {
    // The delivery transaction rechecks the ticket's binding and the captured owner on that computer.
    return { commandId: command.id, actorContext: parsed.data }
  }
  if (!admission) return bound ? null : { commandId: command.id, actorContext: parsed.data }
  const prepared = await prepareActorHumanAuthority(admission, parsed.data, { fresh: true })
  // An outage leaves the exact pending command available for its next poll.
  if (prepared.decision.status === 'unavailable') return null
  return { commandId: command.id, actorContext: prepared.actorContext }
}

export type ExecutorCommandAuthorityDeps = { humanAuthority?: HumanAuthorityAdmission }
