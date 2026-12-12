import { campaignRevisionEdit } from './advertising-campaign.js'
import { z } from 'zod'
import { needsAverageBudgetTerms, verifiedAverageBudgetTerms } from './advertising-budget.js'

const teamAlertAcknowledgment = z.object({ alertId: z.string().uuid() }).strict()
const campaignRevision = z.string().datetime({ offset: true })

// Normalize before the approval hash, the human preview and the MCP wire digest.
// Object.fromEntries preserves own '__proto__' keys, as JSON.parse does.
const normalizeValue = (value: unknown): unknown => {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') return value.normalize('NFC')
  if (Array.isArray(value)) return value.map(normalizeValue)
  if (typeof value !== 'object') throw new Error('Invalid advertising arguments.')
  return normalizeObject(value as Record<string, unknown>)
}

export const normalizeAdvertisingArguments = (args: Record<string, unknown>, tool?: string) => {
  const frozen = normalizeObject(args)
  if (campaignRevisionEdit(tool) && !campaignRevision.safeParse(frozen.expectedUpdatedAt).success) {
    throw new Error('Read the campaign and include its updated_at revision as expectedUpdatedAt.')
  }
  if (tool === 'adgoes_team_alert_acknowledge' && !teamAlertAcknowledgment.safeParse(frozen).success) {
    throw new Error('Select one team alert by its ID.')
  }
  const humanUpload = frozen.mode === 'human_upload' && typeof frozen.projectId === 'string' &&
    frozen.projectId.length > 0 && Object.keys(frozen).length === 2
  if (tool === 'adgoes_asset_upload_begin' && !humanUpload && (
      !Object.keys(frozen).every(key => ['projectId', 'name', 'mimeType', 'size', 'sha256'].includes(key)) ||
      typeof frozen.projectId !== 'string' || typeof frozen.name !== 'string' || !frozen.name.trim() ||
      frozen.name.length > 255 || /[/\\\p{Cc}]/u.test(frozen.name) ||
      typeof frozen.mimeType !== 'string' || !frozen.mimeType.trim() ||
      typeof frozen.size !== 'number' || !Number.isSafeInteger(frozen.size) || frozen.size <= 0 ||
      typeof frozen.sha256 !== 'string' || !/^[\da-f]{64}$/iu.test(frozen.sha256))) {
    throw new Error('Specify the client, filename, media type, size and SHA-256 checksum.')
  }
  if (tool && needsAverageBudgetTerms(tool, frozen) &&
      !verifiedAverageBudgetTerms(tool, frozen, frozen.expectedBudgetTerms)) {
    throw new Error('Read the exact verified provider budget terms for this client, account and campaign first.')
  }
  const activate = tool === 'adgoes_deployment_set_status' && frozen.status === 'ACTIVE'
  if (activate || tool === 'adgoes_deploy_paused_ad' || tool === 'adgoes_deployment_update_budget') {
    const daily = activate ? frozen.expectedDailyBudget : frozen.dailyBudget
    if (typeof daily !== 'number' || daily <= 0 ||
        typeof frozen.expectedCurrency !== 'string' || !/^[A-Z]{3}$/u.test(frozen.expectedCurrency) ||
        typeof frozen.expectedTimeZone !== 'string' || !frozen.expectedTimeZone.trim()) {
      throw new Error('Confirm the account currency, time zone and daily budget before submitting this operation.')
    }
  }
  if (tool === 'adgoes_deploy_paused_ad' &&
      ![frozen.expectedAdUpdatedAt, frozen.expectedTargetingUpdatedAt].every(value =>
        typeof value === 'string' && Number.isFinite(Date.parse(value)))) {
    throw new Error('Review the current creative and targeting revisions before creating a paused deployment.')
  }
  return frozen
}

function normalizeObject(input: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.keys(input).sort().map(key => [key.normalize('NFC'), normalizeValue(input[key])] as const)
  if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Ambiguous advertising argument keys.')
  return Object.fromEntries(entries)
}
