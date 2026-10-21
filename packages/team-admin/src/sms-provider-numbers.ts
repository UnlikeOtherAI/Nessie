import { z } from 'zod'
import { SmsCountryCode, SmsE164, SmsProviderError, smsSid, smsProviderRequest,
  parseSmsMutation } from './sms-provider-request.js'
import { assertSmsRegionNumber, assertSmsNumberRegion, smsRegionSupportsCountry } from './sms-provider-region.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const capabilities = z.object({ sms: z.boolean().optional(), SMS: z.boolean().optional(),
  voice: z.boolean().optional(), Voice: z.boolean().optional() }).default({})
  .transform((value) => ({
    sms: (value.sms === true || value.SMS === true) && value.sms !== false && value.SMS !== false,
    // Absence is unknown, not proof that a number cannot receive calls.
    voice: value.voice === false || value.Voice === false ? false
      : value.voice === true || value.Voice === true ? true : null,
  }))
const inventory = z.object({ available_phone_numbers: z.array(z.object({
  phone_number: SmsE164, iso_country: SmsCountryCode,
  address_requirements: z.enum(['none', 'any', 'local', 'foreign']),
  // The REST inventory returns `SMS`; Twilio's published schema also names
  // `sms`. Require an explicit true and reject contradictory capability flags.
  capabilities,
})) })
const acquired = z.object({ sid: smsSid('PN'), account_sid: smsSid('AC'), phone_number: SmsE164 })
const owned = acquired.extend({ capabilities })
const accountPath = (context: SmsProviderContext) =>
  `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}`

/** Country discovery establishes offered types only; inventory and approval are separate reads. */
export const smsMobileCountries = async (context: SmsProviderContext) => {
  const response = z.object({ countries: z.array(z.object({ country_code: SmsCountryCode, country: z.string(),
    subresource_uris: z.object({ mobile: z.string().optional() }) })), next_page_uri: z.string().nullish() })
    .parse(await smsProviderRequest(context, 'api', `${accountPath(context)}/AvailablePhoneNumbers.json?PageSize=1000`))
  if (response.next_page_uri) throw new SmsProviderError('COUNTRIES_INCOMPLETE')
  return response.countries.filter((country) => country.subresource_uris.mobile
    && smsRegionSupportsCountry(context, country.country_code))
    .map((country) => ({ country: country.country_code, name: country.country }))
}

/** Digits a person wants in the number, as the provider's `Contains` pattern takes them: 2 to 10 digits. */
export const SmsDigits = z.string().regex(/^\d{2,10}$/)

const mobileNumbers = async (context: SmsProviderContext, country: string,
  query: Record<string, string>, requireVoice: boolean) => {
  SmsCountryCode.parse(country)
  const result = inventory.parse(await smsProviderRequest(context, 'api',
    `${accountPath(context)}/AvailablePhoneNumbers/${country}/Mobile.json?`
    + new URLSearchParams({ SmsEnabled: 'true', ...(requireVoice ? { VoiceEnabled: 'true' } : {}),
      ...query })))
  return result.available_phone_numbers.filter((item) => item.iso_country === country && item.capabilities.sms
    && (!requireVoice || item.capabilities.voice === true)
    && (context.config.region !== 'ie1' || !item.phone_number.startsWith('+1')))
    .map((item) => ({ number: item.phone_number, country, mobile: true as const, sms: true as const,
      voice: item.capabilities.voice,
      addressRequirements: item.address_requirements, available: item.address_requirements === 'none' }))
}

/**
 * Only this resource can establish mobile inventory; never fall back to Local. The provider answers a different
 * sample of its numbers on every read, so this is what to offer, never what to look a chosen number up in.
 */
export const smsMobileInventory = async (context: SmsProviderContext, country: string,
  digits?: string, requireVoice = false) =>
  mobileNumbers(context, country, { ...(digits ? { Contains: SmsDigits.parse(digits) } : {}),
    PageSize: '30' }, requireVoice)

/** Whether one chosen number is still available, asked for exactly; null when it is not. */
export const smsFindAvailableNumber = async (context: SmsProviderContext, country: string,
  number: string, requireVoice = false) =>
  (await mobileNumbers(context, country, { Contains: SmsE164.parse(number), PageSize: '5' }, requireVoice))
    .find((item) => item.number === number) ?? null

/** Called only after a durable claim. A timeout must be reconciled, never purchased again. */
export const smsAcquireNumber = async (context: SmsProviderContext, input: {
  number: string; operationId: string; bundleSid: string | null; addressSid?: string | null; inboundUrl: string
}) => {
  assertSmsRegionNumber(context, input.number)
  const result = parseSmsMutation(acquired, await smsProviderRequest(context, 'api',
    `${accountPath(context)}/IncomingPhoneNumbers.json`, {
    method: 'POST', fields: {
      PhoneNumber: SmsE164.parse(input.number), FriendlyName: `Nessie ${input.operationId}`,
      ...(context.config.region === 'ie1' ? {} : {
        SmsUrl: z.string().url().parse(input.inboundUrl), SmsMethod: 'POST' }),
      ...(input.bundleSid ? { BundleSid: smsSid('BU').parse(input.bundleSid) } : {}),
      ...(input.addressSid ? { AddressSid: smsSid('AD').parse(input.addressSid) } : {}),
    },
  }))
  if (result.account_sid !== context.config.accountSid || result.phone_number !== input.number) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return { sid: result.sid, accountSid: result.account_sid, number: result.phone_number }
}

export const smsFindOwnedNumber = async (context: SmsProviderContext, number: string) => {
  const result = z.object({ incoming_phone_numbers: z.array(acquired.extend({ friendly_name: z.string() })) })
    .parse(await smsProviderRequest(context, 'api', `${accountPath(context)}/IncomingPhoneNumbers.json?`
      + new URLSearchParams({ PhoneNumber: SmsE164.parse(number), PageSize: '30' })))
  return result.incoming_phone_numbers
}

export const smsReleaseNumber = async (context: SmsProviderContext, sid: string): Promise<void> => {
  await smsProviderRequest(context, 'api',
    `${accountPath(context)}/IncomingPhoneNumbers/${smsSid('PN').parse(sid)}.json`,
    { method: 'DELETE', expectedStatus: 204 })
}

export const smsReadOwnedNumber = async (context: SmsProviderContext, sid: string) => {
  try {
    const result = owned.parse(await smsProviderRequest(context, 'api',
      `${accountPath(context)}/IncomingPhoneNumbers/${smsSid('PN').parse(sid)}.json`))
    if (result.account_sid !== context.config.accountSid || result.sid !== sid) throw new SmsProviderError(
      'RECEIPT_MISMATCH')
    return result
  } catch (error) {
    if (error instanceof SmsProviderError && error.code === 'TWILIO_20404') return null
    throw error
  }
}

export const smsConfigureNumber = async (context: SmsProviderContext, sid: string,
  inboundUrl: string): Promise<void> => {
  const result = parseSmsMutation(acquired, await smsProviderRequest(context, 'api-messaging',
    `${accountPath(context)}/IncomingPhoneNumbers/${smsSid('PN').parse(sid)}.json`, {
    method: 'POST', fields: { SmsUrl: z.string().url().parse(inboundUrl), SmsMethod: 'POST' },
  }))
  if (result.sid !== sid || result.account_sid !== context.config.accountSid) throw new SmsProviderError(
    'RECEIPT_MISMATCH', true)
}

export const smsReadNumberRouting = async (context: SmsProviderContext, sid: string) => {
  // A newly provisioned IE1 number has no webhook yet: Twilio returns both fields as null.
  // Read that state so recovery can configure it, rather than rejecting the read before the repair.
  const result = acquired.extend({ sms_url: z.string().url().nullable(), sms_method: z.string().nullable() }).parse(
    await smsProviderRequest(context, 'api-messaging',
      `${accountPath(context)}/IncomingPhoneNumbers/${smsSid('PN').parse(sid)}.json`))
  if (result.sid !== sid || result.account_sid !== context.config.accountSid) throw new SmsProviderError(
    'RECEIPT_MISMATCH')
  await assertSmsNumberRegion(context, result.phone_number)
  return result
}
