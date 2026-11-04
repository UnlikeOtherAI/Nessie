// What the organisation-management ledger routes answer (`api/src/routes/ledger.ts`). The
// local usage read has a shared schema (`LocalUsageResponse`, `@nessie/schemas`);
// these are the older reads, typed here once for the three pages that show them.

export type BudgetMode = 'off' | 'warn' | 'enforce' | 'degrade' | 'unlimited'
export type BudgetScopeType = 'organization' | 'project' | 'team'
export type BudgetPeriod = 'weekly' | 'monthly' | 'yearly'

export type BudgetStatus = {
  scopeType: BudgetScopeType
  scopeId: string
  /** The organisation's, team's or project's name; null once it is gone. */
  scopeName: string | null
  mode: BudgetMode
  period: BudgetPeriod
  costLimitUsd: number | null
  tokenLimit: number | null
  spentUsd: number
  spentTokens: number
  warnThresholdPercent: number
  blockHumansWhenOver: boolean
  degradeModel: string | null
  degradeProvider: string | null
  level: 'ok' | 'warn' | 'over'
  percentUsed: number | null
  costTrackingActive: boolean
  storageLimitBytes: string | null
  storageUsedBytes: string
}

/** The body `PUT /api/ledger/budget` takes. */
export type BudgetInput = {
  scopeType: BudgetScopeType
  scopeId: string
  mode: BudgetMode
  period: BudgetPeriod
  costLimitUsd: number | null
  tokenLimit: number | null
  storageLimitBytes: number | null
  warnThresholdPercent: number
  blockHumansWhenOver: boolean
  degradeModel: string | null
  degradeProvider: string | null
}

export type PricingProfile = {
  profileId: string
  provider: string
  modelPattern: string
  currency: string
  /** `provider_default` is the model service's published price; the rest are the owner's. */
  source: 'provider_default' | 'org_override' | 'team_override' | 'manual'
  inputPerMillion: number | null
  outputPerMillion: number | null
  cachedInputPerMillion: number | null
  cachedOutputPerMillion: number | null
  cacheReadPerMillion: number | null
  cacheWritePerMillion: number | null
  effectiveFrom: string
  effectiveTo: string | null
}

/** The body `POST /api/ledger/tokens/pricing` takes: always the owner's own price. */
export type PricingInput = {
  provider: string
  modelPattern: string
  inputPerMillion: number | null
  outputPerMillion: number | null
  cacheReadPerMillion: number | null
  cacheWritePerMillion: number | null
}

export type PricingSyncResult = {
  publishedModels: number
  added: number
  updated: number
  ownerPriced: number
  repricedEvents: number
}

export type RepriceResult = { updatedEvents: number; pricedPairs: number; unpricedPairs: number }

export type TokenSummary = {
  totalInputTokens: number
  totalOutputTokens: number
  totalTokens: number
  totalEstimatedCost: number
  totalProviderReportedCost: number
  /** Model-service tokens no price covers; the estimate leaves them out. */
  totalUnpricedTokens: number
  currency: string
  breakdowns: Array<{
    key: string
    inputTokens: number
    outputTokens: number
    totalTokens: number
    estimatedCost: number
    providerReportedCost: number
    unpricedTokens: number
  }>
}

export type MonthlyEstimate = {
  currentMonthUsage: number
  currentMonthCost: number
  projectedMonthlyCost: number
  currency: string
  daysElapsed: number
  daysInMonth: number
}

export type ConnectorSummary = {
  totalCalls: number
  totalUnits: number
  totalCost: number
  currency: string
  breakdowns: Array<{ key: string; calls: number; units: number; cost: number }>
}

export type OutcomeUsageSummary = {
  currency: string
  outcomes: Array<{
    outcome: string
    totalTokens: number
    estimatedCost: number
    eventCount: number
    runCount: number
  }>
  failedEstimatedCost: number
  failedTotalTokens: number
}

export type FileUsageSummary = {
  currentStoredBytes: number
  currentAttachmentCount: number
  totalTransferBytes: number
  totalTransferEvents: number
  uploadBytes: number
  downloadBytes: number
  breakdowns: Array<{ key: string; bytes: number; events: number }>
}

/**
 * One model call of a run as its `run.stages` record holds it. Every `…Ms` is
 * an offset from the moment the person's message was saved. `purpose` is
 * absent for a local call that never returned.
 */
export type RunStageAttempt = {
  purpose?: 'main' | 'utility' | 'reviewer' | 'follow_up_review' | 'worker'
  lane: 'local' | 'cloud' | 'subscription'
  dispatchedMs: number
  leasedMs?: number
  acceptedMs?: number
  firstFrameMs?: number
  resultMs: number
  /** Local: the host's own model time, from its receipt. */
  generationMs?: number
  promptTokensByAdapter?: Record<string, number>
  /** Main calls: the memory block's budget for the run's model window. */
  memoryBudgetTokens?: number
}

/** Where one run's time went, stage by stage (`GET /api/ledger/runs/timing`). */
export type RunStageTiming = {
  version: 1
  triggerMessageAt: string
  decideClaimedMs?: number
  decidedMs?: number
  runCreatedMs?: number
  runClaimedMs: number
  setupDoneMs?: number
  attempts: RunStageAttempt[]
  deliveredMs: number
}

export type RunTimingRow = {
  runId: string | null
  taskId: string
  outcome: string | null
  queueWaitMs: number | null
  totalMs: number | null
  inferenceMs: number | null
  inferenceCount: number | null
  toolMs: number | null
  toolCount: number | null
  stages: RunStageTiming | null
  recordedAt: string
}
