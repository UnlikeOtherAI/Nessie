import {
  FINANCE_SCHEDULE_CAPABILITIES, FinanceScheduleCapabilitySchema, FinanceScheduleOutputSchema,
  type FinanceScheduleCapability, type FinanceScheduleContribution, type FinanceScheduleCurrencyTotal,
  type FinanceScheduleExclusion, type FinanceScheduleInput, type FinanceScheduleOutput,
} from '@nessie/schemas/finance-schedule'
import { FINANCE_CURRENCY_CATALOGUE_VERSION, type FinanceMoney } from '@nessie/schemas/finance-money'
import { FinanceMoneyError, financeMoneyFromMinorUnits, financeMoneyToMinorUnits } from '../finance-money/index.js'
import { scheduleBusinessDate, type FinanceScheduleCalendar } from './calendar.js'
import { emptySchedulePartition, projectScheduleDocument } from './projection.js'
import {
  canonicalScheduleJson, digestFinanceScheduleInput, FinanceScheduleError, readScheduleInput,
  requireSchedule, sourceCoverageState,
} from './validation.js'

export { createIntlFinanceScheduleCalendar, type FinanceScheduleCalendar } from './calendar.js'
export { FinanceScheduleError, type FinanceScheduleErrorCode } from './validation.js'
export function getFinanceScheduleCapability(capability: FinanceScheduleCapability) {
  const parsed = FinanceScheduleCapabilitySchema.safeParse(capability)
  requireSchedule(parsed.success, 'invalid_input')
  return FINANCE_SCHEDULE_CAPABILITIES[parsed.data]
}
function totals(input: FinanceScheduleInput,
  contributions: FinanceScheduleContribution[]): FinanceScheduleCurrencyTotal[] {
  const values = new Map<string, FinanceScheduleCurrencyTotal>()
  const plus = (a: FinanceMoney, b: FinanceMoney) => {
    requireSchedule(a.currency === b.currency, 'invalid_financial_components')
    return financeMoneyFromMinorUnits(a.currency, financeMoneyToMinorUnits(a) + financeMoneyToMinorUnits(b))
  }
  for (const contribution of contributions) {
    requireSchedule(contribution.outstanding && contribution.partition && contribution.currency, 'invalid_financial_components')
    const { currency, outstanding, partition } = contribution
    let total = values.get(currency)
    if (!total) {
      total = { ...emptySchedulePartition(currency, input), currency,
        outstanding: financeMoneyFromMinorUnits(currency, 0n), reconciles: true }
      values.set(currency, total)
    }
    total.outstanding = plus(total.outstanding, outstanding)
    for (const key of ['disputed', 'overdue', 'datedOutside', 'unplaced', 'unresolved'] as const) {
      total[key] = plus(total[key], partition[key])
    }
    for (const [index, bucket] of total.buckets.entries()) {
      const amount = partition.buckets[index]?.amount
      requireSchedule(amount, 'invalid_buckets')
      bucket.amount = plus(bucket.amount, amount)
    }
  }
  for (const total of values.values()) {
    const components = [total.disputed, total.overdue, total.datedOutside, total.unplaced, total.unresolved,
      ...total.buckets.map(bucket => bucket.amount)]
    requireSchedule(components.reduce((sum, money) => sum + financeMoneyToMinorUnits(money), 0n)
      === financeMoneyToMinorUnits(total.outstanding), 'invalid_financial_components')
  }
  return [...values.values()].sort((a, b) => a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)
}
function calculate(value: FinanceScheduleInput, calendar: FinanceScheduleCalendar): FinanceScheduleOutput {
  const input = readScheduleInput(value)
  const businessDate = scheduleBusinessDate(input, calendar)
  const exclusions: FinanceScheduleExclusion[] = []
  const contributions = input.documents.map(document => {
    const source = input.sources.find(item => item.sourceId === document.sourceId)
    requireSchedule(source, 'manifest_mismatch')
    return projectScheduleDocument(input, document, source, businessDate, exclusions)
  }).filter((value): value is FinanceScheduleContribution => value !== null)
    .sort((a, b) => a.document.documentId < b.document.documentId ? -1 : 1)
  for (const assumption of input.scenario?.assumptions ?? []) {
    requireSchedule(contributions.some(item => item.document.documentId === assumption.documentId), 'invalid_scenario')
  }
  const coverage = input.sources.map(source => sourceCoverageState(input, source))
  const freshness = coverage.includes('unavailable') ? 'unavailable' : coverage.includes('partial') ? 'partial'
    : coverage.includes('stale') ? 'stale' : 'complete'
  const financialComplete = input.population.coverage === 'complete' && freshness === 'complete'
    && !exclusions.some(item => item.reason === 'association_unresolved')
    && contributions.every(item => item.state !== 'incomplete')
  const currencies = financialComplete ? totals(input, contributions) : null
  const state = input.population.coverage === 'unavailable' || coverage.every(value => value === 'unavailable')
    ? 'unavailable' : freshness === 'stale' && input.population.coverage === 'complete' ? 'stale'
      : !financialComplete || contributions.some(item => item.state === 'unresolved_partition') ? 'partial'
        : currencies?.every(total => financeMoneyToMinorUnits(total.outstanding) === 0n) ? 'complete_zero' : 'complete'
  return FinanceScheduleOutputSchema.parse({ organizationId: input.organizationId, teamId: input.teamId,
    target: input.scenario ? 'assumed_receivables' : input.target, state,
    policyVersion: input.policyVersion, correctionVersion: input.correctionVersion,
    disputeVersion: input.disputeVersion,
    currencyCatalogueVersion: FINANCE_CURRENCY_CATALOGUE_VERSION,
    scheduleAsOfInstant: input.scheduleAsOfInstant, businessDate, calendar: input.calendar,
    population: input.population, buckets: input.buckets, sources: input.sources,
    inputDigest: digestFinanceScheduleInput(input), scenario: input.scenario, contributions,
    exclusions: exclusions.sort((a, b) => {
      const left = canonicalScheduleJson(a), right = canonicalScheduleJson(b)
      return left < right ? -1 : left > right ? 1 : 0
    }),
    reconciliation: currencies === null ? { state: 'incomplete', currencies: null } : { state: 'exact', currencies }, freshness,
  })
}
/** Pure bounded calculation over an explicitly admitted population; never performs permission admission or I/O. */
export function calculateFinanceSchedule(input: FinanceScheduleInput,
  calendar: FinanceScheduleCalendar): FinanceScheduleOutput {
  try { return calculate(input, calendar) }
  catch (error) {
    if (error instanceof FinanceMoneyError) {
      throw new FinanceScheduleError(error.code === 'amount_out_of_range' ? 'amount_out_of_range' : 'invalid_financial_components')
    }
    throw error
  }
}
