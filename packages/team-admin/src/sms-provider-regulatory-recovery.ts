import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsProviderError, smsProviderRequest, smsSid } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import { SmsProviderEndUserSchema, SmsProviderDocumentSchema, SmsProviderAssignmentSchema,
  SmsProviderBundleSchema, SmsProviderEvaluationSchema } from './sms-provider-regulatory.js'

/** Only documented same-origin pagination; incomplete/ambiguous results never authorize another create. */
const list = async <T>(context: SmsProviderContext, path: string, schema: z.ZodType<T>): Promise<T[]> => {
  const rows: T[] = [], seen = new Set<string>()
  let next: string | null = path + (path.includes('?') ? '&' : '?') + 'PageSize=1000'
  while (next) {
    if (seen.has(next) || seen.size >= 100) throw new SmsProviderError('REGULATORY_RESULTS_INCOMPLETE')
    seen.add(next)
    const url = new URL(next, 'https://numbers.twilio.com')
    if (url.origin !== 'https://numbers.twilio.com' || !url.pathname.startsWith('/v2/RegulatoryCompliance/')
      || url.username || url.password || url.hash) throw new SmsProviderError('REGULATORY_RESULTS_INCOMPLETE')
    const page = z.object({ results: z.array(schema), meta: z.object({ next_page_url: z.string().nullable() }) })
      .parse(await smsProviderRequest(context, 'numbers', url.pathname + url.search))
    rows.push(...page.results)
    next = page.meta.next_page_url
  }
  return rows
}
export const smsFindEndUser = async (context: SmsProviderContext, name: string, attributes: Record<string, unknown>) =>
  (await list(context, '/v2/RegulatoryCompliance/EndUsers', SmsProviderEndUserSchema))
    .filter((row) => row.account_sid === context.config.accountSid && row.friendly_name === name
      && stableStringify(row.attributes) === stableStringify(attributes))
export const smsFindDocument = async (context: SmsProviderContext, name: string, type: string,
  attributes: Record<string, unknown>) =>
  (await list(context, '/v2/RegulatoryCompliance/SupportingDocuments', SmsProviderDocumentSchema))
    .filter((row) => row.account_sid === context.config.accountSid && row.friendly_name === name && row.type === type
      && stableStringify(row.attributes) === stableStringify(attributes))
export const smsFindBundle = async (context: SmsProviderContext, name: string, regulationSid: string) =>
  (await list(context, '/v2/RegulatoryCompliance/Bundles?' + new URLSearchParams({ FriendlyName: name }),
    SmsProviderBundleSchema.extend({ friendly_name: z.string() })))
    .filter((row) => row.account_sid === context.config.accountSid && row.friendly_name === name
      && row.regulation_sid === regulationSid)
export const smsListBundleItems = async (context: SmsProviderContext, bundleSid: string) => {
  const rows = await list(context, `/v2/RegulatoryCompliance/Bundles/${smsSid('BU').parse(bundleSid)}/ItemAssignments`,
    SmsProviderAssignmentSchema)
  if (rows.some((row) => row.account_sid !== context.config.accountSid || row.bundle_sid !== bundleSid)) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  return rows
}
export const smsListBundleEvaluations = async (context: SmsProviderContext, bundleSid: string) => {
  const rows = await list(context, `/v2/RegulatoryCompliance/Bundles/${smsSid('BU').parse(bundleSid)}/Evaluations`,
    SmsProviderEvaluationSchema)
  if (rows.some((row) => row.account_sid !== context.config.accountSid || row.bundle_sid !== bundleSid)) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  return rows
}
export const smsReadSupportingDocument = async (context: SmsProviderContext, documentSid: string) => {
  const result = SmsProviderDocumentSchema.parse(await smsProviderRequest(context, 'numbers',
    `/v2/RegulatoryCompliance/SupportingDocuments/${smsSid('RD').parse(documentSid)}`))
  if (result.sid !== documentSid || result.account_sid !== context.config.accountSid) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  return result
}
