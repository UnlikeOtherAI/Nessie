import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { SmsProviderContext } from './sms-provider-request.js'
import type { SmsQuoteAuthority } from './sms-provider-pricing.js'
import type { SmsFinalQuote } from './sms-provider-pricing.js'
import type { SmsBusinessRegisters } from './sms-business-registers.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

export class SmsDomainError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super('Phone number operation unavailable')
    this.name = 'SmsDomainError'
  }
}
export type SmsActor = {
  organizationId: string
  userId: string
  /** Mechanical completion of an already admitted, revision-fenced setup operation. */
  auditActorType?: 'system'
  /** Canonical fresh UOA-backed admission, with local-role support only for unbound installs. */
  authorizeAdministration: () => Promise<'allowed' | 'forbidden' | 'unavailable'>
  /** Resolve the target from the authoritative organisation hierarchy. */
  authorizeTargetTeam: (teamId: string) => Promise<boolean>
  /** Signed requesting session. Never reconstructed from a stored identity link. */
  billing?: () => Promise<SmsNumberBilling>
}
export type SmsNumberPayment = {
  resource_id: string; phone_number: string; acquisition_authorized: boolean
  state: 'payment_required' | 'payment_pending' | 'paid' | 'active' | 'ending' | 'ended'
    | 'recovery_required' | 'refund_required'
  checkout_url: string | null
  paymentQuote?: SmsFinalQuote
}
export type SmsNumberBilling = {
  authority: SmsQuoteAuthority
  beginNumber: (resourceId: string, quoteId: string, phoneNumber: string) => Promise<SmsNumberPayment>
  numberStatus: (resourceId: string) => Promise<SmsNumberPayment>
}
export type SmsDomainDeps = {
  prisma: PrismaClient
  provider: SmsProviderContext
  quoteAuthority: SmsQuoteAuthority | null
  /** The organisation that owns the provider account (`NESSIE_SMS_OPERATOR_ORGANIZATION_ID`); null names none. */
  operatorOrganizationId?: string | null
  attachNumberBilling?: (input: { resourceId: string; accountSid: string; providerSid: string }) => Promise<void>
  endNumberBilling?: (resourceId: string, reason: 'released' | 'acquisition_unavailable') => Promise<void>
  cancelNumberPayment?: (resourceId: string) => Promise<{
    state: 'ending' | 'ended' | 'refund_required' | 'recovery_required'
  }>
  /** Per-request dependency injection seam; production uses the signed API billing client. */
  billingForActor?: (actor: AuthorizedActionContext) => Promise<SmsNumberBilling>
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
  /** Fresh provider-verified options for the existing destination controls, never a customer grant. */
  readDestinationCandidates?: (input: { numberId: string; serviceSid: string }) => Promise<string[]>
  verifyDestinationReadiness?: (input: {
    numberId: string; country: string; serviceSid: string
  }) => Promise<boolean>
  /** Official business registers (ARES, Companies House) that prefill an application; absent looks nothing up. */
  businessRegisters?: SmsBusinessRegisters
  now?: () => Date
}

export const smsAudit = (tx: Prisma.TransactionClient, actor: SmsActor, action: string, resourceId: string) =>
  writeAuditEntryInTransaction(tx, { organizationId: actor.organizationId, actorType: actor.auditActorType ?? 'user',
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
