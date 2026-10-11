import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { SmsDomainDeps } from './sms-domain.js'
import { smsProviderRequest, smsSid } from './sms-provider-request.js'
import { SmsOperatorEvidence } from './sms-operator-evidence.js'
import { assertSmsRegionNumber, smsRegionSupportsCountry } from './sms-provider-region.js'
import type { SmsProviderContext } from './sms-provider-request.js'

/** Domestic long-code provisioning N/A, verified 2026-10-08 in official country SMS guidelines.
 * This proves no additional sender registration only; it does not prove destination geo permission,
 * carrier compatibility, consent or UOA monetary admission.
 */
export const documentedSmsSenderReadiness = (prisma: PrismaClient, provider: SmsProviderContext):
NonNullable<SmsDomainDeps['verifySenderReadiness']> => async (input) => {
  const callingCodes: Record<string, string> = { GB: '+44', CZ: '+420', DE: '+49' }
  const prefix = callingCodes[input.country]
  if (!prefix) return false
  const number = await prisma.smsNumber.findUnique({ where: { id: input.numberId } })
  if (!number || number.country !== input.country || number.providerSid !== input.providerSid
    || number.accountSid !== provider.config.accountSid || !number.number.startsWith(prefix)) return false
  const resource = z.object({ sid: smsSid('PN'), account_sid: smsSid('AC'), phone_number: z.string(),
    capabilities: z.object({ sms: z.boolean() }) }).parse(await smsProviderRequest(provider, 'api',
    `/2010-04-01/Accounts/${provider.config.accountSid}/IncomingPhoneNumbers/${input.providerSid}.json`))
  return resource.sid === input.providerSid && resource.account_sid === provider.config.accountSid
    && resource.phone_number === number.number && resource.capabilities.sms
}

/** Fresh operator evidence can cover any country supported by the account and regional product.
 * A country with sender registration must name each inspected registered number explicitly.
 */
export const configuredSmsSenderReadiness = (input: {
  prisma: PrismaClient; provider: SmsProviderContext; evidence: string | undefined; now?: () => Date
}): NonNullable<SmsDomainDeps['verifySenderReadiness']> => {
  if (!input.evidence) return documentedSmsSenderReadiness(input.prisma, input.provider)
  let json: unknown
  try { json = JSON.parse(input.evidence) } catch { return async () => false }
  const parsed = SmsOperatorEvidence.safeParse(json)
  if (!parsed.success) return async () => false
  const evidence = parsed.data, config = input.provider.config
  return async (request) => {
    if (!smsRegionSupportsCountry(input.provider, request.country)) return false
    const now = (input.now?.() ?? new Date()).getTime()
    const observed = Date.parse(evidence.observedAt), expires = Date.parse(evidence.expiresAt)
    if (evidence.accountSid !== config.accountSid || evidence.region !== (config.region ?? 'us1')
      || observed > now || expires <= now || expires <= observed) return false
    const registration = evidence.routes.find((route) => route.senderCountry === request.country)?.senderRegistration
    if (!registration || (registration.state === 'verified' && !registration.numberSids.includes(request.providerSid))) return false
    const number = await input.prisma.smsNumber.findUnique({ where: { id: request.numberId } })
    if (!number || number.country !== request.country || number.providerSid !== request.providerSid
      || number.accountSid !== config.accountSid) return false
    try {
      assertSmsRegionNumber(input.provider, number.number)
      const resource = z.object({ sid: smsSid('PN'), account_sid: smsSid('AC'), phone_number: z.string(),
        capabilities: z.object({ sms: z.boolean() }) }).parse(await smsProviderRequest(input.provider, 'api',
        `/2010-04-01/Accounts/${config.accountSid}/IncomingPhoneNumbers/${request.providerSid}.json`))
      return resource.sid === request.providerSid && resource.account_sid === config.accountSid
        && resource.phone_number === number.number && resource.capabilities.sms
    } catch { return false }
  }
}
