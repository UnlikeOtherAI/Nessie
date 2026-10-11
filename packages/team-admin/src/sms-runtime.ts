import { z } from 'zod'
import { SMS_PROVIDER_SETTINGS } from '@nessie/schemas'
import type { SmsDomainDeps } from './sms-domain.js'
import type { SmsQuoteAuthority } from './sms-provider-pricing.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import type { PrismaClient } from '@prisma/client'
import { safeFetch } from '@nessie/runtime'
import { documentedSmsSenderReadiness } from './sms-sender-readiness.js'

export type CommsSmsRuntime = SmsDomainDeps
const Config = z.object({
  accountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/), apiKeySid: z.string().regex(/^SK[a-fA-F0-9]{32}$/),
  apiKeySecret: z.string().min(1), webhookAuthToken: z.string().min(1), publicOrigin: z.string().url(),
})
/** Runtime dependency injection is also the real API/service browser evaluation seam. */
export const resolveCommsSmsRuntime = (input: {
  prisma: PrismaClient; env: Record<string, string | undefined>; warn: (message: string) => void
  provider?: SmsProviderContext; quoteAuthority?: SmsQuoteAuthority
  noBundleRequired?: (country: string) => Promise<boolean>
  verifySenderReadiness?: SmsDomainDeps['verifySenderReadiness']
  authorizeOutbound?: SmsDomainDeps['authorizeOutbound']
  verifyDestinationReadiness?: SmsDomainDeps['verifyDestinationReadiness']
  attachNumberBilling?: SmsDomainDeps['attachNumberBilling']
  endNumberBilling?: SmsDomainDeps['endNumberBilling']
  cancelNumberPayment?: SmsDomainDeps['cancelNumberPayment']
  billingForActor?: SmsDomainDeps['billingForActor']
}): CommsSmsRuntime | null => {
  const values = Object.fromEntries(Object.entries(SMS_PROVIDER_SETTINGS)
    .map(([field, name]) => [field, input.env[name]]))
  const parsed = Config.safeParse(values)
  if (!parsed.success) {
    if (Object.values(values).some(Boolean)) input.warn('SMS provider configuration is incomplete or invalid')
    return null
  }
  const origin = new URL(parsed.data.publicOrigin)
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/'
    || origin.search || origin.hash) {
    input.warn('SMS public callback origin must be an exact HTTPS origin')
    return null
  }
  const provider = input.provider ?? { config: parsed.data, fetchImpl: safeFetch }
  return { prisma: input.prisma, provider,
    quoteAuthority: input.quoteAuthority ?? null, noBundleRequired: input.noBundleRequired ?? (async () => false),
    verifySenderReadiness: input.verifySenderReadiness ?? documentedSmsSenderReadiness(input.prisma, provider),
    authorizeOutbound: input.authorizeOutbound,
    verifyDestinationReadiness: input.verifyDestinationReadiness,
    attachNumberBilling: input.attachNumberBilling,
    endNumberBilling: input.endNumberBilling,
    cancelNumberPayment: input.cancelNumberPayment,
    billingForActor: input.billingForActor,
    publicInboundUrl: `${origin.origin}/api/comms/webhooks/sms/inbound`,
    publicStatusUrl: `${origin.origin}/api/comms/webhooks/sms/status`,
    publicRegulatoryUrl: `${origin.origin}/api/comms/webhooks/sms/regulatory`,
  }
}
