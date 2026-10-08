import { z } from 'zod'
import { SmsCountryCode, SmsProviderError, smsSid, smsProviderRequest,
  parseSmsMutation } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

/** Structured legal address; neither document text nor a human profile is parsed into it. */
export const SmsLegalAddress = z.object({
  customerName: z.string().trim().min(1).max(160), street: z.string().trim().min(1).max(255),
  city: z.string().trim().min(1).max(100), region: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(1).max(32), country: SmsCountryCode,
}).strict()
export type SmsLegalAddressInput = z.infer<typeof SmsLegalAddress>
const address = z.object({ sid: smsSid('AD'), account_sid: smsSid('AC'),
  customer_name: z.string(), street: z.string(), city: z.string(), region: z.string(),
  postal_code: z.string(), iso_country: SmsCountryCode, friendly_name: z.string(),
  validated: z.boolean(), verified: z.boolean(),
})
const path = (context: SmsProviderContext) =>
  `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Addresses`
const matches = (value: z.infer<typeof address>, input: SmsLegalAddressInput) =>
  value.customer_name === input.customerName && value.street === input.street && value.city === input.city
  && value.region === input.region && value.postal_code === input.postalCode && value.iso_country === input.country

export const smsCreateAddress = async (context: SmsProviderContext, raw: SmsLegalAddressInput, operationId: string) => {
  const input = SmsLegalAddress.parse(raw)
  const result = parseSmsMutation(address, await smsProviderRequest(context, 'api', `${path(context)}.json`, {
    method: 'POST', fields: { CustomerName: input.customerName, Street: input.street, City: input.city,
      Region: input.region, PostalCode: input.postalCode, IsoCountry: input.country,
      FriendlyName: `Nessie ${operationId}`, AutoCorrectAddress: 'false' },
  }))
  if (result.account_sid !== context.config.accountSid || !matches(result, input)) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result
}
export const smsReadAddress = async (context: SmsProviderContext, sid: string) => {
  const result = address.parse(await smsProviderRequest(context, 'api',
    `${path(context)}/${smsSid('AD').parse(sid)}.json`))
  if (result.account_sid !== context.config.accountSid || result.sid !== sid) throw new SmsProviderError(
    'RECEIPT_MISMATCH')
  return result
}
export const smsFindAddress = async (context: SmsProviderContext, operationId: string, input: SmsLegalAddressInput) => {
  const result = z.object({ addresses: z.array(address), next_page_uri: z.string().nullable().optional() })
    .parse(await smsProviderRequest(context, 'api', `${path(context)}.json?`
      + new URLSearchParams({ FriendlyName: `Nessie ${operationId}`, PageSize: '1000' })))
  if (result.next_page_uri) throw new SmsProviderError('ADDRESS_RESULT_INCOMPLETE')
  return result.addresses.filter((item) => item.account_sid === context.config.accountSid
    && item.friendly_name === `Nessie ${operationId}` && matches(item, input))
}
