import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { SmsDomainDeps } from './sms-domain.js'
import { smsProviderRequest, smsSid } from './sms-provider-request.js'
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
