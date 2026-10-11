import { smsRegionSupportsCountry } from './sms-provider-region.js'
import type { PrismaClient } from '@prisma/client'
import type { SmsDomainDeps } from './sms-domain.js'
import { type SmsProviderContext } from './sms-provider-request.js'
import { SmsOperatorEvidence } from './sms-operator-evidence.js'
import { smsReadServiceMembership } from './sms-provider-messaging.js'

/** Operator-observed provider entitlement, separate from the team's narrower destination choices.
 * Twilio geo permissions have no supported write/read API in this integration. Each call rechecks
 * the evidence's lifetime and the live regional service/number binding; never infer entitlement
 * from pricing, a successful inbound message or the customer's own permission setting.
 */
export const configuredSmsDestinationReadiness = (input: {
  prisma: PrismaClient; provider: SmsProviderContext; evidence: string | undefined
  now?: () => Date; warn: (message: string) => void
}): NonNullable<SmsDomainDeps['verifyDestinationReadiness']> => {
  let json: unknown
  try { json = input.evidence ? JSON.parse(input.evidence) : null } catch { json = null }
  const parsed = SmsOperatorEvidence.safeParse(json)
  if (!parsed.success) {
    if (input.evidence) input.warn('SMS destination evidence is invalid; outbound destinations remain unavailable')
    return async () => false
  }
  const evidence = parsed.data, config = input.provider.config
  const observed = Date.parse(evidence.observedAt), expires = Date.parse(evidence.expiresAt)
  return async ({ numberId, country, serviceSid }) => {
    if (!smsRegionSupportsCountry(input.provider, country)) return false
    const now = (input.now?.() ?? new Date()).getTime()
    if (evidence.accountSid !== config.accountSid || evidence.region !== (config.region ?? 'us1')
      || observed > now || expires <= now || expires <= observed) return false
    const number = await input.prisma.smsNumber.findUnique({ where: { id: numberId }, select: {
      accountSid: true, providerSid: true, serviceSid: true, number: true, country: true,
    } })
    if (!number || number.accountSid !== config.accountSid || !number.providerSid
      || number.serviceSid !== serviceSid || !evidence.routes.some((route) =>
        route.senderCountry === number.country && route.destinationCountries.includes(country))) return false
    try {
      const membership = await smsReadServiceMembership(input.provider, serviceSid, number.providerSid)
      return membership.phone_number === number.number
    } catch { return false }
  }
}

/** One regional membership read verifies the entire inspected sender-country route for a directory read. */
export const configuredSmsDestinationCandidates = (input: {
  prisma: PrismaClient; provider: SmsProviderContext; evidence: string | undefined
  now?: () => Date; warn: (message: string) => void
}): NonNullable<SmsDomainDeps['readDestinationCandidates']> => {
  let json: unknown
  try { json = input.evidence ? JSON.parse(input.evidence) : null } catch { json = null }
  const parsed = SmsOperatorEvidence.safeParse(json)
  if (!parsed.success) return async () => []
  const verify = configuredSmsDestinationReadiness(input)
  return async (request) => {
    const number = await input.prisma.smsNumber.findUnique({ where: { id: request.numberId },
      select: { country: true } })
    const countries = parsed.data.routes.find((route) => route.senderCountry === number?.country)?.destinationCountries
      .filter((country) => smsRegionSupportsCountry(input.provider, country))
    if (!countries?.[0] || !await verify({ ...request, country: countries[0] })) return []
    return countries
  }
}
