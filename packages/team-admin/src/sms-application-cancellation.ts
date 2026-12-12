import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsProviderError } from './sms-provider-request.js'
import { smsDeleteBundle, smsReadBundle } from './sms-provider-regulatory.js'

const Cancel = z.object({ applicationId: z.string().uuid(), revision: z.number().int().nonnegative() }).strict()
/** Twilio deletes a bundle only in these states; one under review can be neither deleted nor withdrawn. */
const deletable = new Set(['draft', 'twilio-rejected', 'twilio-approved'])
const unsettled = ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment', 'acquisition_billing_pending',
  'payment_cancellation_pending']

/** A number that still holds the approval, or work still running on it, keeps the application. */
const refuseWhileUsed = async (client: PrismaClient | Prisma.TransactionClient, applicationId: string) => {
  if (await client.smsNumber.count({ where: { applicationId,
    status: { in: ['active', 'setup', 'paused', 'suspended'] } } })) throw new SmsDomainError('APPLICATION_IN_USE')
  if (await client.smsOperation.count({ where: { applicationId, state: { in: unsettled } } })) {
    throw new SmsDomainError('APPLICATION_OPERATION_PENDING')
  }
}

/**
 * Cancel an application so the business can apply again for the country. A draft, rejected or approved bundle
 * is deleted at the provider (its end-user and documents stay reusable); one under review cannot be withdrawn, so
 * it is cancelled in Nessie only and its later decision is ignored. The row stays, read-only, as history.
 */
export const cancelSmsApplication = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Cancel>) => {
  const input = Cancel.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const application = await ownSmsApplication(deps.prisma, actor, input.applicationId)
  if (application.status === 'cancelled') return application
  if (application.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
  await refuseWhileUsed(deps.prisma, application.id)
  if (application.bundleSid) {
    const bundle = await smsReadBundle(deps.provider, application.bundleSid).catch((error: unknown) => {
      // Already gone, for example after a lost response to an earlier cancellation.
      if (error instanceof SmsProviderError && error.code === 'TWILIO_20404') return null
      throw error
    })
    if (bundle && deletable.has(bundle.status)) await smsDeleteBundle(deps.provider, application.bundleSid)
  }
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${application.id}`}))`
    const current = await ownSmsApplication(tx, actor, application.id)
    if (current.revision !== application.revision) throw new SmsDomainError('REVISION_CHANGED')
    await refuseWhileUsed(tx, current.id)
    const updated = await tx.smsApplication.update({ where: { id: current.id }, data: {
      status: 'cancelled', cancelledAt: new Date(), revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'application.cancel', current.id)
    return updated
  })
}
