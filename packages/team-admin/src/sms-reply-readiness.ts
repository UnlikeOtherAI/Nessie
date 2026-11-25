import type { SmsDomainDeps } from './sms-domain.js'
import type { CommsSmsReplyDeps, CommsSmsReplyInput } from './comms-sms-reply.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { smsReadNumberRouting } from './sms-provider-numbers.js'
import { smsReadServiceMembership, smsReadMessagingService } from './sms-provider-messaging.js'
import { smsDestinationCountry } from './sms-provider-lookup.js'

/** Provider/legal readiness and monetary admission are fresh and independent of a cached active flag. */
export const smsReplyDependencies = (runtime: SmsDomainDeps,
  input: Pick<CommsSmsReplyInput, 'organizationId' | 'prepaid'>): CommsSmsReplyDeps => ({
  provider: runtime.provider, publicStatusUrl: runtime.publicStatusUrl,
  prepaid: input.prepaid,
  authorizeDestination: async ({ numberId, address }) => {
    if (!runtime.verifySenderReadiness || !runtime.verifyDestinationReadiness) return false
    const number = await runtime.prisma.smsNumber.findFirst({ where: {
      id: numberId, organizationId: input.organizationId, status: 'active',
    }, include: { application: true, allocations: { where: { endedAt: null } } } })
    if (!number || number.accountSid !== runtime.provider.config.accountSid || !number.providerSid
      || !number.serviceSid || number.allocations.length !== 1 || number.destinations.length === 0) return false
    const application = number.application
    if (application.regulationSid) {
      if (!application.bundleSid) return false
      const bundle = await smsReadBundle(runtime.provider, application.bundleSid)
      if (bundle.regulation_sid !== application.regulationSid || bundle.status !== 'twilio-approved'
        || (bundle.valid_until && Date.parse(bundle.valid_until) <= (
          runtime.now?.() ?? new Date()).getTime())) return false
    } else if (application.numberType !== 'mobile' || !await runtime.noBundleRequired(application.country)) return false
    const routing = await smsReadNumberRouting(runtime.provider, number.providerSid)
    const membership = await smsReadServiceMembership(runtime.provider, number.serviceSid, number.providerSid)
    const service = await smsReadMessagingService(runtime.provider, number.serviceSid)
    if (!service.use_inbound_webhook_on_number || service.smart_encoding !== number.smartEncoding
      || service.validity_period !== number.validityPeriod) return false
    if (routing.phone_number !== number.number || membership.phone_number !== number.number
      || routing.sms_method !== 'POST'
      || routing.sms_url !== `${runtime.publicInboundUrl}?allocation=${number.allocations[0]!.id}`) return false
    if (!await runtime.verifySenderReadiness({ numberId, country: number.country,
      providerSid: number.providerSid, serviceSid: number.serviceSid })) return false
    const country = await smsDestinationCountry(runtime.provider, address)
    return number.destinations.includes(country) && await runtime.verifyDestinationReadiness({
      numberId, country, serviceSid: number.serviceSid,
    })
  },
})
