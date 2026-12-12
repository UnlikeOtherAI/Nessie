import { z } from 'zod'
import { localPhoneNumberRentalType } from '@unlikeotherai/billing-statement-protocol'
import type { PhoneNumberType } from '@nessie/schemas'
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

const advertisedResources = z.object({
  mobile: z.string().optional(), local: z.string().optional(), toll_free: z.string().optional(),
})

/** Bound all sequential and parallel requests in a discovery read to one deadline. */
export const phoneDiscoveryContext = (context: SmsProviderContext, deadline = AbortSignal.timeout(8_000)):
  SmsProviderContext => ({
  ...context,
  fetchImpl: (url, init, options) => context.fetchImpl(url, { ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline }, options),
})

/** Country discovery establishes offered types only; inventory and approval are separate reads. */
export const phoneCountries = async (context: SmsProviderContext, mobileOnly = false) => {
  const response = z.object({ countries: z.array(z.object({ country_code: SmsCountryCode, country: z.string(),
    subresource_uris: advertisedResources })), next_page_uri: z.string().nullish() })
    .parse(await smsProviderRequest(context, 'api', `${accountPath(context)}/AvailablePhoneNumbers.json?PageSize=1000`))
  if (response.next_page_uri) throw new SmsProviderError('COUNTRIES_INCOMPLETE')
  return response.countries.filter((country) => (country.subresource_uris.mobile
    || !mobileOnly && (country.subresource_uris.local || country.subresource_uris.toll_free))
    && smsRegionSupportsCountry(context, country.country_code))
    .map((country) => ({ country: country.country_code, name: country.country }))
}

export const smsMobileCountries = (context: SmsProviderContext) => phoneCountries(context, true)

/** Digits a person wants in the number, as the provider's `Contains` pattern takes them: 2 to 10 digits. */
export const SmsDigits = z.string().regex(/^\d{2,10}$/)

type Resource = 'Mobile' | 'Local' | 'TollFree'
const resourceFor = (type: PhoneNumberType): Resource =>
  type === 'mobile' ? 'Mobile' : type === 'toll-free' ? 'TollFree' : 'Local'

const localRentalTypes = async (context: SmsProviderContext, country: string) => {
  SmsCountryCode.parse(country)
  const catalog = z.object({ iso_country: z.literal(country), phone_number_prices: z.array(z.object({
    number_type: z.string(),
  })) }).parse(await smsProviderRequest(context, 'pricing', '/v1/PhoneNumbers/Countries/' + country))
  return catalog.phone_number_prices.map((price) => price.number_type)
}

const readInventory = async (context: SmsProviderContext, country: string, resource: Resource,
  query: Record<string, string>) => {
  const body = await smsProviderRequest(context, 'api',
    `${accountPath(context)}/AvailablePhoneNumbers/${SmsCountryCode.parse(country)}/${resource}.json?${new URLSearchParams(query)}`)
  return inventory.parse(body).available_phone_numbers.filter((row) => row.iso_country === country
    && (context.config.region !== 'ie1' || !row.phone_number.startsWith('+1')))
}

const readOffers = async (context: SmsProviderContext, country: string, resource: Resource,
  search: Record<string, string>, filters: Record<string, string>[]) => {
  // Let every inventory request finish even when the pricing lookup fails.
  const [pages, [pricing]] = await Promise.all([
    Promise.allSettled(filters.map((filter) => readInventory(context, country, resource, { ...search, ...filter }))),
    Promise.allSettled(resource === 'Local' ? [localRentalTypes(context, country)] : []),
  ])
  if (pricing?.status === 'rejected') throw pricing.reason
  const rentalTypes = pricing?.value ?? []
  const firstFailure = pages.find((page) => page.status === 'rejected')
  if (firstFailure && pages.every((page) => page.status === 'rejected')) throw firstFailure.reason
  const rows = pages.flatMap((page) => page.status === 'fulfilled' ? page.value : [])
  const unique = new Map<string, (typeof rows)[number]>()
  const conflicts = new Set<string>()
  for (const row of rows) {
    const prior = unique.get(row.phone_number)
    if (prior && (prior.capabilities.sms !== row.capabilities.sms || prior.capabilities.voice !== row.capabilities.voice
      || prior.address_requirements !== row.address_requirements)) conflicts.add(row.phone_number)
    unique.set(row.phone_number, row)
  }
  for (const number of conflicts) unique.delete(number)
  let incomplete = Boolean(firstFailure) || conflicts.size > 0
  const numbers = [...unique.values()].flatMap((item) => {
    const numberType: PhoneNumberType | null = resource === 'Mobile' ? 'mobile' : resource === 'TollFree' ? 'toll-free'
      : localPhoneNumberRentalType(country, item.phone_number, rentalTypes)
    if (!numberType) { incomplete = true; return [] }
    if (!item.capabilities.sms && item.capabilities.voice !== true) return []
    return [{ number: item.phone_number, country, numberType, mobile: resource === 'Mobile',
      sms: item.capabilities.sms, voice: item.capabilities.voice, addressRequirements: item.address_requirements,
      available: item.address_requirements === 'none' }]
  })
  return { numbers, incomplete }
}

// Query dual-capable stock explicitly so an SMS-only first page cannot hide it.
const dualFilter = { SmsEnabled: 'true', VoiceEnabled: 'true' }
const voiceFilter = { VoiceEnabled: 'true' }
const capabilityFilters: Record<string, string>[] = [dualFilter, { SmsEnabled: 'true' }, voiceFilter]

export const phoneOffersForCountry = async (provider: SmsProviderContext, country: string) => {
  const context = phoneDiscoveryContext(provider)
  SmsCountryCode.parse(country)
  if (!smsRegionSupportsCountry(context, country)) return { numbers: [], incomplete: false }
  const metadata = z.object({ country_code: z.literal(country), subresource_uris: advertisedResources })
    .parse(await smsProviderRequest(context, 'api', `${accountPath(context)}/AvailablePhoneNumbers/${country}.json`))
  const resources: Resource[] = []
  if (metadata.subresource_uris.mobile) resources.push('Mobile')
  if (metadata.subresource_uris.local) resources.push('Local')
  if (metadata.subresource_uris.toll_free) resources.push('TollFree')
  const reads = await Promise.allSettled(resources.map((resource) =>
    readOffers(context, country, resource, { PageSize: '30' }, capabilityFilters)))
  const failure = reads.find((read) => read.status === 'rejected')
  if (failure && reads.every((read) => read.status === 'rejected')) throw failure.reason
  return { numbers: reads.flatMap((read) => read.status === 'fulfilled' ? read.value.numbers : []),
    incomplete: reads.some((read) => read.status === 'rejected' || read.value.incomplete) }
}

export const phoneInventory = async (context: SmsProviderContext, country: string, numberType: PhoneNumberType,
  digits?: string, requireVoice = false) => {
  const search: Record<string, string> = { PageSize: '30' }
  if (digits) search.Contains = SmsDigits.parse(digits)
  const offers = await readOffers(context, country, resourceFor(numberType), search,
    requireVoice ? [dualFilter, voiceFilter] : capabilityFilters)
  const numbers = offers.numbers.filter((row) => row.numberType === numberType && (!requireVoice || row.voice === true))
  if (offers.incomplete && !numbers.length) throw new SmsProviderError('INVENTORY_INCOMPLETE')
  return numbers
}

export const smsMobileInventory = async (context: SmsProviderContext, country: string,
  digits?: string, requireVoice = false) => {
  const query: Record<string, string> = { SmsEnabled: 'true', PageSize: '30' }
  if (digits) query.Contains = SmsDigits.parse(digits)
  if (requireVoice) query.VoiceEnabled = 'true'
  const offers = await readOffers(context, country, 'Mobile', query, [{}])
  return offers.numbers.filter((row) => row.sms && (!requireVoice || row.voice === true))
    .map(({ numberType: _type, ...row }) => ({ ...row, mobile: true as const, sms: true as const }))
}

export const smsFindAvailableNumber = async (context: SmsProviderContext, country: string,
  number: string, requireVoice = false, numberType: PhoneNumberType = 'mobile', requireSms = true) => {
  const query: Record<string, string> = { Contains: SmsE164.parse(number), PageSize: '5' }
  if (requireVoice) query.VoiceEnabled = 'true'
  if (requireSms) query.SmsEnabled = 'true'
  const offers = await readOffers(context, country, resourceFor(numberType), query, [{}])
  if (offers.incomplete) throw new SmsProviderError('INVENTORY_INCOMPLETE')
  return offers.numbers.find((row) => row.number === number && row.numberType === numberType
    && (!requireVoice || row.voice === true) && (!requireSms || row.sms)) ?? null
}

/** Called only after a durable claim. A timeout must be reconciled, never purchased again. */
export const smsAcquireNumber = async (context: SmsProviderContext, input: {
  number: string; operationId: string; smsCapable?: boolean
  bundleSid: string | null; addressSid?: string | null; inboundUrl: string
}) => {
  assertSmsRegionNumber(context, input.number)
  const result = parseSmsMutation(acquired, await smsProviderRequest(context, 'api',
    `${accountPath(context)}/IncomingPhoneNumbers.json`, {
    method: 'POST', fields: {
      PhoneNumber: SmsE164.parse(input.number), FriendlyName: `Nessie ${input.operationId}`,
      ...(context.config.region === 'ie1' || input.smsCapable === false ? {} : {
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
