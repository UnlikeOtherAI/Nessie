import { z } from 'zod'
import { SMS_PROVIDER_SETTINGS } from '@nessie/schemas'
import type { SmsDomainDeps } from './sms-domain.js'
import type { SmsQuoteAuthority } from './sms-provider-pricing.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import type { PrismaClient } from '@prisma/client'
import { safeFetch } from '@nessie/runtime'
import { configuredSmsDestinationReadiness, configuredSmsDestinationCandidates } from './sms-destination-readiness.js'
import { configuredSmsSenderReadiness } from './sms-sender-readiness.js'
import { companiesHouseApiKey } from './companies-house-key.js'
import { smsBusinessRegisters } from './sms-business-registers.js'

export type CommsSmsRuntime = SmsDomainDeps
const Config = z.object({
  region: z.enum(['us1', 'ie1']).default('us1'),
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
  businessRegisters?: SmsDomainDeps['businessRegisters']
}): CommsSmsRuntime | null => {
  const values = Object.fromEntries(Object.entries(SMS_PROVIDER_SETTINGS)
    .map(([field, name]) => [field, input.env[name]]))
  const parsed = Config.safeParse({ ...values, region: input.env.TWILIO_REGION })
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
  const us1 = parsed.data.region === 'ie1' ? z.object({
    apiKeySid: z.string().regex(/^SK[a-fA-F0-9]{32}$/), apiKeySecret: z.string().min(1),
    webhookAuthToken: z.string().min(1),
  }).safeParse({ apiKeySid: input.env.TWILIO_US1_API_KEY_SID,
    apiKeySecret: input.env.TWILIO_US1_API_KEY_SECRET, webhookAuthToken: input.env.TWILIO_US1_AUTH_TOKEN }) : null
  if (us1 && !us1.success) {
    input.warn('Ireland SMS requires separate US1 provisioning credentials and regulatory webhook token')
    return null
  }
  if (us1?.success && us1.data.apiKeySid === parsed.data.apiKeySid) {
    input.warn('Ireland SMS and US1 provisioning require distinct regional API key SIDs')
    return null
  }
  const provider = input.provider ?? { config: { ...parsed.data,
    ...(us1?.success ? { us1: us1.data } : {}) }, fetchImpl: safeFetch }
  const operator = input.env.NESSIE_SMS_OPERATOR_ORGANIZATION_ID?.trim()
  const operatorOrganizationId = operator && z.string().uuid().safeParse(operator).success ? operator : null
  if (operator && !operatorOrganizationId) input.warn('NESSIE_SMS_OPERATOR_ORGANIZATION_ID must be an organisation id')
  return { prisma: input.prisma, provider, operatorOrganizationId,
    quoteAuthority: input.quoteAuthority ?? null, noBundleRequired: input.noBundleRequired ?? (async () => false),
    verifySenderReadiness: input.verifySenderReadiness ?? configuredSmsSenderReadiness({
      prisma: input.prisma, provider, evidence: input.env.NESSIE_SMS_DESTINATION_EVIDENCE,
    }),
    authorizeOutbound: input.authorizeOutbound,
    readDestinationCandidates: configuredSmsDestinationCandidates({
      prisma: input.prisma, provider, evidence: input.env.NESSIE_SMS_DESTINATION_EVIDENCE, warn: input.warn,
    }),
    verifyDestinationReadiness: input.verifyDestinationReadiness ?? configuredSmsDestinationReadiness({
      prisma: input.prisma, provider, evidence: input.env.NESSIE_SMS_DESTINATION_EVIDENCE, warn: input.warn,
    }),
    attachNumberBilling: input.attachNumberBilling,
    endNumberBilling: input.endNumberBilling,
    cancelNumberPayment: input.cancelNumberPayment,
    billingForActor: input.billingForActor,
    businessRegisters: input.businessRegisters ?? smsBusinessRegisters({ fetchImpl: safeFetch,
      companiesHouseApiKey: companiesHouseApiKey(input.env) ?? undefined }),
    publicInboundUrl: `${origin.origin}/api/comms/webhooks/sms/inbound`,
    publicStatusUrl: `${origin.origin}/api/comms/webhooks/sms/status`,
    publicRegulatoryUrl: `${origin.origin}/api/comms/webhooks/sms/regulatory`,
  }
}
