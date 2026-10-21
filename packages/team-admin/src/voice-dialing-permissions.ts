import { z } from 'zod'

import { SmsCountryCode, SmsProviderError, smsProviderRequest,
  type SmsProviderContext } from './sms-provider-request.js'

const countryResponse = z.object({
  iso_code: SmsCountryCode,
  low_risk_numbers_enabled: z.boolean(),
  high_risk_special_numbers_enabled: z.boolean(),
  high_risk_tollfraud_numbers_enabled: z.boolean(),
})

const read = async (provider: SmsProviderContext, country: string) => {
  const result = countryResponse.safeParse(
    await smsProviderRequest(provider, 'voice', `/v1/DialingPermissions/Countries/${country}`))
  if (!result.success) throw new SmsProviderError('INVALID_RESPONSE')
  return result.data
}

/** Enable this number's domestic low-risk destinations at account level. */
export const ensureDomesticVoiceDialing = async (
  provider: SmsProviderContext, rawCountry: string,
): Promise<void> => {
  const country = SmsCountryCode.parse(rawCountry)
  const current = await read(provider, country)
  if (current.iso_code !== country) throw new SmsProviderError('VOICE_COUNTRY_CHANGED')
  if (current.low_risk_numbers_enabled) return
  const updateRequest = JSON.stringify([{ iso_code: country,
    low_risk_numbers_enabled: 'true',
    high_risk_special_numbers_enabled: 'false',
    high_risk_tollfraud_numbers_enabled: 'false' }])
  try {
    await smsProviderRequest(provider, 'voice', '/v1/DialingPermissions/BulkCountryUpdates', {
      method: 'POST', fields: { UpdateRequest: updateRequest },
    })
  } catch (error) {
    // A lost POST response is not proof of failure. Re-read before a caller retries.
    const observed = await read(provider, country).catch(() => null)
    if (observed?.low_risk_numbers_enabled) return
    throw error
  }
  const verified = await read(provider, country)
  if (!verified.low_risk_numbers_enabled) {
    throw new SmsProviderError('VOICE_DIALING_PERMISSION_UNCONFIRMED')
  }
}

/** Never make a paid call merely because our local number setting is on. */
export const domesticVoiceDialingReady = async (
  provider: SmsProviderContext, rawCountry: string,
): Promise<boolean> => {
  const country = SmsCountryCode.parse(rawCountry)
  const current = await read(provider, country)
  return current.iso_code === country && current.low_risk_numbers_enabled
}
