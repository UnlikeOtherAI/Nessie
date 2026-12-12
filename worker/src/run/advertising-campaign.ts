import { isDeepStrictEqual } from 'node:util'
import { Prisma } from '@prisma/client'
import { advertisingTimestamp } from './advertising-receipt.js'

type Fields = Record<string, unknown>
const object = (v: unknown): v is Fields => Boolean(v && typeof v === 'object' && !Array.isArray(v))
const trim = (v: unknown) => typeof v === 'string' ? v.trim() : undefined
export const campaignReviewAgain = 'Read the current campaign revision and ask the original requester to review a new approval.'
export const campaignContentEdit = (name?: string) =>
  name === 'adgoes_campaign_details_update' || name === 'adgoes_campaign_copy_update'
export const campaignRevisionEdit = (name?: string) => name === 'adgoes_campaign_update' || campaignContentEdit(name)

export function reviewedCampaign(args: Fields, row: unknown, operation?: string) {
  const expected = advertisingTimestamp(args.expectedUpdatedAt)
  if (!object(row) || !Number.isFinite(expected) || advertisingTimestamp(row.updated_at) !== expected ||
      !trim(args.campaignId) || !trim(args.projectId) ||
      row.id !== args.campaignId || row.project_id !== args.projectId ||
      (!campaignContentEdit(operation) && row.status !== 'DRAFT' && row.status !== 'REVIEW')) return null
  return row
}

const regionNames = new Intl.DisplayNames('en-GB', { type: 'region', fallback: 'none' })
// AdGoes accepts its product country labels and aliases alongside CLDR names and ISO codes.
const marketLabels: Record<string, string[]> = {
  AE: ['UAE'], CD: ['Congo (DRC)'], CG: ['Congo (Republic)'], CV: ['Cabo Verde'],
  CZ: ['Czech Republic', 'Czechia'], GB: ['UK', 'Great Britain', 'Britain'], HK: ['Hong Kong'],
  KN: ['Saint Kitts and Nevis'], KP: ['Korea (North)'], KR: ['Korea (South)', 'Republic of Korea'],
  LC: ['Saint Lucia'], MM: ['Myanmar'], TR: ['Turkey'], US: ['USA', 'United States of America'],
  VC: ['Saint Vincent and the Grenadines'],
}
const normalizeLabel = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/gu, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function selection(input: unknown): string[] | null {
  if (typeof input === 'string') {
    const text = input.trim()
    if (!text || text === '—') return []
    if (!text.startsWith('[')) return text.split(/[,;\n]/u).map(item => item.trim())
    try { input = JSON.parse(text) } catch { return null }
  }
  return Array.isArray(input) && input.every(item => typeof item === 'string') ? input : null
}
function marketsMatch(input: unknown, result: unknown) {
  const wanted = selection(input)
  if (!wanted || !Array.isArray(result)) return false
  const labels = new Map<string, string>()
  for (const code of result) {
    if (typeof code !== 'string' || !/^[A-Z]{2}$/u.test(code) || new Intl.Locale('und-' + code).region !== code) return false
    const display = regionNames.of(code)
    if (!display) return false
    for (const label of [display, ...(marketLabels[code] ?? [])]) labels.set(normalizeLabel(label), code)
  }
  const codes = wanted.map(item => {
    const code = item.trim().toUpperCase()
    return result.includes(code) ? code : labels.get(normalizeLabel(item))
  })
  return codes.every(Boolean) && isDeepStrictEqual([...new Set(codes)], result)
}
function weightsMatch(args: Fields, saved: Fields) {
  const explicit = args.platformWeights !== undefined
  if (explicit && !isDeepStrictEqual(args.platformWeights, saved.platform_weights)) return false
  if (args.platforms === undefined) return true
  const platforms = selection(args.platforms)
  if (!platforms?.length || !object(saved.platform_weights)) return false
  const ids = [...new Set(platforms.map(p => p.trim().toLowerCase()))]
  if (explicit) {
    const enabled = Object.entries(saved.platform_weights).filter(([, weight]) => typeof weight === 'number' && weight > 0)
    return isDeepStrictEqual(enabled.map(([key]) => key).sort(), ids.sort())
  }
  const weight = Math.floor(100 / ids.length)
  const weights = Object.fromEntries(ids.map((id, i) => [id, i === ids.length - 1 ? 100 - weight * i : weight]))
  return isDeepStrictEqual(weights, saved.platform_weights)
}
const goalTypes: Record<string, string> = {
  purchase: 'PURCHASE', signup: 'SIGNUP', sign_up: 'SIGNUP', leads: 'SIGNUP', traffic: 'SIGNUP',
  subscription_start: 'SUBSCRIPTION_START', awareness: 'SUBSCRIPTION_START', demo_booking: 'DEMO_BOOKING',
}
function amount(value: unknown) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value))) return null
  return Number.isFinite(Number(value)) && Number(value) >= 0 ? new Prisma.Decimal(value) : null
}
const sameAmount = (value: unknown, expected: number | Prisma.Decimal) =>
  amount(value)?.eq(new Prisma.Decimal(expected).toDecimalPlaces(6)) === true

function budgetMatches(args: Fields, saved: Fields, creating: boolean, prior?: Fields) {
  if (args.guardrails !== undefined || creating) {
    const limit = amount(args.guardrails ?? 0)
    const budget = amount(args.budget ?? (creating ? 0 : saved.initial_budget))
    if (!limit || !budget) return false
    const cap = limit.isZero() ? budget : limit
    if (!sameAmount(saved.hard_limit, creating ? Number(cap) : cap)) return false
  }
  if (args.budget === undefined && !creating) return true
  const budget = amount(args.budget ?? 0)
  if (!budget || !sameAmount(saved.initial_budget, creating ? Number(budget) : budget)) return false
  if (creating) return sameAmount(saved.remaining_budget, Number(budget)) &&
    sameAmount(saved.daily_budget, Number(budget) / 30)
  const initial = amount(prior?.initial_budget)
  const remaining = amount(prior?.remaining_budget)
  const daily = amount(prior?.daily_budget)
  if (!initial || !remaining || !daily) return false
  const revisedBalance = args.reset_spent ? budget : Prisma.Decimal.max(0, remaining.plus(budget.minus(initial)))
  return sameAmount(saved.remaining_budget, revisedBalance) &&
    sameAmount(saved.daily_budget, args.recompute_daily || daily.isZero() ? budget.div(30) : daily)
}

function snapshotMatches(input: unknown, row: unknown, campaignId: unknown, prior?: Fields) {
  if (!object(input) || !object(input.confidence) || !object(input.scenarios) || !object(row) || !prior ||
      !Object.hasOwn(prior, 'latest_estimation_snapshot') || row.campaign_id !== campaignId ||
      typeof row.id !== 'string' || !row.id || !Number.isFinite(advertisingTimestamp(row.created_at))) return false
  const previous = prior.latest_estimation_snapshot
  if (previous !== null && (!object(previous) || previous.campaign_id !== campaignId ||
      typeof previous.id !== 'string' || !previous.id || previous.id === row.id)) return false
  const { confidence } = input
  const score = Number(confidence.score)
  const level = typeof confidence.level === 'string' ? confidence.level.toUpperCase() : ''
  if (!Number.isFinite(score) || !['VERY_LOW', 'LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH'].includes(level)) return false
  const expected: Fields = {
    scenarios: input.scenarios, confidence_score: Math.max(0, Math.min(100, Math.round(score))),
    confidence_level: level,
    source_mix: object(input.source_mix) ? input.source_mix : {},
    country_scores: Array.isArray(input.country_breakdown) ? input.country_breakdown : [],
    unit_economics: object(input.unit_economics) ? input.unit_economics : {},
    assumptions: { ...(object(input.assumptions) ? input.assumptions : {}),
      basis: typeof confidence.basis === 'string' ? confidence.basis : null,
      ramp_up_warning: typeof input.ramp_up_warning === 'string' ? input.ramp_up_warning : null },
    is_launch_baseline: input.is_launch_baseline === true,
  }
  return Object.entries(expected).every(([key, value]) => isDeepStrictEqual(row[key], value))
}

/** Reconcile the independently retrieved row with the approved inputs after AdGoes draft normalization. */
export function campaignMatches(args: Fields, saved: Fields, creating: boolean, prior?: Fields) {
  const name = trim(args.name) || (creating ? 'Untitled Campaign' : undefined)
  const brief = args.valueProposition === undefined && creating ? name : trim(args.valueProposition)
  if (name !== undefined && saved.product_category !== name) return false
  if (brief !== undefined && saved.value_proposition !== brief) return false
  for (const [key, column] of [['destinationUrl', 'destination_url'], ['industry', 'industry'], ['funnel_type', 'funnel_type']] as const) {
    if (args[key] !== undefined && saved[column] !== (trim(args[key]) || null)) return false
  }
  if (args.goal !== undefined || creating) {
    const goal = goalTypes[trim(args.goal ?? 'purchase')?.toLowerCase() ?? '']
    if (!goal || saved.goal_type !== goal) return false
  }
  return (!creating || saved.status === 'DRAFT') &&
    (args.budget_currency === undefined || saved.budget_currency === args.budget_currency) &&
    (args.markets === undefined || marketsMatch(args.markets, saved.markets)) && weightsMatch(args, saved) &&
    budgetMatches(args, saved, creating, prior) &&
    (args.estimation_snapshot === undefined ||
      snapshotMatches(args.estimation_snapshot, saved.latest_estimation_snapshot, saved.id, prior))
}
