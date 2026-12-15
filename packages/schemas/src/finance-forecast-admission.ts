import { z } from 'zod'
import { FinanceCashAmountHorizonSchema } from './finance-capabilities.js'
import { FinanceCurrencySchema, FinanceMoneySchema } from './finance-money.js'
import { FinanceScheduleInstantSchema, FinanceScheduleSequenceSchema } from './finance-schedule.js'

export const FINANCE_FORECAST_ADMISSION_VERSION = 'cash-admission-v1' as const
export const FINANCE_FORECAST_MAX_WEEKLY_ORIGINS = 520 as const
/** Product thresholds, not estimates of statistical sufficiency. Integer expressions are executable below. */
export const FINANCE_FORECAST_THRESHOLDS = Object.freeze({
  weeklyOrigins: 26, invoices: 200, debtors: 30, historyDays: 180, observationLagDays: 14,
  improvementPercent: 5, cohortRegressionPercent: 5, biasPercent: 5,
  materialInvoices: 50, materialAmountPercent: 10, resamples: 2000,
  nominalCoveragePercent: 80, coverageLowerPercent: 75, coverageUpperPercent: 85, confidencePercent: 95,
})
const Id = z.string().min(1).max(200).refine(value => value.trim() === value, 'Noncanonical reference')
const Hash = z.string().regex(/^sha256:[a-f0-9]{64}$(?![\s\S])/)
const Version = z.number().int().positive().safe()
const Instant = FinanceScheduleInstantSchema
const Scope = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid() }).strict()
const Window = z.object({ start: Instant, end: Instant }).strict().refine(x => x.start < x.end, 'Empty temporal block')
const Source = z.object({ sourceId: Id, generation: Id, contractHash: Hash,
  minimumObservationLagDays: z.number().int().min(14).max(366),
  targetSupport: z.enum(['opening_portfolio_net_cash_v1', 'unsupported']),
}).strict()
const Feature = z.object({ id: Id, definitionHash: Hash,
  kind: z.enum(['opening_outstanding', 'contractual_due_date', 'past_allocated_cash', 'past_credits', 'disputed_amount']),
  timePolicy: z.literal('known_and_effective_at_or_before_origin'),
}).strict()
const Baselines = z.object({
  contractual: z.object({ definitionHash: Hash, rule: z.literal('contractual_due_schedule'),
    overdue: z.enum(['at_origin', 'excluded_from_future_cash']) }).strict(),
  historical: z.object({ definitionHash: Hash, rule: z.literal('trailing_historical_delay'),
    fit: z.literal('strictly_before_each_origin'), lookbackDays: z.number().int().min(180).max(3650),
    overdue: z.enum(['empirical_remaining_delay', 'excluded_from_future_cash']) }).strict(),
  interval: z.enum(['contractual', 'historical']),
}).strict()
const Thresholds = z.object({
  weeklyOrigins: z.literal(26), invoices: z.literal(200), debtors: z.literal(30), historyDays: z.literal(180),
  observationLagDays: z.literal(14), improvementPercent: z.literal(5), cohortRegressionPercent: z.literal(5),
  biasPercent: z.literal(5), materialInvoices: z.literal(50), materialAmountPercent: z.literal(10),
  resamples: z.literal(2000), nominalCoveragePercent: z.literal(80), coverageLowerPercent: z.literal(75),
  coverageUpperPercent: z.literal(85), confidencePercent: z.literal(95),
}).strict()
const Expressions = z.object({
  improvement: z.literal('100*candidate_absolute_error_sum<=95*baseline_absolute_error_sum'),
  cohort: z.literal('100*candidate_absolute_error_sum<=105*baseline_absolute_error_sum'),
  bias: z.literal('100*abs(sum_prediction-sum_actual)<=5*abs(sum_actual)'),
  zeroActual: z.literal('sum_actual==0=>sum_prediction==0'),
  zeroBaseline: z.literal('baseline_error==0=>candidate_error==0_and_independent_usefulness_required'),
  confidence: z.literal('paired_improvement_one_sided_95_lower_bound>0_for_each_baseline'),
  coverage: z.literal('75<=dependence_aware_95_coverage_lower<=coverage_upper<=85'),
  intervalScore: z.literal('upper-lower+10*max(lower-actual,0)+10*max(actual-upper,0)'),
  intervalComparison: z.literal('candidate_interval_score_sum<=declared_baseline_interval_score_sum'),
}).strict()
export const FINANCE_FORECAST_EXPRESSIONS = Object.freeze({
  improvement: '100*candidate_absolute_error_sum<=95*baseline_absolute_error_sum',
  cohort: '100*candidate_absolute_error_sum<=105*baseline_absolute_error_sum',
  bias: '100*abs(sum_prediction-sum_actual)<=5*abs(sum_actual)',
  zeroActual: 'sum_actual==0=>sum_prediction==0',
  zeroBaseline: 'baseline_error==0=>candidate_error==0_and_independent_usefulness_required',
  confidence: 'paired_improvement_one_sided_95_lower_bound>0_for_each_baseline',
  coverage: '75<=dependence_aware_95_coverage_lower<=coverage_upper<=85',
  intervalScore: 'upper-lower+10*max(lower-actual,0)+10*max(actual-upper,0)',
  intervalComparison: 'candidate_interval_score_sum<=declared_baseline_interval_score_sum',
} as const)

/** Complete before the first final-label OR metric access. Hashes bind immutable external artifacts, not authority. */
export const FinanceForecastProtocolSchema = z.object({
  schemaVersion: z.literal(1), version: z.literal(FINANCE_FORECAST_ADMISSION_VERSION), scope: Scope,
  campaignId: Id, holdoutId: Id, frozenAt: Instant, candidateHash: Hash, trainingManifestHash: Hash,
  trainingUse: z.object({ scopeHash: Hash, generation: Id, pooling: z.literal('single_team_only') }).strict(),
  target: z.literal('opening_portfolio_net_cash_v1'),
  aggregation: z.literal('sum_invoice_points_and_interval_endpoints_per_origin'),
  targetPolicy: z.object({ credits: z.literal('exposure_only'), unapplied: z.literal('excluded'),
    laterInvoices: z.literal('excluded'), refunds: z.literal('subtract_linked_opening_portfolio_receipt_refunds'),
    originTie: z.literal('after_opening_sequence_only'), negativeCash: z.literal('preserved'),
    censoring: z.literal('incomplete_labels_withheld'), corrections: z.literal('versioned_campaign_restatement'),
  }).strict(),
  calendar: z.object({ timeZone: Id, tzdbVersion: Id }).strict(),
  partitions: z.object({ train: Window, validation: Window, holdout: Window,
    split: z.literal('temporal_only') }).strict(),
  features: z.array(Feature).min(1).max(50), sources: z.array(Source).min(1).max(100),
  baselines: Baselines,
  cohortAmountBasis: z.literal('sum_opening_exposure_over_origin_rows'),
  cohorts: z.array(z.object({ id: Id, definitionHash: Hash }).strict()).max(100),
  cells: z.array(z.object({ currency: FinanceCurrencySchema, horizon: FinanceCashAmountHorizonSchema,
    origins: z.array(Instant).min(1).max(FINANCE_FORECAST_MAX_WEEKLY_ORIGINS),
    populationHash: Hash, predictionsHash: Hash, cohortMembershipHash: Hash,
    currencyWeight: z.literal('equal_origins_no_fx'),
  }).strict()).min(1).max(18),
  dependence: z.object({ methodId: Id, methodHash: Hash, unit: z.literal('debtor_and_time_blocks'),
    blockHours: z.number().int().positive().max(87600), seed: z.number().int().min(0).max(4294967295),
    repetitions: z.number().int().min(2000).max(1000000),
    minimumIndependentDebtors: z.number().int().min(30).max(100000),
    minimumIndependentTimeBlocks: z.number().int().min(2).max(10000),
  }).strict(), thresholds: Thresholds, expressions: Expressions,
}).strict()
export type FinanceForecastProtocol = z.infer<typeof FinanceForecastProtocolSchema>

/** No personal fields: debtorRef is a stable, team-scoped financial reference, never a copied CRM profile. */
const Exposure = z.object({ origin: Instant, invoiceId: Id, debtorRef: Id, sourceId: Id,
  sourceGeneration: Id, currency: FinanceCurrencySchema, openingOutstanding: FinanceMoneySchema,
  settlement: z.enum(['unpaid', 'partial']), hasCredits: z.boolean(), hasReversals: z.boolean(), disputed: z.boolean(),
  issuedEffectiveAt: Instant, issuedKnownAt: Instant, featureEffectiveThrough: Instant, featureKnownThrough: Instant,
  historyStart: Instant, trainingKnownThrough: Instant, featureDigest: Hash,
  cohorts: z.array(Id).max(100), openingSequence: FinanceScheduleSequenceSchema,
}).strict()
const Population = z.object({ scope: Scope, currency: FinanceCurrencySchema,
  horizon: FinanceCashAmountHorizonSchema, coverage: z.enum(['complete', 'partial', 'unavailable']),
  // Empty rows require complete coverage for every frozen source/origin in service validation.
  exposure: z.array(Exposure).max(200000),
}).strict()
const Coverage = z.object({ origin: Instant, sourceId: Id, generation: Id,
  state: z.enum(['complete', 'partial', 'unavailable']), effectiveThrough: Instant, knownThrough: Instant,
  generationAtEnd: Id, historyCompleteFrom: Instant,
  observationCutoff: Instant, evidenceHash: Hash,
}).strict()
const Receipt = z.object({ receiptId: Id, invoiceId: Id, sourceId: Id, effectiveAt: Instant, knownAt: Instant,
  sequence: FinanceScheduleSequenceSchema, amount: FinanceMoneySchema,
}).strict()
const Event = z.object({ eventId: Id, receiptId: Id, invoiceId: Id, sourceId: Id,
  kind: z.enum(['receipt', 'refund', 'reversal']), effectiveAt: Instant, knownAt: Instant,
  sequence: FinanceScheduleSequenceSchema, amount: FinanceMoneySchema,
}).strict()
const Label = z.object({ origin: Instant, invoiceId: Id, events: z.array(Event).max(10000) }).strict()
const Interval = z.object({ lower: FinanceMoneySchema, upper: FinanceMoneySchema }).strict()
const Prediction = z.object({ origin: Instant, invoiceId: Id, point: FinanceMoneySchema,
  interval80: Interval.nullable(), fitKnownThrough: Instant,
}).strict()
const Forecast = z.object({ kind: z.enum(['candidate', 'contractual', 'historical']), artifactHash: Hash,
  populationHash: Hash, labelHash: Hash, featureHash: Hash, currency: FinanceCurrencySchema,
  horizon: FinanceCashAmountHorizonSchema, rows: z.array(Prediction).max(200000),
}).strict()
/** Legacy input annotations carry no computed evidence and never determine statistical support. */
const Confidence = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unavailable') }).strict(),
  z.object({ status: z.literal('unsupported'), methodHash: Hash, evidenceHash: Hash,
    repetitions: z.number().int().nonnegative().safe(), independentDebtors: z.number().int().nonnegative().safe(),
    independentTimeBlocks: z.number().int().nonnegative().safe(),
  }).strict(),
])
export const FinanceForecastArtifactSchema = z.object({ schemaVersion: z.literal(1), protocolHash: Hash,
  campaignId: Id, holdoutId: Id, evaluationId: Id, evaluatedAt: Instant,
  labelVersion: Version, supersedes: Hash.nullable(),
  training: z.object({ manifestHash: Hash, useGenerationAtStart: Id, useGenerationAtCommit: Id,
    scopeHash: Hash, cutoff: Instant }).strict(),
  cells: z.array(z.object({ population: Population, labelHash: Hash,
    labels: z.array(Label).max(200000), receipts: z.array(Receipt).max(200000),
    coverage: z.array(Coverage).min(1).max(52000),
    forecasts: z.array(Forecast).length(3), pointConfidence: Confidence, intervalConfidence: Confidence,
  }).strict()).min(1).max(18),
}).strict()
export type FinanceForecastArtifact = z.infer<typeof FinanceForecastArtifactSchema>
export type FinanceForecastCellArtifact = FinanceForecastArtifact['cells'][number]

/** Trusted current authority and transactional registry snapshots; never request JSON. */
export const FinanceForecastBoundarySchema = z.object({ scope: Scope, checkedAt: Instant,
  authority: z.object({ status: z.enum(['verified', 'denied', 'unavailable']), trainingUseGeneration: Id,
    trainingScopeHash: Hash, fullTrainingScopePermitted: z.boolean(),
    sources: z.array(z.object({ sourceId: Id, generation: Id, contractHash: Hash,
      status: z.enum(['permitted', 'denied', 'unavailable']) }).strict()).max(100),
  }).strict(),
  campaign: z.object({ status: z.enum(['verified', 'missing', 'unavailable']), receiptHash: Hash,
    campaignId: Id, holdoutId: Id, protocolHash: Hash, candidateHash: Hash,
    registeredAt: Instant, firstFinalLabelAccessAt: Instant, firstMetricAccessAt: Instant,
    candidatesRegistered: z.number().int().nonnegative().safe(), untouchedAtRegistration: z.boolean(),
    labelVersion: Version, previousAssessmentHash: Hash.nullable(), previousLabelHash: Hash.nullable(),
    mode: z.enum(['initial', 'corrected_labels']), correctionEvidenceHash: Hash.nullable(),
  }).strict().nullable(),
}).strict()
export type FinanceForecastBoundary = z.infer<typeof FinanceForecastBoundarySchema>

const Reason = z.enum(['invalid_protocol', 'invalid_boundary', 'scope_mismatch', 'authority_unavailable',
  'training_use_revoked', 'source_generation_changed', 'target_unsupported', 'campaign_proof_missing',
  'holdout_consumed', 'protocol_not_frozen_before_access', 'campaign_mismatch', 'invalid_artifact',
  'manifest_mismatch', 'label_not_mature', 'coverage_incomplete', 'future_features', 'insufficient_support',
  'point_threshold_failed', 'cohort_threshold_failed', 'zero_baseline_usefulness_unavailable',
  'interval_missing', 'interval_score_failed', 'confidence_unavailable', 'confidence_method_unsupported',
  'calendar_unavailable', 'label_restatement_required', 'artifact_unavailable', 'confidence_threshold_failed',
  'interval_coverage_failed', 'interval_coverage_infeasible', 'dependence_block_too_short', 'statistics_budget_exceeded'])
export type FinanceForecastWithholdReason = z.infer<typeof Reason>
const Integer = z.string().max(100).regex(/^-?(0|[1-9][0-9]*)$(?![\s\S])/)
const Metrics = z.object({ originCount: z.number().int().nonnegative(), invoiceCount: z.number().int().nonnegative(),
  debtorCount: z.number().int().nonnegative(), actualMinor: Integer, predictedMinor: Integer,
  signedBiasMinor: Integer, cumulativeAbsoluteErrorMinor: Integer,
  absoluteErrorSums: z.object({ candidate: Integer, contractual: Integer, historical: Integer }).strict(),
  maeDenominator: z.number().int().positive(),
  baselineImprovementPassed: z.boolean(), biasPassed: z.boolean(), supportPassed: z.boolean(),
}).strict()
const PairedBound = z.object({ lowerImprovementSumMinor: Integer, maeDenominator: z.number().int().positive(),
  passed: z.boolean() }).strict()
const Probability = z.number().finite().min(0).max(1)
const CoverageFeasibility = z.object({
  currentOrigins: z.enum(['possible', 'impossible']), withinV1Limits: z.enum(['possible', 'impossible']),
  maximumOrigins: z.literal(FINANCE_FORECAST_MAX_WEEKLY_ORIGINS),
  maximumEffectiveTimeBlocks: z.number().int().nonnegative(),
  maximumOriginsWithinBudget: z.number().int().nonnegative().max(FINANCE_FORECAST_MAX_WEEKLY_ORIGINS),
  minimumFeasibleOrigins: z.number().int().positive().max(FINANCE_FORECAST_MAX_WEEKLY_ORIGINS).nullable(),
}).strict()
const Statistics = z.object({ status: z.enum(['computed', 'unavailable']), reasons: z.array(Reason),
  methodHash: Hash, protocolHash: Hash, populationHash: Hash, predictionsHash: Hash, labelHash: Hash,
  seed: z.number().int().nonnegative(), repetitions: z.number().int().nonnegative(),
  debtorCount: z.number().int().nonnegative(), blockOrigins: z.number().int().positive(),
  effectiveTimeBlocks: z.number().int().nonnegative(), resampleHash: Hash.nullable(), evidenceHash: Hash,
  coverageFeasibility: CoverageFeasibility.nullable(),
  paired: z.object({ contractual: PairedBound, historical: PairedBound }).strict().nullable(),
  coverage: z.object({ lower: Probability, upper: Probability, bootstrapLower: Probability, bootstrapUpper: Probability,
    effectiveOrigins: z.number().int().positive(), passed: z.boolean() }).strict().nullable(),
}).strict()
const Assessment = z.object({ status: z.enum(['assessable', 'withheld']), reasons: z.array(Reason),
  deterministicGatesPassed: z.boolean(), statisticalGatesPassed: z.boolean(), admission: z.literal('withheld') }).strict()
export const FinanceForecastAssessmentSchema = z.object({ schemaVersion: z.literal(1),
  version: z.literal(FINANCE_FORECAST_ADMISSION_VERSION), protocolHash: Hash.nullable(),
  artifactHash: Hash.nullable(), boundaryHash: Hash.nullable(), supersedes: Hash.nullable(),
  reasons: z.array(Reason), inference: z.literal('unavailable'), promotion: z.literal('unavailable'),
  learnedDates: z.literal('unsupported'), learnedRisk: z.literal('unsupported'), pipeline: z.literal('unsupported'),
  withdrawalRequired: z.boolean(),
  cells: z.array(z.object({ currency: FinanceCurrencySchema, horizon: FinanceCashAmountHorizonSchema,
    point: Assessment, interval80: Assessment, metrics: Metrics.nullable(),
    statistics: Statistics.nullable(),
    intervalMetrics: z.object({ coveredOrigins: z.number().int().nonnegative(), origins: z.number().int().positive(),
      candidateScoreSumMinor: Integer, baselineScoreSumMinor: Integer, scorePassed: z.boolean(),
    }).strict().nullable(),
    cohorts: z.array(z.object({ id: Id, material: z.boolean(), invoiceCount: z.number().int().nonnegative(),
      exposureMinor: Integer, status: z.enum(['assessable', 'insufficient_evidence']),
      regressionPassed: z.boolean().nullable(),
    }).strict()).max(100),
  }).strict()).max(18),
}).strict()
export type FinanceForecastAssessment = z.infer<typeof FinanceForecastAssessmentSchema>
