import { PhoneNumberType, type SmsCountryChoices } from '@nessie/schemas'
import { smsCountryAddressPolicyReader } from './sms-application-address-policy.js'
import { phoneDiscoveryContext, phoneOffersForCountry } from './sms-provider-numbers.js'
import { smsRegulations } from './sms-provider-regulatory.js'
import { SmsCountryCode, SmsProviderError, type SmsProviderContext } from './sms-provider-request.js'

type Choice = SmsCountryChoices['types'][number]
type AddressPolicy = Choice['addressPolicy']
type Offer = Awaited<ReturnType<typeof phoneOffersForCountry>>['numbers'][number]

const offerAddressPolicy = (businessPolicy: AddressPolicy, stock: Offer['addressRequirements']): AddressPolicy => {
  // A foreign-only address has no equivalent in the country picker. The number detail retains the exact rule.
  if (stock === 'foreign') return 'unknown'
  if (stock === 'local' && businessPolicy === 'worldwide') return 'domestic'
  return businessPolicy
}

const readCountryChoices = async (context: SmsProviderContext, country: string): Promise<SmsCountryChoices> => {
  const inventory = await phoneOffersForCountry(context, country)
  const readPolicy = smsCountryAddressPolicyReader(context, country)
  const groups = await Promise.all(PhoneNumberType.options.map(async (numberType) => {
    const stock = inventory.numbers.filter((offer) => offer.numberType === numberType)
    if (!stock.length) return []
    let businessPolicy: AddressPolicy = 'unknown'
    try {
      const regulations = await smsRegulations(context, country, numberType)
      if (regulations.length <= 1) businessPolicy = await readPolicy(numberType, regulations[0] ?? null)
    } catch { /* The stock still exists when its business address rule cannot be confirmed. */ }
    const byPolicy = new Map<AddressPolicy, Choice>()
    for (const offer of stock) {
      const addressPolicy = offerAddressPolicy(businessPolicy, offer.addressRequirements)
      const choice = byPolicy.get(addressPolicy) ?? { numberType, addressPolicy, sms: false, voice: false }
      choice.sms ||= offer.sms
      choice.voice ||= offer.voice === true
      byPolicy.set(addressPolicy, choice)
    }
    return [...byPolicy.values()]
  }))
  const types = groups.flat()
  const incomplete = inventory.incomplete || inventory.numbers.some((offer) => offer.voice === null)
    || types.some((choice) => choice.addressPolicy === 'unknown')
  return { country, types, incomplete }
}

// Each scan already bounds its inventory requests (three resources, three capability filters, one price catalogue).
// Limit scans across all callers, including when a second administrator opens the picker on a cold cache.
let activeScans = 0
const waiting: (() => void)[] = []
const boundedScan = async (provider: SmsProviderContext, country: string) => {
  const context = phoneDiscoveryContext(provider)
  if (activeScans < 2) activeScans++
  else {
    if (waiting.length >= 12) throw new SmsProviderError('DISCOVERY_BUSY')
    await new Promise<void>((resolve) => waiting.push(resolve))
  }
  try { return await readCountryChoices(context, country) }
  finally {
    const next = waiting.shift()
    if (next) next()
    else activeScans--
  }
}

type CountryCache = {
  completed: Map<string, { result: SmsCountryChoices | null; expiresAt: number }>
  pending: Map<string, Promise<SmsCountryChoices>>
}
const caches = new WeakMap<SmsProviderContext['config'], CountryCache>()

/** Cache only country, rental classes, capabilities and address rules. Purchase always checks the individual offer. */
export const phoneCountryChoices = async (provider: SmsProviderContext, country: string):
  Promise<SmsCountryChoices> => {
  SmsCountryCode.parse(country)
  const cache: CountryCache = caches.get(provider.config) ?? { completed: new Map(), pending: new Map() }
  caches.set(provider.config, cache)
  const key = [provider.config.accountSid, provider.config.region ?? 'us1', country].join('/')
  const cached = cache.completed.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    if (!cached.result) throw new SmsProviderError('INVENTORY_UNAVAILABLE')
    return cached.result
  }
  const pending = cache.pending.get(key)
  if (pending) return pending
  const remember = (result: SmsCountryChoices | null) => {
    cache.completed.delete(key)
    if (cache.completed.size >= 256) cache.completed.delete(cache.completed.keys().next().value!)
    cache.completed.set(key, { result, expiresAt: Date.now() + (result && !result.incomplete ? 60_000 : 5_000) })
  }
  const scan = boundedScan(provider, country).then((result) => {
    remember(result)
    return result
  }, (error: unknown) => {
    if (!(error instanceof SmsProviderError && error.code === 'DISCOVERY_BUSY')) remember(null)
    throw error
  }).finally(() => cache.pending.delete(key))
  cache.pending.set(key, scan)
  return scan
}
