import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { SmsProviderContext } from './sms-provider-request.js'
import type { SmsQuoteAuthority } from './sms-provider-pricing.js'

export class SmsDomainError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super('Phone number operation unavailable')
    this.name = 'SmsDomainError'
  }
}
export type SmsActor = {
  organizationId: string
  userId: string
  /** Canonical fresh UOA-backed admission, with local-role support only for unbound installs. */
  authorizeAdministration: () => Promise<'allowed' | 'forbidden' | 'unavailable'>
  /** Resolve the target from the authoritative organisation hierarchy. */
  authorizeTargetTeam: (teamId: string) => Promise<boolean>
}
export type SmsDomainDeps = {
  prisma: PrismaClient
  provider: SmsProviderContext
  quoteAuthority: SmsQuoteAuthority | null
  publicInboundUrl: string
  publicStatusUrl: string
  publicRegulatoryUrl: string
  /** Explicit verified rules only; an empty regulations response is never approval. */
  noBundleRequired: (country: string) => Promise<boolean>
  /** Independent source-backed sender registration/account entitlement evidence. Absence remains unverified. */
  verifySenderReadiness?: (input: {
    numberId: string; country: string; providerSid: string; serviceSid: string
  }) => Promise<boolean>
  /** Supported UOA rating admission and independently verified destination entitlement; absent is unavailable. */
  authorizeOutbound?: (input: {
    organizationId: string; numberId: string; destination: string; idempotencyKey: string; body: string
    allowedDestinationCountries: string[]
  }) => Promise<boolean>
  verifyDestinationReadiness?: (input: {
    numberId: string; country: string; serviceSid: string
  }) => Promise<boolean>
  now?: () => Date
}

export const smsAudit = (tx: Prisma.TransactionClient, actor: SmsActor, action: string, resourceId: string) =>
  writeAuditEntryInTransaction(tx, { organizationId: actor.organizationId, actorType: 'user',
    actorId: actor.userId, action: `sms.${action}`, resourceType: 'sms', resourceId,
    outcome: 'success', requestId: randomUUID() })

/** Product permission and revocation are checked inside the mutation, not only by routes. */
export const requireSmsAdmin = async (_client: PrismaClient | Prisma.TransactionClient,
  actor: SmsActor): Promise<void> => {
  const status = await actor.authorizeAdministration()
  if (status === 'unavailable') throw new SmsDomainError('AUTHORITY_UNAVAILABLE', 503)
  if (status !== 'allowed') throw new SmsDomainError('FORBIDDEN', 403)
}

export const lockSmsNumber = (tx: Prisma.TransactionClient, numberId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-number:${numberId}`}))`

export const ownSmsApplication = async (client: PrismaClient | Prisma.TransactionClient, actor: SmsActor,
  id: string) => {
  const application = await client.smsApplication.findFirst({
    where: { id, business: { organizationId: actor.organizationId, archived: false } },
    include: { business: { include: { documents: true } } },
  })
  if (!application) throw new SmsDomainError('NOT_FOUND', 404)
  return application
}

export const ownSmsNumber = async (client: PrismaClient | Prisma.TransactionClient, actor: SmsActor, id: string) => {
  const number = await client.smsNumber.findFirst({ where: { id, organizationId: actor.organizationId } })
  if (!number) throw new SmsDomainError('NOT_FOUND', 404)
  return number
}
