import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { safeFetch } from '@nessie/runtime'
import { BILLING_SMS_PATHS, billingSmsNumberV1JsonSchema,
  type BillingSmsNumberV1 } from '@unlikeotherai/billing-statement-protocol'
import { invalidUoaBillingResponse } from './uoa-billing-client.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const validateNumber = ajv.compile<BillingSmsNumberV1>(billingSmsNumberV1JsonSchema)

/** Dedicated SMS recovery capability. No Ledger runtime key or fabricated human assertion. */
export const createUoaSmsRuntime = (env: NodeJS.ProcessEnv = process.env) => {
  const appKey = env.UOA_SMS_RUNTIME_APP_KEY_NESSIE?.trim()
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) return null
  const origin = new URL(env.UOA_BASE_URL ?? 'https://authentication.unlikeotherai.com')
  if ((!['https:', ...(env.NODE_ENV === 'production' ? [] : ['http:'])].includes(origin.protocol))
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null
  const post = async (path: string, body: Record<string, string>) => {
    const response = await safeFetch(new URL(path, origin), { method: 'POST',
      headers: { 'X-UOA-App-Key': appKey, 'Content-Type': 'application/json', Accept: 'application/json',
        'Cache-Control': 'no-store' }, body: JSON.stringify({ product: 'nessie', ...body }) }, { maxRedirects: 0 })
    if (!response.ok) throw new Error('SMS billing recovery unavailable')
    return response.json()
  }
  return { attachNumber: async (input: { resourceId: string; accountSid: string; providerSid: string }) => {
    const value = await post(BILLING_SMS_PATHS.numberAttach, { resource_id: input.resourceId,
      account_sid: input.accountSid, phone_number_sid: input.providerSid })
    if (!validateNumber(value) || value.resource_id !== input.resourceId || value.state !== 'active'
      || !value.acquisition_authorized) return invalidUoaBillingResponse('an invalid phone number attachment')
  }, endNumber: async (resourceId: string, reason: 'released' | 'acquisition_unavailable') => {
    const value = await post(BILLING_SMS_PATHS.numberEnd, { resource_id: resourceId, reason })
    if (!validateNumber(value) || value.resource_id !== resourceId
      || !['ending', 'ended', 'refund_required', 'recovery_required'].includes(value.state)
      || value.acquisition_authorized) return invalidUoaBillingResponse('an invalid phone number cancellation')
  } }
}
