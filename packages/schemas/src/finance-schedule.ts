import { z } from 'zod'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceEconomicAuthoritySchema } from './finance-issuer.js'
import { FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'

export const FINANCE_SCHEDULE_POLICY_VERSION = 'contractual-calendar-v1' as const
export const FINANCE_SCHEDULE_CORRECTION_VERSION = 'linked-credit-active-allocation-v1' as const
export const FINANCE_SCHEDULE_DISPUTE_VERSION = 'gross-dispute-minus-active-splits-v1' as const
export const FINANCE_SCHEDULE_LIMITS = Object.freeze({ documents: 1000, events: 10000, sources: 100, buckets: 100 })
const Id = z.string().min(1).max(200).refine(value => value.trim() === value, 'Noncanonical identifier')
const Version = z.number().int().positive().safe()
export const FinanceScheduleSequenceSchema = z.string().max(30).regex(/^(0|[1-9][0-9]*)$(?![\s\S])/)

export const FinanceScheduleDateSchema = z.string().length(10).superRefine((value, ctx) => {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$(?![\s\S])/.exec(value)
  const year = Number(match?.[1]), month = Number(match?.[2]), day = Number(match?.[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
  if (!match || year < 1 || month < 1 || month > 12 || day < 1 || day > days) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid calendar date' })
  }
})
export const FinanceScheduleInstantSchema = z.string().length(24).superRefine((value, ctx) => {
  if (!FinanceScheduleDateSchema.safeParse(value.slice(0, 10)).success
    || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$(?![\s\S])/.test(value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Expected exact UTC millisecond instant' })
  }
})
const Scope = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid() }).strict()
export const FinanceScheduleCapabilitySchema = z.enum(['contractual_receivables', 'cash_amount_prediction',
  'learned_collection_date', 'learned_risk', 'commercial_pipeline', 'fx_reporting'])
export type FinanceScheduleCapability = z.infer<typeof FinanceScheduleCapabilitySchema>
/** Structural capabilities only. Calculation support never enables a live read or prediction. */
export const FINANCE_SCHEDULE_CAPABILITIES = Object.freeze({
  contractual_receivables: 'calculation_only', cash_amount_prediction: 'unsupported',
  learned_collection_date: 'unsupported', learned_risk: 'unsupported', commercial_pipeline: 'unsupported',
  fx_reporting: 'unavailable',
} as const)
export const FinanceScheduleBucketSchema = z.object({
  id: Id, start: FinanceScheduleDateSchema, end: FinanceScheduleDateSchema,
}).strict()
export type FinanceScheduleBucket = z.infer<typeof FinanceScheduleBucketSchema>
export const FinanceScheduleCoverageSchema = z.object({
  state: z.enum(['complete', 'partial', 'stale', 'unavailable']),
  effectiveThrough: FinanceScheduleInstantSchema, knownThrough: FinanceScheduleInstantSchema,
  committedSequence: FinanceScheduleSequenceSchema.nullable(), eventIds: z.array(Id).max(10000),
}).strict()
export const FinanceScheduleSourceSchema = z.object({
  sourceId: Id, generation: Id, authority: FinanceEconomicAuthoritySchema,
  originCommittedSequence: FinanceScheduleSequenceSchema.nullable(),
  components: z.object({ principal: FinanceScheduleCoverageSchema, payment: FinanceScheduleCoverageSchema,
    credit: FinanceScheduleCoverageSchema, dispute: FinanceScheduleCoverageSchema,
    association: FinanceScheduleCoverageSchema }).strict(),
}).strict()
export type FinanceScheduleSource = z.infer<typeof FinanceScheduleSourceSchema>
export const FinanceSchedulePopulationSchema = z.object({
  basis: z.literal('caller_authorised'), manifestId: Id, version: Version,
  scope: z.literal('selected_team_accessible'), coverage: z.enum(['complete', 'partial', 'unavailable']),
  documentIds: z.array(Id).max(1000), sourceIds: z.array(Id).min(1).max(100),
  clientFilter: FinanceClientRefSchema.nullable(),
}).strict()
export type FinanceSchedulePopulation = z.infer<typeof FinanceSchedulePopulationSchema>
export const FinanceScheduleDocumentSchema = z.object({
  documentId: Id, sourceDocumentId: Id, canonicalDocumentId: Id, authority: FinanceEconomicAuthoritySchema,
  sourceId: Id, generation: Id,
}).strict()
export type FinanceScheduleDocument = z.infer<typeof FinanceScheduleDocumentSchema>
const Event = z.object({
  eventId: Id, documentId: Id, version: Version, sourceId: Id, generation: Id,
  effectiveAt: FinanceScheduleInstantSchema, knownAt: FinanceScheduleInstantSchema,
  committedSequence: FinanceScheduleSequenceSchema.nullable(),
}).strict()
export const FinanceScheduleEventSchema = z.discriminatedUnion('kind', [
  Event.extend({ kind: z.literal('principal'), sourceDocumentVersion: Id, status: z.enum(['issued', 'draft', 'void', 'evidence_only']),
    gross: FinanceMoneySchema, dueDate: FinanceScheduleDateSchema.nullable() }).strict(),
  Event.extend({ kind: z.literal('payment'), action: z.enum(['allocate', 'reverse']), allocationId: Id,
    settlementDocumentId: Id, settlementDocumentVersion: Version, amount: FinanceMoneySchema,
    disputedReduction: FinanceMoneySchema.nullable(), reversesEventId: Id.nullable() }).strict(),
  Event.extend({ kind: z.literal('credit'), action: z.enum(['allocate', 'reverse']), allocationId: Id,
    settlementDocumentId: Id, settlementDocumentVersion: Version, amount: FinanceMoneySchema,
    disputedReduction: FinanceMoneySchema.nullable(), reversesEventId: Id.nullable() }).strict(),
  Event.extend({ kind: z.literal('dispute'), disputedGross: FinanceMoneySchema }).strict(),
  Event.extend({ kind: z.literal('association'), client: FinanceClientRefSchema.nullable() }).strict(),
])
export type FinanceScheduleEvent = z.infer<typeof FinanceScheduleEventSchema>
export const FinanceScheduleScenarioSchema = z.object({
  scenarioId: Id, version: Version, authorSubject: Id, authoredAt: FinanceScheduleInstantSchema,
  assumptions: z.array(z.object({ documentId: Id, principalVersion: Version,
    expectedDate: FinanceScheduleDateSchema }).strict()).min(1).max(1000),
}).strict()
export const FinanceScheduleInputSchema = Scope.extend({
  target: z.literal('contractual_receivables'), policyVersion: z.literal(FINANCE_SCHEDULE_POLICY_VERSION),
  correctionVersion: z.literal(FINANCE_SCHEDULE_CORRECTION_VERSION),
  disputeVersion: z.literal(FINANCE_SCHEDULE_DISPUTE_VERSION),
  scheduleAsOfInstant: FinanceScheduleInstantSchema,
  calendar: z.object({ timeZone: Id, tzdbVersion: Id, ruleVersion: z.literal('iso8601-calendar-v1') }).strict(),
  population: FinanceSchedulePopulationSchema,
  sources: z.array(FinanceScheduleSourceSchema).min(1).max(100),
  documents: z.array(FinanceScheduleDocumentSchema).max(1000),
  events: z.array(FinanceScheduleEventSchema).max(10000),
  buckets: z.array(FinanceScheduleBucketSchema).min(1).max(100),
  scenario: FinanceScheduleScenarioSchema.nullable(),
}).strict()
export type FinanceScheduleInput = z.infer<typeof FinanceScheduleInputSchema>
export type FinanceScheduleScenario = z.infer<typeof FinanceScheduleScenarioSchema>
export type FinanceScheduleCoverage = z.infer<typeof FinanceScheduleCoverageSchema>

const BucketAmount = z.object({ bucketId: Id, amount: FinanceMoneySchema }).strict()
export const FinanceSchedulePartitionSchema = z.object({
  disputed: FinanceMoneySchema, overdue: FinanceMoneySchema, datedOutside: FinanceMoneySchema,
  unplaced: FinanceMoneySchema, unresolved: FinanceMoneySchema, buckets: z.array(BucketAmount).max(100),
}).strict()
export type FinanceSchedulePartition = z.infer<typeof FinanceSchedulePartitionSchema>
export const FinanceScheduleContributionSchema = z.object({
  document: FinanceScheduleDocumentSchema, principalVersion: Version.nullable(), sourceDocumentVersion: Id.nullable(),
  selectedEventIds: z.array(Id).max(10000), currency: FinanceCurrencySchema.nullable(),
  contractualDueDate: FinanceScheduleDateSchema.nullable(), scheduleDate: FinanceScheduleDateSchema.nullable(),
  dateStatus: z.enum(['overdue', 'in_horizon', 'outside_horizon', 'unplaced', 'unknown']),
  state: z.enum(['exact', 'unresolved_partition', 'incomplete']),
  outstanding: FinanceMoneySchema.nullable(), partition: FinanceSchedulePartitionSchema.nullable(),
}).strict()
export type FinanceScheduleContribution = z.infer<typeof FinanceScheduleContributionSchema>
export const FinanceScheduleExclusionSchema = z.object({
  documentId: Id, eventId: Id.nullable(), reason: z.enum(['not_known_at_cutoff', 'not_effective_at_cutoff',
    'after_origin_sequence', 'superseded_revision', 'draft', 'void', 'evidence_only', 'client_filter',
    'reversed_allocation', 'allocation_reversal', 'association_unresolved']),
}).strict()
export type FinanceScheduleExclusion = z.infer<typeof FinanceScheduleExclusionSchema>
export const FinanceScheduleCurrencyTotalSchema = FinanceSchedulePartitionSchema.extend({
  currency: FinanceCurrencySchema, outstanding: FinanceMoneySchema, reconciles: z.literal(true),
}).strict()
export type FinanceScheduleCurrencyTotal = z.infer<typeof FinanceScheduleCurrencyTotalSchema>
export const FinanceScheduleOutputSchema = Scope.extend({
  target: z.enum(['contractual_receivables', 'assumed_receivables']),
  state: z.enum(['complete', 'complete_zero', 'partial', 'stale', 'unavailable']),
  policyVersion: z.literal(FINANCE_SCHEDULE_POLICY_VERSION),
  correctionVersion: z.literal(FINANCE_SCHEDULE_CORRECTION_VERSION),
  disputeVersion: z.literal(FINANCE_SCHEDULE_DISPUTE_VERSION), currencyCatalogueVersion: Id,
  scheduleAsOfInstant: FinanceScheduleInstantSchema, businessDate: FinanceScheduleDateSchema,
  calendar: FinanceScheduleInputSchema.shape.calendar, population: FinanceSchedulePopulationSchema,
  buckets: z.array(FinanceScheduleBucketSchema).min(1).max(100),
  sources: z.array(FinanceScheduleSourceSchema).min(1).max(100),
  inputDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/), scenario: FinanceScheduleScenarioSchema.nullable(),
  contributions: z.array(FinanceScheduleContributionSchema).max(1000),
  exclusions: z.array(FinanceScheduleExclusionSchema).max(21000),
  reconciliation: z.discriminatedUnion('state', [
    z.object({ state: z.literal('exact'), currencies: z.array(FinanceScheduleCurrencyTotalSchema).max(6) }).strict(),
    z.object({ state: z.literal('incomplete'), currencies: z.null() }).strict(),
  ]),
  freshness: z.enum(['complete', 'partial', 'stale', 'unavailable']),
}).strict().superRefine((value, ctx) => {
  const issue = () => ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Inconsistent schedule output' })
  const units = (money: z.infer<typeof FinanceMoneySchema>) => {
    const [whole = '', fraction = ''] = money.amount.split('.')
    return BigInt(whole + fraction.padEnd(3, '0'))
  }
  const partitionValid = (outstanding: z.infer<typeof FinanceMoneySchema>, partition: FinanceSchedulePartition) => {
    const amounts = [partition.disputed, partition.overdue, partition.datedOutside, partition.unplaced,
      partition.unresolved, ...partition.buckets.map(bucket => bucket.amount)]
    return !outstanding.amount.startsWith('-') && amounts.every(amount => amount.currency === outstanding.currency
      && !amount.amount.startsWith('-')) && amounts.reduce((sum, amount) => sum + units(amount), 0n) === units(outstanding)
      && partition.buckets.length === value.buckets.length
      && partition.buckets.every((bucket, index) => bucket.bucketId === value.buckets[index]?.id)
  }
  for (const contribution of value.contributions) {
    if (contribution.state === 'incomplete') {
      if (contribution.outstanding !== null || contribution.partition !== null) issue()
    } else if (!contribution.outstanding || !contribution.partition
      || contribution.currency !== contribution.outstanding.currency
      || !partitionValid(contribution.outstanding, contribution.partition)) issue()
    else if (contribution.state === 'exact' && units(contribution.partition.unresolved) !== 0n) issue()
    else if (contribution.state === 'unresolved_partition'
      && units(contribution.partition.unresolved) !== units(contribution.outstanding)) issue()
  }
  const sourcesComplete = value.sources.every(source => Object.values(source.components).every(coverage =>
    coverage.state === 'complete' && coverage.effectiveThrough >= value.scheduleAsOfInstant
    && coverage.knownThrough >= value.scheduleAsOfInstant && (source.originCommittedSequence === null
      || (coverage.committedSequence !== null
        && BigInt(coverage.committedSequence) >= BigInt(source.originCommittedSequence)))))
  if (value.reconciliation.state === 'exact') {
    if (value.exclusions.some(exclusion => exclusion.reason === 'association_unresolved')) issue()
    if (!sourcesComplete || value.freshness !== 'complete' || value.population.coverage !== 'complete') issue()
    const totals = value.reconciliation.currencies
    if (new Set(totals.map(total => total.currency)).size !== totals.length) issue()
    for (const total of totals) {
      if (total.currency !== total.outstanding.currency || !partitionValid(total.outstanding, total)) issue()
      const matching = value.contributions.filter(item => item.currency === total.currency)
      if (matching.some(item => !item.outstanding || !item.partition)
        || matching.reduce((sum, item) => sum + (item.outstanding ? units(item.outstanding) : 0n), 0n)
          !== units(total.outstanding)) issue()
      for (const key of ['disputed', 'overdue', 'datedOutside', 'unplaced', 'unresolved'] as const) {
        if (matching.reduce((sum, item) => sum + (item.partition ? units(item.partition[key]) : 0n), 0n)
          !== units(total[key])) issue()
      }
      for (const [index, bucket] of total.buckets.entries()) {
        if (matching.reduce((sum, item) => {
          const amount = item.partition?.buckets[index]?.amount
          return sum + (amount ? units(amount) : 0n)
        }, 0n) !== units(bucket.amount)) issue()
      }
    }
    if (value.contributions.some(item => !totals.some(total => total.currency === item.currency))) issue()
    if (value.state === 'complete_zero' && totals.some(total => units(total.outstanding) !== 0n)) issue()
  }
  if (value.state === 'complete' || value.state === 'complete_zero') {
    if (value.reconciliation.state !== 'exact' || value.freshness !== 'complete'
      || value.population.coverage !== 'complete' || value.contributions.some(item => item.state !== 'exact')) issue()
  }
  if ((value.scenario === null) !== (value.target === 'contractual_receivables')) issue()
})
export type FinanceScheduleOutput = z.infer<typeof FinanceScheduleOutputSchema>
