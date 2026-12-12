import { lockSmsNumber, smsAudit, type SmsActor, type SmsDomainDeps } from './sms-domain.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { initializeSmsDomesticDestination } from './sms-destination-permissions.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'

/** Refresh operator/provider facts after support changes them; never create a team allocation or agent grant. */
export const refreshSmsNumberReadiness = async (deps: SmsDomainDeps, numberId: string) => {
  const number = await deps.prisma.smsNumber.findUniqueOrThrow({ where: { id: numberId }, include: {
    application: { include: { business: true } }, allocations: { where: { endedAt: null } },
  } })
  const allocation = number.allocations[0]
  if (!number.smsCapable || !number.routingReady || !number.providerSid || !number.serviceSid || !allocation
    || number.allocations.length !== 1 || number.accountSid !== deps.provider.config.accountSid
    || !['setup', 'active', 'paused'].includes(number.status)) return
  const application = number.application
  let approved = application.status !== 'cancelled' && !application.business.archived
  if (approved && application.regulationSid) {
    const bundle = application.bundleSid ? await smsReadBundle(deps.provider, application.bundleSid) : null
    approved = Boolean(bundle && bundle.account_sid === number.accountSid
      && bundle.regulation_sid === application.regulationSid && bundle.status === 'twilio-approved'
      && (!bundle.valid_until || Date.parse(bundle.valid_until) > (deps.now?.() ?? new Date()).getTime()))
  } else approved = approved && application.numberType === 'mobile' && await deps.noBundleRequired(application.country)
  const ready = approved && await deps.verifySenderReadiness?.({ numberId, country: number.country,
    providerSid: number.providerSid, serviceSid: number.serviceSid }) === true
  const domesticReady = ready && await deps.verifyDestinationReadiness?.({ numberId, country: number.country,
    serviceSid: number.serviceSid }) === true
  const actor: SmsActor = { organizationId: number.organizationId, userId: 'sms-number-readiness',
    auditActorType: 'system', authorizeAdministration: async () => 'forbidden', authorizeTargetTeam: async () => false }
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, numberId)
    const current = await tx.smsNumber.findUniqueOrThrow({ where: { id: numberId } })
    const active = await tx.smsAllocation.findFirst({ where: { numberId, endedAt: null } })
    if (current.revision !== number.revision || !current.routingReady || active?.id !== allocation.id
      || current.accountSid !== number.accountSid || current.providerSid !== number.providerSid
      || current.serviceSid !== number.serviceSid
      || !['setup', 'active', 'paused'].includes(current.status)) return
    const destinations = await initializeSmsDomesticDestination(tx, actor, current, domesticReady)
    const status = current.status === 'paused' ? 'paused' : ready ? 'active' : 'setup'
    if (current.registrationReady === ready && current.status === status
      && destinations === current.destinations) return
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
    await advanceCommsEndpointFences(tx, allocation.endpointId)
    await tx.smsNumber.update({ where: { id: numberId }, data: {
      registrationReady: ready, status, destinations, revision: { increment: 1 },
    } })
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: {
      status: status === 'active' ? 'active' : 'read_only',
    } })
    await smsAudit(tx, actor, 'number.readiness', numberId)
  })
}
