import { createHash } from 'node:crypto'
import sanitizeHtml from 'sanitize-html'
import { readCommsMediaBody } from './comms-media-download.js'
import { SmsCountryCode, type SmsProviderContext } from './sms-provider-request.js'
import type { SmsRegulation } from './sms-provider-regulatory.js'
import { smsRegulatoryRequirements } from './sms-regulatory-requirements.js'

type AddressPolicy = 'worldwide' | 'domestic' | 'locality' | 'unknown'
export const smsCountryGuidance = (country: string) =>
  `https://www.twilio.com/en-us/guidelines/${SmsCountryCode.parse(country).toLowerCase()}/regulatory`

// Match complete address instructions. Conditional grants or new wording need human review.
const addressInstruction = (text: string, countryName: string): AddressPolicy => {
  const instruction = text.toLowerCase().trim().replace(/\.$/u, '')
    .replace(/\. must match the address appearing on the official registration document$/u, '')
    .replace(/(?:; |\. | )a po box is not acceptable(?: where a local address is required)?\.?/u, '')
    .replace(/^must be a valid address\. /u, '')
    .replace(/\.$/u, '')
  if (instruction === 'may be anywhere in the world') return 'worldwide'
  if (instruction === `must be within ${countryName}` || instruction === `must be a valid ${countryName} address`) {
    return 'domestic'
  }
  if (instruction === "must be within locality or region covered by the phone number's prefix") return 'locality'
  return 'unknown'
}

const plainText = (value: string) => value.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim().toLowerCase()
const businessAddress = /^(?:(?:registered )?business address|address)\b\s*/u

/** Read only the requested number class's business table, ignoring personal and representative addresses. */
export const smsGuidelineAddressPolicy = (html: string, regulation: SmsRegulation): AddressPolicy => {
  const markup = sanitizeHtml(html, {
    allowedTags: ['h1', 'h2', 'p', 'table', 'tr', 'td', 'br'], allowedAttributes: {} })
  const title = plainText(markup.match(/<h1>([\s\S]*?)<\/h1>/u)?.[1] ?? '')
  const suffix = ` (${regulation.iso_country.toLowerCase()})`
  if (!title.endsWith(suffix)) return 'unknown'
  const countryName = title.slice(0, -suffix.length)
  const sections = markup.split('<h2>').slice(1).filter((section) => {
    const heading = plainText(section.split('</h2>')[0]!)
    if (!heading.startsWith(countryName + ': ') || !heading.endsWith(' numbers')) return false
    return heading.slice(countryName.length + 2, -' numbers'.length).split(/,\s*| and /u)
      .includes(regulation.number_type)
  })
  if (sections.length !== 1) return 'unknown'
  let forBusiness = false
  let businessTables = 0
  const policies = new Set<AddressPolicy>()
  for (const match of sections[0]!.matchAll(/<p>([\s\S]*?)<\/p>|<table>([\s\S]*?)<\/table>/gu)) {
    if (match[1] !== undefined) {
      const label = plainText(match[1])
      if (label.includes('requirements for business') && label !== 'requirements for businesses') return 'unknown'
      if (label.startsWith('requirements for ')) forBusiness = label === 'requirements for businesses'
      continue
    }
    if (!forBusiness) continue
    businessTables++
    for (const row of match[2]!.matchAll(/<tr>\s*<td>([\s\S]*?)<\/td>/gu)) {
      const label = plainText(row[1]!)
      if (!businessAddress.test(label) || label.startsWith('address of ')) continue
      const instruction = label.replace(businessAddress, '')
      if (instruction !== 'if different') policies.add(addressInstruction(instruction, countryName))
    }
    forBusiness = false
  }
  if (businessTables !== 1 || policies.size !== 1) return 'unknown'
  // The compliance API can also describe an address restriction. A conflicting or unfamiliar
  // geographic qualification must not be silently overridden by the public table.
  const { metadata } = smsRegulatoryRequirements(regulation)
  const fields = [...metadata.end_user.flatMap((item) => item.detailed_fields),
    ...metadata.supporting_document.flat().flatMap((item) =>
      item.accepted_documents.flatMap((doc) => doc.detailed_fields))]
  const descriptions = [
    ...fields.filter((field) => /address/iu.test(field.machine_name) && !/representative/iu.test(field.machine_name))
      .map((field) => field.description),
    ...metadata.supporting_document.flat().filter((item) =>
      /address/iu.test(item.name) && !/representative/iu.test(item.name))
      .map((item) => item.description),
  ]
  for (const description of descriptions) {
    if (/anywhere|worldwide|within|local address|must be (?:a valid |in )|domestic|residen/iu.test(description)) {
      policies.add(addressInstruction(plainText(description).replace(businessAddress, ''), countryName))
    }
  }
  return policies.size === 1 ? [...policies][0]! : 'unknown'
}

const fetchBusinessAddressPolicy = async (provider: SmsProviderContext, regulation: SmsRegulation) => {
  try {
    const response = await provider.fetchImpl(smsCountryGuidance(regulation.iso_country), {
      headers: { Accept: 'text/html' }, redirect: 'error', signal: AbortSignal.timeout(4_000),
    }, { redirectPolicy: 'none' })
    if (response.ok && response.headers.get('content-type')?.startsWith('text/html')) {
      return smsGuidelineAddressPolicy((await readCommsMediaBody(response, 2_000_000)).toString('utf8'), regulation)
    }
    await response.body?.cancel()
  } catch { /* Leave the official guidance available whenever its scope or wording cannot be established. */ }
  return 'unknown' as const
}

type CachedPolicy = { policy: AddressPolicy; expiresAt: number }
const byProvider = new WeakMap<SmsProviderContext['config'], Map<string, CachedPolicy>>()

/** Cache only the small advisory result. Changed API requirements are reconciled immediately. */
export const smsBusinessAddressPolicy = async (provider: SmsProviderContext, regulation: SmsRegulation) => {
  const key = createHash('sha256').update(JSON.stringify(regulation)).digest('hex')
  const cache = byProvider.get(provider.config) ?? new Map<string, CachedPolicy>()
  byProvider.set(provider.config, cache)
  const prior = cache.get(key)
  if (prior && prior.expiresAt > Date.now()) return prior.policy
  const policy = await fetchBusinessAddressPolicy(provider, regulation)
  cache.delete(key)
  if (cache.size >= 64) cache.delete(cache.keys().next().value!)
  cache.set(key, { policy, expiresAt: Date.now() + (policy === 'unknown' ? 15_000 : 300_000) })
  return policy
}
