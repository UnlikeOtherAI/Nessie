import { z } from 'zod'
import { PhoneNumberType } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { stableStringify } from '@nessie/db'
import { SmsCountryCode, SmsProviderError, smsSid, smsProviderRequest,
  parseSmsMutation } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

export { smsBusinessAddressPolicy, smsCountryAddressPolicyReader, smsCountryGuidance } from './sms-application-address-policy.js'

const root = '/v2/RegulatoryCompliance'
const json: z.ZodType<Prisma.InputJsonValue | null> = z.lazy(() => z.union([
  z.string(), z.number().finite(), z.boolean(), z.null(), z.array(json), z.record(json),
]))
const attributes = z.record(json)
const Regulation = z.object({
  sid: smsSid('RN'), iso_country: SmsCountryCode, number_type: PhoneNumberType,
  end_user_type: z.literal('business'), requirements: attributes,
})
export const SmsRegulationSchema = Regulation
export const SmsProviderBundleSchema = z.object({
  sid: smsSid('BU'), account_sid: smsSid('AC'), regulation_sid: smsSid('RN'),
  status: z.enum(['draft', 'pending-review', 'in-review', 'twilio-rejected',
    'twilio-approved', 'provisionally-approved']),
  valid_until: z.string().refine((value) => Number.isFinite(Date.parse(value))).nullable(),
})
const Bundle = SmsProviderBundleSchema
export const SmsProviderEndUserSchema = z.object({ sid: smsSid('IT'), account_sid: smsSid('AC'),
  friendly_name: z.string(), type: z.literal('business'), attributes })
export const SmsProviderDocumentSchema = z.object({ sid: smsSid('RD'), account_sid: smsSid('AC'),
  friendly_name: z.string(), type: z.string(), attributes })
export const SmsProviderAssignmentSchema = z.object({ sid: smsSid('BV'), account_sid: smsSid('AC'),
  bundle_sid: smsSid('BU'), object_sid: z.union([smsSid('IT'), smsSid('RD')]) })
export const SmsProviderEvaluationSchema = z.object({ sid: smsSid('EL'), account_sid: smsSid('AC'),
  bundle_sid: smsSid('BU'), regulation_sid: smsSid('RN'), status: z.enum(['compliant', 'noncompliant']),
  results: z.array(attributes), date_created: z.string().refine((value) => Number.isFinite(Date.parse(value))) })
export type SmsRegulation = z.infer<typeof Regulation>
export type SmsProviderBundle = z.infer<typeof Bundle>

export const smsRegulations = async (context: SmsProviderContext, country: string,
  numberType = 'mobile'): Promise<SmsRegulation[]> => {
  const query = new URLSearchParams({ IsoCountry: SmsCountryCode.parse(country),
    NumberType: PhoneNumberType.parse(numberType),
    EndUserType: 'business', IncludeConstraints: 'true', PageSize: '50' })
  const response = z.object({ results: z.array(Regulation), meta: z.object({ next_page_url: z.string().nullable() }) })
    .parse(await smsProviderRequest(context, 'numbers', `${root}/Regulations?${query}`))
  // More than one page is ambiguous; do not infer that a missing regulation means no bundle.
  if (response.meta.next_page_url) throw new SmsProviderError('REGULATIONS_INCOMPLETE')
  if (response.results.some((item) => item.iso_country !== country || item.number_type !== numberType)) {
    throw new SmsProviderError('REGULATION_COUNTRY_MISMATCH')
  }
  return response.results
}

export const smsCreateEndUser = async (context: SmsProviderContext, input: {
  name: string; attributes: Record<string, unknown>
}): Promise<string> => {
  const result = parseSmsMutation(SmsProviderEndUserSchema, await smsProviderRequest(context,
  'numbers', `${root}/EndUsers`, {
  method: 'POST', fields: { FriendlyName: input.name, Type: 'business', Attributes: JSON.stringify(input.attributes) },
}))
  if (result.account_sid !== context.config.accountSid || result.friendly_name !== input.name
    || stableStringify(result.attributes) !== stableStringify(input.attributes)) throw new SmsProviderError(
    'RECEIPT_MISMATCH', true)
  return result.sid
}

export const smsDocumentTypes = async (context: SmsProviderContext) => {
  const response = z.object({ supporting_document_types: z.array(attributes),
    meta: z.object({ next_page_url: z.string().nullable() }) }).parse(
    await smsProviderRequest(context, 'numbers', `${root}/SupportingDocumentTypes?PageSize=100`),
  )
  if (response.meta.next_page_url) throw new SmsProviderError('DOCUMENT_TYPES_INCOMPLETE')
  return response.supporting_document_types
}

export const smsCreateDocument = async (context: SmsProviderContext, input: {
  name: string; type: string; attributes: Record<string, unknown>; file?: Blob; fileName?: string
}): Promise<string> => {
  if (input.file && (input.file.size < 1 || input.file.size > 5000000
    || !['application/pdf', 'image/jpeg', 'image/png'].includes(input.file.type))) {
    throw new SmsProviderError('DOCUMENT_BYTES_INVALID')
  }
  const form = new FormData()
  form.set('FriendlyName', input.name)
  form.set('Type', input.type)
  form.set('Attributes', JSON.stringify(input.attributes))
  if (input.file) form.set('File', input.file, input.fileName)
  const result = parseSmsMutation(SmsProviderDocumentSchema, await smsProviderRequest(context,
    input.file ? 'numbers-upload' : 'numbers', `${root}/SupportingDocuments`, input.file
      ? { method: 'POST', multipart: form } : { method: 'POST', fields: {
        FriendlyName: input.name, Type: input.type, Attributes: JSON.stringify(input.attributes),
      } }))
  if (result.account_sid !== context.config.accountSid || result.friendly_name !== input.name
    || result.type !== input.type || stableStringify(result.attributes) !== stableStringify(input.attributes)) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result.sid
}

export const smsCreateBundle = async (context: SmsProviderContext, input: {
  name: string; email: string; regulationSid: string; statusCallback: string
}): Promise<SmsProviderBundle> => {
  const result = parseSmsMutation(Bundle.extend({ friendly_name: z.string(), email: z.string(),
    status_callback: z.string() }), await smsProviderRequest(context, 'numbers',
  `${root}/Bundles`, {
  method: 'POST', fields: { FriendlyName: input.name, Email: z.string().email().parse(input.email),
    RegulationSid: smsSid('RN').parse(input.regulationSid), StatusCallback: z.string().url().parse(
      input.statusCallback) },
}))
  if (result.account_sid !== context.config.accountSid || result.regulation_sid !== input.regulationSid
    || result.friendly_name !== input.name || result.email !== input.email
    || result.status_callback !== input.statusCallback) throw new SmsProviderError('RECEIPT_MISMATCH', true)
  return result
}

export const smsAssignBundleItem = async (context: SmsProviderContext, bundleSid: string,
  itemSid: string): Promise<void> => {
  const result = parseSmsMutation(SmsProviderAssignmentSchema, await smsProviderRequest(context, 'numbers',
    `${root}/Bundles/${smsSid('BU').parse(bundleSid)}/ItemAssignments`, {
    method: 'POST', fields: { ObjectSid: z.union([smsSid('IT'), smsSid('RD')]).parse(itemSid) },
  }))
  if (result.account_sid !== context.config.accountSid || result.bundle_sid !== bundleSid
    || result.object_sid !== itemSid) throw new SmsProviderError('RECEIPT_MISMATCH', true)
}

export const smsEvaluateBundle = async (context: SmsProviderContext, bundleSid: string) => {
  const result = parseSmsMutation(SmsProviderEvaluationSchema,
    await smsProviderRequest(context, 'numbers', `${root}/Bundles/${smsSid('BU').parse(bundleSid)}/Evaluations`,
      { method: 'POST' }),
  )
  if (result.account_sid !== context.config.accountSid || result.bundle_sid !== bundleSid) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result
}

export const smsReadBundle = async (context: SmsProviderContext, bundleSid: string): Promise<SmsProviderBundle> => {
  const result = Bundle.parse(await smsProviderRequest(context, 'numbers',
    `${root}/Bundles/${smsSid('BU').parse(bundleSid)}`))
  if (result.sid !== bundleSid || result.account_sid !== context.config.accountSid) throw new SmsProviderError('RECEIPT_MISMATCH')
  return result
}

export const smsSubmitBundle = async (context: SmsProviderContext, bundleSid: string): Promise<SmsProviderBundle> => {
  const result = parseSmsMutation(Bundle, await smsProviderRequest(context, 'numbers',
    `${root}/Bundles/${smsSid('BU').parse(bundleSid)}`, {
    method: 'POST', fields: { Status: 'pending-review' },
  }))
  if (result.sid !== bundleSid || result.account_sid !== context.config.accountSid
    || !['pending-review', 'in-review'].includes(result.status)) throw new SmsProviderError('RECEIPT_MISMATCH', true)
  return result
}

/** Twilio deletes only draft, rejected and approved bundles with no active numbers; assigned items are kept. */
export const smsDeleteBundle = async (context: SmsProviderContext, bundleSid: string): Promise<void> => {
  await smsProviderRequest(context, 'numbers', `${root}/Bundles/${smsSid('BU').parse(bundleSid)}`,
    { method: 'DELETE', expectedStatus: 204 })
}
