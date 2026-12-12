import { z } from 'zod'
import { SmsE164, SmsProviderError, smsProviderRequest, parseSmsMutation,
  type SmsProviderContext } from './sms-provider-request.js'

/** NANPA country/territory inventory, https://www.nanpa.com/about and
 * https://nanpa.com/resources/area-code-map/territories (checked 2026-10-11).
 * These ISO territories use +1; operator evidence cannot override the IE1 product exclusion.
 */
const nanpCountries = new Set(['US', 'CA', 'AI', 'AG', 'AS', 'BB', 'BM', 'BS', 'DM', 'DO',
  'GD', 'GU', 'JM', 'KN', 'KY', 'LC', 'MP', 'MS', 'PR', 'SX', 'TC', 'TT', 'VC', 'VG', 'VI'])
export const smsRegionSupportsCountry = (context: SmsProviderContext, country: string) =>
  context.config.region !== 'ie1' || !nanpCountries.has(country)

/** IE1 SMS does not support +1 long-code senders or recipients. No US fallback. */
export const assertSmsRegionNumber = (context: SmsProviderContext, number: string) => {
  SmsE164.parse(number)
  if (context.config.region === 'ie1' && number.startsWith('+1')) {
    throw new SmsProviderError('IE1_NUMBER_UNSUPPORTED')
  }
}
const Region = z.object({ phoneNumber: SmsE164, messagingRegion: z.enum(['us1', 'ie1']) })
const path = (number: string) => `/v3/PhoneNumbers/${encodeURIComponent(SmsE164.parse(number))}`

/** The v3 SMS routing control plane is US1-only even when the selected workload is IE1. */
const readRegion = async (context: SmsProviderContext, number: string) => {
  try {
    const result = Region.parse(await smsProviderRequest(context, 'routes', path(number)))
    if (result.phoneNumber !== number) throw new SmsProviderError('RECEIPT_MISMATCH')
    return result.messagingRegion
  } catch (error) {
    if (error instanceof SmsProviderError && error.code === 'TWILIO_20404') return null
    throw error
  }
}
export const assertSmsNumberRegion = async (context: SmsProviderContext, number: string) => {
  if (context.config.region !== 'ie1') return
  assertSmsRegionNumber(context, number)
  if (await readRegion(context, number) !== 'ie1') throw new SmsProviderError('SMS_REGION_UNVERIFIED')
}

/** New routing only; an existing service requires a separate explicit migration, never a silent move. */
export const configureSmsNumberRegion = async (context: SmsProviderContext, number: string,
  existingService: boolean) => {
  if (context.config.region !== 'ie1') return
  assertSmsRegionNumber(context, number)
  if (await readRegion(context, number) === 'ie1') return
  if (existingService) throw new SmsProviderError('SMS_REGION_MIGRATION_REQUIRED')
  const result = parseSmsMutation(Region, await smsProviderRequest(context, 'routes', path(number), {
    method: 'POST', fields: { messagingRegion: 'ie1' },
  }))
  if (result.phoneNumber !== number || result.messagingRegion !== 'ie1') {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  await assertSmsNumberRegion(context, number)
}
