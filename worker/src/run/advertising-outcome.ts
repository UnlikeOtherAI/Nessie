import { isDeepStrictEqual } from 'node:util'
import { confirmedCampaignContent } from './advertising-content.js'
import { campaignMatches, reviewedCampaign } from './advertising-campaign.js'
import { advertisingTimestamp } from './advertising-receipt.js'

export type Fields = Record<string, unknown>
export type AdvertisingRead = (tool: string, args: Fields) => Promise<unknown>
export const fields = (v: unknown): v is Fields => Boolean(v && typeof v === 'object' && !Array.isArray(v))
export const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const revision = (v: unknown) => Number.isFinite(advertisingTimestamp(v))
const equalFields = (actual: Fields, proposed: Fields, keys: string[]) =>
  keys.every(key => Object.hasOwn(actual, key) && isDeepStrictEqual(actual[key], proposed[key]))
const sameRow = (actual: unknown, receipt: Fields, revisionKey: string): actual is Fields =>
  fields(actual) && id(receipt.id) && actual.id === receipt.id && revision(receipt[revisionKey]) &&
  actual[revisionKey] === receipt[revisionKey]
const inputFields = (args: Fields, skip: readonly string[]) => Object.keys(args).filter(key => !skip.includes(key))

export function selectedTeamAlert(raw: unknown, alertId: unknown, resolved: boolean) {
  if (!id(alertId) || !fields(raw) || !Array.isArray(raw.alerts) || raw.alerts.length !== 1) return null
  const row: unknown = raw.alerts[0]
  return fields(row) && row.id === alertId && row.is_resolved === resolved ? row : null
}

/** Read the affected object independently under the same subject, scope and operation policy. */
export async function confirmedAdvertisingEdit(name: string, args: Fields, receipt: Fields, read: AdvertisingRead,
  priorCampaign?: Fields) {
  const { projectId, campaignId, adId } = args
  const campaign = { projectId, campaignId }
  const ad = { ...campaign, adId }
  switch (name) {
    case 'adgoes_project_create':
    case 'adgoes_project_update': {
      const client = name === 'adgoes_project_create' ? receipt.id : projectId
      if (!id(client) || client !== receipt.id) return false
      const saved = await read('adgoes_project_get', { projectId: client })
      const edited = inputFields(args, ['projectId'])
      return fields(saved) && saved.id === client && equalFields(saved, receipt, edited) &&
        edited.every(key => {
          const desired = args[key]
          if (key === 'perception_tags' && Array.isArray(desired)) {
            return isDeepStrictEqual(saved[key], desired.map(tag =>
              String(tag).trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean))
          }
          return isDeepStrictEqual(saved[key], typeof desired === 'string' ? desired.trim() || null : desired)
        })
    }
    case 'adgoes_campaign_create':
    case 'adgoes_campaign_update': {
      const selected = name === 'adgoes_campaign_create' ? receipt.id : campaignId
      if (!id(selected) || selected !== receipt.id || receipt.project_id !== projectId) return false
      const saved = await read('adgoes_campaign_get', { projectId, campaignId: selected })
      if (!sameRow(saved, receipt, 'updated_at') || saved.project_id !== projectId ||
          !equalFields(saved, receipt, Object.keys(receipt))) return false
      if (name === 'adgoes_campaign_update' &&
          !(advertisingTimestamp(saved.updated_at) > advertisingTimestamp(args.expectedUpdatedAt))) return false
      if (name === 'adgoes_campaign_update' && (args.budget !== undefined || args.estimation_snapshot !== undefined) &&
          !reviewedCampaign(args, priorCampaign)) return false
      return campaignMatches(args, receipt, name === 'adgoes_campaign_create', priorCampaign)
    }
    case 'adgoes_campaign_details_update':
    case 'adgoes_campaign_copy_update':
      return confirmedCampaignContent(name, args, receipt, read, priorCampaign)
    case 'adgoes_settings_update': {
      if (!revision(receipt.updated_at) || !fields(args.settings)) return false
      const saved = await read('adgoes_settings_get', campaign)
      const keys = inputFields(args.settings, ['expectedUpdatedAt'])
      return fields(saved) && saved.updated_at === receipt.updated_at &&
        equalFields(saved, receipt, keys) && equalFields(saved, args.settings, keys)
    }
    case 'adgoes_ad_create':
    case 'adgoes_creative_update':
    case 'adgoes_ad_review': {
      const selected = name === 'adgoes_ad_create' ? receipt.id : adId
      if (!id(selected) || selected !== receipt.id) return false
      const saved = await read('adgoes_ad_get', { ...campaign, adId: selected })
      if (!fields(saved) || saved.id !== selected || !revision(saved.updatedAt)) return false
      if (name === 'adgoes_ad_review') return saved.status === args.decision && receipt.status === args.decision &&
        saved.creativeAssetId === receipt.creativeAssetId
      return sameRow(saved, receipt, 'updatedAt') && saved.status === 'PENDING' &&
        equalFields(saved, receipt, inputFields(args, ['projectId', 'campaignId', 'adId', 'expectedUpdatedAt']))
    }
    case 'adgoes_targeting_set':
    case 'adgoes_targeting_approve': {
      const saved = await read('adgoes_targeting_get', campaign)
      if (!fields(saved) || !id(receipt.id) || saved.id !== receipt.id || saved.campaign_id !== campaignId) return false
      if (name === 'adgoes_targeting_approve') return saved.status === 'approved' && receipt.status === 'approved' &&
        revision(receipt.reviewed_at) && saved.reviewed_at === receipt.reviewed_at
      return sameRow(saved, receipt, 'updated_at') && saved.status === 'generated' &&
        equalFields(saved, args, inputFields(args, ['projectId', 'campaignId', 'expectedUpdatedAt']))
    }
    case 'adgoes_replacement_create': {
      if (receipt.sourceAdId !== adId || !id(receipt.adId) || receipt.adId === adId) return false
      const saved = await read('adgoes_ad_get', { ...campaign, adId: receipt.adId })
      return fields(saved) && saved.id === receipt.adId && saved.sourceAdId === adId && revision(saved.updatedAt)
    }
    case 'adgoes_replacement_targeting_set':
    case 'adgoes_replacement_targeting_approve': {
      const saved = await read('adgoes_replacement_targeting_get', ad)
      return fields(saved) && id(receipt.sourceAdId) && revision(receipt.targetingUpdatedAt) &&
        fields(receipt.targeting) &&
        equalFields(saved, receipt, ['sourceAdId', 'targetingUpdatedAt', 'targetingStatus', 'targeting']) &&
        (name === 'adgoes_replacement_targeting_set'
          ? saved.targetingStatus === 'DRAFT' && isDeepStrictEqual(saved.targeting, args.targeting)
          : saved.targetingStatus === 'APPROVED')
    }
    case 'adgoes_team_alert_acknowledge': {
      if (receipt.id !== args.alertId || receipt.is_resolved !== true || !revision(receipt.resolved_at)) return false
      const rows = await read('adgoes_team_alerts_list', { alertId: args.alertId, is_resolved: 'true' })
      return Boolean(selectedTeamAlert(rows, args.alertId, true))
    }
    case 'adgoes_alert_acknowledge': {
      if (receipt.id !== args.alertId || receipt.is_resolved !== true || !revision(receipt.resolved_at)) return false
      const saved = await read('adgoes_alerts_list', { projectId, is_resolved: 'true', limit: 100 })
      return fields(saved) && Array.isArray(saved.alerts) && saved.alerts.some(row =>
        fields(row) && row.id === args.alertId && row.project_id === projectId && row.is_resolved === true)
    }
    case 'adgoes_platform_account_disconnect': {
      if (receipt.disconnected !== true) return false
      const saved = await read('adgoes_platform_accounts_list', { projectId })
      return Array.isArray(saved) && saved.every(row => fields(row) && typeof row.platform === 'string' &&
        id(row.accountId) && (row.platform.toLowerCase() !== args.platform || row.accountId !== args.accountId))
    }
    default: return false
  }
}
