import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'

const Input = z.object({ numberId: z.string().uuid(), revision: z.number().int().nonnegative(),
  country: z.string().regex(/^[A-Z]{2}$/), enabled: z.boolean() }).strict()

/** The country chosen for a new number is its default route, only after independent provider verification.
 * Any earlier explicit destination decision wins, including a support-imposed empty allowlist.
 */
export const initializeSmsDomesticDestination = async (tx: Prisma.TransactionClient, actor: SmsActor,
  number: { id: string; country: string; destinations: string[] }, verified: boolean) => {
  if (!verified || number.destinations.length) return number.destinations
  const decision = await tx.auditLog.findFirst({ where: { organizationId: actor.organizationId,
    resourceType: 'sms', resourceId: number.id, action: 'sms.number.destination', outcome: 'success' }, select: { id: true } })
  if (decision) return number.destinations
  await smsAudit(tx, actor, 'number.destination', number.id)
  return [number.country]
}
/** A local allowlist can only narrow provider entitlement. Enabling never mutates Console-only geo permissions. */
export const setSmsDestinationPermission = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Input>) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const observed = await ownSmsNumber(deps.prisma, actor, input.numberId)
  if (!observed.smsCapable) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  if (input.enabled && (observed.accountSid !== deps.provider.config.accountSid || !observed.serviceSid
    || !await deps.verifyDestinationReadiness?.({ numberId: observed.id, country: input.country,
      serviceSid: observed.serviceSid }))) throw new SmsDomainError('DESTINATION_PERMISSION_UNVERIFIED')
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, input.numberId)
    const number = await ownSmsNumber(tx, actor, input.numberId)
    if (number.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
    if (input.enabled && (number.accountSid !== observed.accountSid || number.serviceSid !== observed.serviceSid)) {
      throw new SmsDomainError('NUMBER_CHANGED')
    }
    if (input.enabled && ['released', 'suspended', 'unacquired'].includes(number.status)) {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (allocation) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: {
      destinations: input.enabled ? [...new Set([...number.destinations, input.country])]
        : number.destinations.filter((country) => country !== input.country), revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'number.destination', number.id)
    return { id: number.id }
  })
}
