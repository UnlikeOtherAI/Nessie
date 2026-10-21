import { z } from 'zod'
import { SmsDomainError, type SmsActor, type SmsDomainDeps } from './sms-domain.js'
import { resumeSmsNumberRouting } from './sms-number-routing.js'

const Binding = z.object({ numberId: z.string().uuid(), revision: z.number().int().nonnegative() })

/**
 * Complete only provider setup already admitted by a person. This machine actor cannot allocate a team,
 * change settings or send a message. Each authority check rereads the operation, revision and allocation;
 * a later edit/reallocation/release invalidates it. The original request remains the authority, not a
 * reconstructed human session or a copied UOA role.
 */
export const recoverSmsNumberRouting = async (deps: SmsDomainDeps, operationId: string) => {
  const operation = await deps.prisma.smsOperation.findUnique({ where: { id: operationId } })
  const binding = Binding.safeParse(operation?.input)
  if (!operation || operation.kind !== 'routing' || !operation.actorUserId || !binding.success
    || !['uncertain', 'dispatching', 'pending'].includes(operation.state)) {
    throw new SmsDomainError('ROUTING_RECOVERY_UNAVAILABLE')
  }
  const actor: SmsActor = { organizationId: operation.organizationId, userId: operation.actorUserId,
    auditActorType: 'system', authorizeTargetTeam: async () => false,
    authorizeAdministration: async () => {
      const current = await deps.prisma.smsOperation.findUnique({ where: { id: operationId }, include: {
        number: { include: { allocations: { where: { endedAt: null } } } },
      } })
      const number = current?.number
      return current?.kind === 'routing' && current.organizationId === operation.organizationId
        && ['uncertain', 'dispatching', 'pending'].includes(current.state)
        && number?.id === binding.data.numberId && number.revision === binding.data.revision
        && number.accountSid === deps.provider.config.accountSid && number.allocations.length === 1
        && ['setup', 'paused'].includes(number.status) ? 'allowed' : 'forbidden'
    } }
  return resumeSmsNumberRouting(deps, actor, operation.id)
}

/** Retry propagation/response loss without creating a second service or editing the failed operation. */
export const sweepSmsRoutingRecovery = async (deps: SmsDomainDeps, options: {
  limit?: number; log?: (operationId: string, error: unknown) => void
} = {}) => {
  const now = deps.now?.() ?? new Date()
  const due = await deps.prisma.smsOperation.findMany({ where: { kind: 'routing',
    OR: [{ state: { in: ['uncertain', 'pending'] }, updatedAt: { lt: new Date(now.getTime() - 30_000) } },
      { state: 'dispatching', updatedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }],
    number: { accountSid: deps.provider.config.accountSid, status: { in: ['setup', 'paused'] } },
  }, orderBy: { updatedAt: 'asc' }, take: options.limit ?? 20, select: { id: true } })
  let recovered = 0
  for (const { id } of due) {
    try { await recoverSmsNumberRouting(deps, id); recovered++ } catch (error) { options.log?.(id, error) }
  }
  return { due: due.length, recovered }
}
