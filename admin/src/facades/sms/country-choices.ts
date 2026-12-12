import type { PhoneNumberType, SmsBusiness, SmsCountryChoices } from '@nessie/schemas'

export type CountryFeature = 'calls' | 'sms' | PhoneNumberType

/** A local number can have a prefix-specific address rule. A country alone cannot establish that match. */
type AddressEvidence = Pick<SmsBusiness, 'country'> & { addresses: Pick<SmsBusiness['addresses'][number], 'country' | 'state'>[] }
const numberTypes = ['mobile', 'local', 'national', 'toll-free'] as const
export const countryFeatures = (summary: SmsCountryChoices, business: AddressEvidence | undefined, all: boolean) => {
  const domestic = business?.country === summary.country
    || business?.addresses.some((address) => address.state === 'ready' && address.country === summary.country)
  const types = summary.types.filter((type) => all || type.addressPolicy === 'worldwide'
    || (type.addressPolicy === 'domestic' && domestic))
  const features: CountryFeature[] = []
  if (types.some((type) => type.voice)) features.push('calls')
  if (types.some((type) => type.sms)) features.push('sms')
  features.push(...numberTypes.filter((numberType) => types.some((type) => type.numberType === numberType)))
  return features
}

export const countrySearchText = (text: string, locale?: string) =>
  text.trim().toLocaleLowerCase(locale).normalize('NFD').replace(/\p{M}/gu, '')
