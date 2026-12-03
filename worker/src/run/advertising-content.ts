import { isDeepStrictEqual } from 'node:util'
import { reviewedCampaign } from './advertising-campaign.js'
import { advertisingTimestamp } from './advertising-receipt.js'
import type { AdvertisingRead, Fields } from './advertising-outcome.js'

const record = (value: unknown): value is Fields => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const detailColumns: Record<string, string> = {
  name: 'product_category', subtitle: 'details_subtitle', elevator_pitch: 'elevator_pitch',
  destination_url: 'destination_url', intent_tags: 'intent_tags', imageAssetId: 'imageAssetId',
}
function detailValue(key: string, value: unknown, previous: unknown) {
  if (key === 'intent_tags' && Array.isArray(value)) {
    const normalized = value.map(tag => String(tag).trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    return [...new Set(normalized.filter(Boolean))]
  }
  return typeof value === 'string' ? value.trim() || (key === 'name' ? previous : null) : value
}

export async function confirmedCampaignContent(name: string, args: Fields, receipt: Fields,
  read: AdvertisingRead, prior?: Fields) {
  const { projectId, campaignId } = args
  if (!prior || !reviewedCampaign(args, prior, name) ||
      !(advertisingTimestamp(receipt.updated_at) > advertisingTimestamp(args.expectedUpdatedAt))) return false
  const saved = await read('adgoes_campaign_get', { projectId, campaignId })
  if (!record(saved) || saved.project_id !== projectId || saved.id !== campaignId ||
      saved.updated_at !== receipt.updated_at) return false
  if (name === 'adgoes_campaign_details_update') {
    return receipt.id === campaignId && receipt.project_id === projectId &&
      saved.value_proposition === prior.value_proposition &&
      Object.entries(detailColumns).every(([key, column]) => {
        const expected = Object.hasOwn(args, key) ? detailValue(key, args[key], prior[column]) : prior[column]
        return isDeepStrictEqual(saved[column], expected) && isDeepStrictEqual(receipt[column], expected)
      })
  }
  if (!record(args.platforms) || typeof args.language !== 'string') return false
  let language: string
  try {
    language = new Intl.Locale(args.language.trim()).toString()
  } catch {
    const geo = await read('adgoes_draft_geography', { language: args.language, limit: 1 })
    if (!record(geo) || !record(geo.creativeLanguage) || typeof geo.creativeLanguage.tag !== 'string') return false
    language = geo.creativeLanguage.tag
  }
  const copy = record(prior.ad_copy) ? prior.ad_copy : {}
  const localized = copy[language]
  const blocks: Fields = {}
  for (const [platform, block] of Object.entries(args.platforms)) {
    if (!record(block)) return false
    blocks[platform] = Object.fromEntries(Object.entries(block).map(([key, value]) =>
      [key, typeof value === 'string' ? value.trim() : value]))
  }
  const expected = { ...copy, [language]: { ...(record(localized) ? localized : {}), ...blocks } }
  return isDeepStrictEqual(saved.ad_copy, expected) && isDeepStrictEqual(receipt.ad_copy, expected)
}
