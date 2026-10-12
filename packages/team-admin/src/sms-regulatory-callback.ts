import { z } from 'zod'
import { SmsDomainError, lockSmsNumber } from './sms-domain.js'
import type { SmsDomainDeps } from './sms-domain.js'
import { smsSid } from './sms-provider-request.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { alertSmsApplicationDecision } from './sms-application-decision-alert.js'

/** Signed regulatory notifications are hints: exact account/bundle and a fresh resource read own the status. */
export const applySmsRegulatoryCallback = async (deps: SmsDomainDeps, fields: Record<string, string>) => {
  const event = z.object({ AccountSID: smsSid('AC'), BundleSID: smsSid('BU'), Status: z.string() }).parse(fields)
  if (event.AccountSID !== deps.provider.config.accountSid) throw new SmsDomainError('CALLBACK_ACCOUNT_MISMATCH', 403)
  const application = await deps.prisma.smsApplication.findUnique({ where: { bundleSid: event.BundleSID } })
  if (!application) throw new SmsDomainError('CALLBACK_UNAVAILABLE', 409)
  // A review that could not be withdrawn still finishes at the provider; Nessie no longer acts on it.
  if (application.status === 'cancelled') return
  const bundle = await smsReadBundle(deps.provider, event.BundleSID)
  if (bundle.regulation_sid !== application.regulationSid) throw new SmsDomainError('APPLICATION_PROVIDER_MISMATCH')
  const status = { draft: 'draft', 'pending-review': 'pending', 'in-review': 'reviewing',
    'twilio-rejected': 'rejected', 'twilio-approved': 'approved', 'provisionally-approved': 'provisional' } as const
  const expired = bundle.valid_until !== null
    && Date.parse(bundle.valid_until) <= (deps.now?.() ?? new Date()).getTime()
  await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-application:${application.id}`}))`
    const current = await tx.smsApplication.findUniqueOrThrow({ where: { id: application.id } })
    if (current.status === 'cancelled') return
    if (current.revision !== application.revision || current.bundleSid !== event.BundleSID) {
      throw new SmsDomainError('APPLICATION_CHANGED')
    }
    const updated = await tx.smsApplication.update({ where: { id: application.id }, data: {
      status: expired ? 'expired' : status[bundle.status], checkedAt: new Date(),
      validUntil: bundle.valid_until ? new Date(bundle.valid_until) : null, revision: { increment: 1 },
    } })
    await alertSmsApplicationDecision(tx, { applicationId: application.id, country: current.country,
      previous: current.status, status: updated.status })
  })
  if (!expired && bundle.status === 'twilio-approved') return
  await fenceSmsApplicationNumbers(deps, application.id)
}

/** Fresh status reads and signed notifications share the same immediate reply fences. */
export const fenceSmsApplicationNumbers = async (deps: SmsDomainDeps, applicationId: string) => {
  const numbers = await deps.prisma.smsNumber.findMany({ where: { applicationId,
    status: { in: ['active', 'setup', 'paused'] } }, select: { id: true } })
  for (const number of numbers) await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, number.id)
    const current = await tx.smsApplication.findUniqueOrThrow({ where: { id: applicationId } })
    if (current.status === 'approved') return
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (allocation) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    }
    await tx.smsNumber.updateMany({ where: { id: number.id, status: { in: ['active', 'setup', 'paused'] } },
      data: { registrationReady: false, revision: { increment: 1 } } })
  })
}
