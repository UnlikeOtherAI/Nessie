import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { SmsCountryCode, SmsProviderError, smsSid, smsProviderRequest,
  parseSmsMutation } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const root = '/v2/RegulatoryCompliance'
const json: z.ZodType<Prisma.InputJsonValue | null> = z.lazy(() => z.union([
  z.string(), z.number().finite(), z.boolean(), z.null(), z.array(json), z.record(json),
]))
const attributes = z.record(json)
const Regulation = z.object({
  sid: smsSid('RN'), iso_country: SmsCountryCode, number_type: z.literal('mobile'),
  end_user_type: z.literal('business'), requirements: attributes,
})
export const SmsRegulationSchema = Regulation
const Bundle = z.object({
  sid: smsSid('BU'), account_sid: smsSid('AC'), regulation_sid: smsSid('RN'),
  status: z.enum(['draft', 'pending-review', 'in-review', 'twilio-rejected',
    'twilio-approved', 'provisionally-approved']),
  valid_until: z.string().refine((value) => Number.isFinite(Date.parse(value))).nullable(),
})
export type SmsRegulation = z.infer<typeof Regulation>
export type SmsProviderBundle = z.infer<typeof Bundle>

export const smsRegulations = async (context: SmsProviderContext, country: string): Promise<SmsRegulation[]> => {
  const query = new URLSearchParams({ IsoCountry: SmsCountryCode.parse(country), NumberType: 'mobile',
    EndUserType: 'business', IncludeConstraints: 'true', PageSize: '50' })
  const response = z.object({ results: z.array(Regulation), meta: z.object({ next_page_url: z.string().nullable() }) })
    .parse(await smsProviderRequest(context, 'numbers', `${root}/Regulations?${query}`))
  // More than one page is ambiguous; do not infer that a missing regulation means no bundle.
  if (response.meta.next_page_url) throw new SmsProviderError('REGULATIONS_INCOMPLETE')
  if (response.results.some((item) => item.iso_country !== country)) throw new SmsProviderError(
    'REGULATION_COUNTRY_MISMATCH')
  return response.results
}

export const smsCreateEndUser = async (context: SmsProviderContext, input: {
  name: string; attributes: Record<string, unknown>
}): Promise<string> => parseSmsMutation(z.object({ sid: smsSid('IT') }), await smsProviderRequest(context,
  'numbers', `${root}/EndUsers`, {
  method: 'POST', fields: { FriendlyName: input.name, Type: 'business', Attributes: JSON.stringify(input.attributes) },
})).sid

export const smsDocumentTypes = async (context: SmsProviderContext) => {
  const response = z.object({ supporting_document_types: z.array(attributes),
    meta: z.object({ next_page_url: z.string().nullable() }) }).parse(
    await smsProviderRequest(context, 'numbers', `${root}/SupportingDocumentTypes?PageSize=100`),
  )
  if (response.meta.next_page_url) throw new SmsProviderError('DOCUMENT_TYPES_INCOMPLETE')
  return response.supporting_document_types
}

export const smsCreateDocument = async (context: SmsProviderContext, input: {
  name: string; type: string; attributes: Record<string, unknown>; file: Blob; fileName: string
}): Promise<string> => {
  const form = new FormData()
  form.set('FriendlyName', input.name)
  form.set('Type', input.type)
  form.set('Attributes', JSON.stringify(input.attributes))
  form.set('File', input.file, input.fileName)
  return parseSmsMutation(z.object({ sid: smsSid('RD') }), await smsProviderRequest(context, 'numbers-upload',
    `${root}/SupportingDocuments`, { method: 'POST', multipart: form })).sid
}

export const smsCreateBundle = async (context: SmsProviderContext, input: {
  name: string; email: string; regulationSid: string; statusCallback: string
}): Promise<SmsProviderBundle> => parseSmsMutation(Bundle, await smsProviderRequest(context, 'numbers',
  `${root}/Bundles`, {
  method: 'POST', fields: { FriendlyName: input.name, Email: z.string().email().parse(input.email),
    RegulationSid: smsSid('RN').parse(input.regulationSid), StatusCallback: z.string().url().parse(
      input.statusCallback) },
}))

export const smsAssignBundleItem = async (context: SmsProviderContext, bundleSid: string,
  itemSid: string): Promise<void> => {
  await smsProviderRequest(context, 'numbers', `${root}/Bundles/${smsSid('BU').parse(bundleSid)}/ItemAssignments`, {
    method: 'POST', fields: { ObjectSid: z.union([smsSid('IT'), smsSid('RD')]).parse(itemSid) },
  })
}

export const smsEvaluateBundle = async (context: SmsProviderContext, bundleSid: string) =>
  z.object({ status: z.enum(['compliant', 'noncompliant']), results: z.array(attributes) }).parse(
    await smsProviderRequest(context, 'numbers', `${root}/Bundles/${smsSid('BU').parse(bundleSid)}/Evaluations`,
      { method: 'POST' }),
  )

export const smsReadBundle = async (context: SmsProviderContext, bundleSid: string): Promise<SmsProviderBundle> => {
  const result = Bundle.parse(await smsProviderRequest(context, 'numbers',
    `${root}/Bundles/${smsSid('BU').parse(bundleSid)}`))
  if (result.sid !== bundleSid || result.account_sid !== context.config.accountSid) throw new SmsProviderError('RECEIPT_MISMATCH')
  return result
}

export const smsSubmitBundle = async (context: SmsProviderContext, bundleSid: string): Promise<SmsProviderBundle> =>
  parseSmsMutation(Bundle, await smsProviderRequest(context, 'numbers',
    `${root}/Bundles/${smsSid('BU').parse(bundleSid)}`, {
    method: 'POST', fields: { Status: 'pending-review' },
  }))
