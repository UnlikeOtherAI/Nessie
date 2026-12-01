import { isDeepStrictEqual } from 'node:util'
import { averageDailyPlatform, verifiedAverageBudgetTerms } from './advertising-budget.js'
import { advertisingReservation, advertisingTimestamp, completeDeploymentReceipt } from './advertising-receipt.js'
import { fields, id, type AdvertisingRead, type Fields } from './advertising-outcome.js'
import { advertisingSchedule, reviewedAdvertisingAccount } from './advertising-schedule.js'

const fresh = (value: unknown, since: number) => {
  const observed = advertisingTimestamp(value)
  return observed >= since && observed <= Date.now() + 5000
}

/** Count only a dated measurement for the selected provider ad. A completed empty pull has no measured totals. */
export function verifiedAdvertisingReport(args: Fields, receipt: Fields, raw: unknown, since: number) {
  if (!fields(raw) || raw.date !== args.reportDate || !Array.isArray(raw.records) ||
      !fresh(raw.observedAt, since) || !['ACCOUNT_LOCAL', 'UTC'].includes(String(raw.reportingDayBasis)) ||
      raw.reportingTimeZone !== (raw.reportingDayBasis === 'UTC' ? 'UTC' : receipt.time_zone)) return null
  if (raw.state === 'EMPTY' && raw.records.length === 0) return raw
  if (raw.state !== 'OBSERVED' || raw.records.length !== 1) return null
  const row: unknown = raw.records[0]
  if (!fields(row) || row.date !== args.reportDate || row.ad_id !== args.adId || row.campaign_id !== args.campaignId ||
      row.ad_external_id !== receipt.external_ad_id || row.account_id !== args.accountId ||
      row.platform !== receipt.platform || row.currency !== receipt.currency || row.observed_at !== raw.observedAt ||
      row.reporting_day_basis !== raw.reportingDayBasis || row.reporting_time_zone !== raw.reportingTimeZone ||
      !['impressions', 'clicks', 'spend', 'conversions'].some(key => typeof row[key] === 'number' && Number.isFinite(row[key]))) {
    return null
  }
  return raw
}

export async function verifiedDeploymentObservation(name: string, args: Fields, receipt: Fields,
  since: number, read: AdvertisingRead) {
  const { projectId, campaignId, adId } = args
  const saved = await read('adgoes_deployment_get', { projectId, campaignId, adId })
  if (!fields(saved) || !completeDeploymentReceipt(name, args, saved)) return null
  const keys = ['variant_id', 'campaign_id', 'ad_set_id', 'creative_id', 'external_ad_id', 'budget_id', 'target_id',
    'platform', 'account_id', 'status', 'updated_at', 'start_at', 'end_at', 'currency', 'time_zone', 'daily_budget',
    'maximum_amount', 'local_reservation_amount', 'provider_budget_terms', 'budget_mode', 'billing_days',
    'ad_revision', 'targeting_revision', 'operationEvidence']
  if (!keys.every(key => isDeepStrictEqual(saved[key], receipt[key]))) return null
  if (name === 'adgoes_deploy_paused_ad') {
    const accounts = await read('adgoes_platform_accounts_list', { projectId })
    const account = reviewedAdvertisingAccount(accounts, args)
    const schedule = advertisingSchedule(args.startAt, args.endAt, account?.scheduleTimeZone ?? account?.timeZone)
    if (!schedule || schedule.billingDays !== saved.billing_days) return null
  }
  const evidence = saved.operationEvidence
  const operation = name === 'adgoes_deploy_paused_ad' ? 'deploy_paused'
    : name === 'adgoes_deployment_refresh' ? 'refresh' : name === 'adgoes_deployment_update_budget' ? 'update_budget'
      : args.status === 'ACTIVE' ? 'activate' : 'pause'
  if (!fields(evidence) || evidence.version !== 1 || evidence.operation !== operation ||
      evidence.projectId !== projectId || evidence.campaignId !== campaignId || evidence.adId !== adId ||
      evidence.platform !== args.platform || evidence.accountId !== args.accountId ||
      evidence.providerCampaignId !== saved.campaign_id || evidence.externalAdId !== saved.external_ad_id ||
      evidence.providerGroupId !== saved.ad_set_id || !fresh(evidence.observedAt, since)) return null
  if (operation === 'refresh') {
    // Refresh polls the campaign and the effective ad status. It does not read configured child states.
    if (!id(evidence.parentState) || !id(evidence.effectiveAdState) ||
        evidence.effectiveAdState.toUpperCase() === 'UNKNOWN') return null
  } else {
    const expected = operation === 'activate' ? 'ACTIVE' : 'PAUSED'
    if (evidence.parentState !== expected || evidence.adState !== expected ||
        evidence.groupState !== (id(saved.ad_set_id) ? expected : null)) return null
    if (operation !== 'pause' && !observedSpendTerms(args, saved, evidence.terms, operation)) return null
  }
  const summary = { controllerReceipt: saved, providerObservation: evidence }
  if (operation === 'refresh' && args.reportDate !== undefined) {
    const report = evidence.report
    if (!fields(report) || report.date !== args.reportDate) return null
    if (report.state === 'PENDING') return { ...summary, report, complete: false, retryable: true }
    if (report.state === 'UNAVAILABLE') return { ...summary, report, complete: false }
    const raw = await read('adgoes_ad_performance', { projectId, campaignId, adId, date: args.reportDate })
    const observed = verifiedAdvertisingReport(args, saved, raw, since)
    if (!observed || observed.observedAt !== evidence.observedAt ||
        observed.state !== report.state || report.dayBasis !== observed.reportingDayBasis ||
        report.reportingTimeZone !== observed.reportingTimeZone) return null
    return { ...summary, report: observed, complete: true }
  }
  return { ...summary, complete: true }
}

function observedSpendTerms(args: Fields, saved: Fields, terms: unknown, operation: string) {
  if (!fields(terms) || terms.currency !== args.expectedCurrency || terms.timeZone !== args.expectedTimeZone ||
      terms.dailyBudget !== (operation === 'activate' ? args.expectedDailyBudget : args.dailyBudget) ||
      advertisingTimestamp(terms.startAt) !== advertisingTimestamp(saved.start_at) ||
      advertisingTimestamp(terms.endAt) !== advertisingTimestamp(saved.end_at) ||
      typeof terms.localReservationAmount !== 'number' ||
      !advertisingReservation(args.platform, saved)?.eq(terms.localReservationAmount)) {
    return false
  }
  if (!averageDailyPlatform(args.platform)) return terms.maximumAmount === terms.localReservationAmount
  if (terms.maximumAmount !== null || !fields(terms.nativeBudgetTerms)) return false
  if (operation === 'deploy_paused') {
    const offer = terms.nativeBudgetTerms
    return offer.providerCampaignId === saved.campaign_id && offer.currentDailyBudget === args.dailyBudget &&
      offer.localReservationAmount === terms.localReservationAmount &&
      Boolean(verifiedAverageBudgetTerms('adgoes_deployment_update_budget', { ...args,
        expectedBudgetTerms: offer, expectedUpdatedAt: offer.receiptRevision,
        expectedStartAt: saved.start_at, expectedEndAt: saved.end_at }, offer))
  }
  if (!fields(args.expectedBudgetTerms) || !isDeepStrictEqual(saved.provider_budget_terms, args.expectedBudgetTerms)) {
    return false
  }
  const observedTerms = { ...args.expectedBudgetTerms, currentDailyBudget: terms.dailyBudget }
  return isDeepStrictEqual(terms.nativeBudgetTerms, observedTerms)
}
