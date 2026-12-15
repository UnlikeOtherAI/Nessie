import { z } from 'zod'
import { SmsCountryCode, SmsE164, SmsProviderError, smsProviderRequest,
  type SmsProviderContext } from './sms-provider-request.js'

/** Basic Lookup establishes actual E.164 country; it does not establish carrier-specific SMS pricing. */
export const smsDestinationCountry = async (provider: SmsProviderContext, destination: string) => {
  const phone = SmsE164.parse(destination)
  const value = z.object({ phone_number: SmsE164, country_code: SmsCountryCode }).parse(
    await smsProviderRequest(provider, 'lookups', `/v2/PhoneNumbers/${encodeURIComponent(phone)}`))
  if (value.phone_number !== phone) throw new SmsProviderError('DESTINATION_UNVERIFIED')
  return value.country_code
}
