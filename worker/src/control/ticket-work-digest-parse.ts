export type FeedbackConflictState = 'present' | 'clear' | 'unknown'

export type SessionUsageDigest = {
  runs: number
  unmeasuredRuns?: number
  inputTokens: number | null
  mainInputTokens?: number | null
  cacheReadTokens?: number | null
  peakRunInputTokens?: number | null
}

export type TicketWorkDigest = {
  evals: {
    total: number
    ticked: number
    open: Array<{ id: string; title: string; liveVerification: boolean }>
  }
  checklist: {
    total: number
    completed: number
    open: Array<{ key: string; title: string }>
  } | null
  dependencies: {
    incompleteBlockers: Array<{
      id: string
      status: string
      sameProject: boolean
      number: number | null
      title: string | null
      prNumber?: number | null
      prState?: string | null
    }>
    dependentCount: number
  }
  prStatus?: {
    state: string | null
    head?: string | null
    feedbackHead?: string | null
    conflicts?: FeedbackConflictState | null
    checkedAt?: Date | null
    checks: { passed: number; failed: number; pending: number } | null
  } | null
  codingUsage?: {
    runs: number
    unmeasuredRuns?: number
    inputTokens: number | null
    mainInputTokens?: number | null
    cacheReadTokens?: number | null
    outputTokens: number | null
  } | null
  recentComments: Array<{
    id: string
    author: string
    createdAt: Date
    preview: string
  }>
  sessions: Array<{
    sessionId: string
    state: string
    branch: string | null
    model: string | null
    prNumber: number | null
    prState?: string | null
    prHead: string | null
    feedbackHead?: string | null
    prConflicts?: FeedbackConflictState | null
    pendingTurn: boolean
    released: boolean
    withdrawn?: boolean
    settled?: boolean
    archived?: boolean
    archiveSettleCandidate?: boolean
    mergeSettledSha?: string | null
    importSettlement?: 'confirmed' | 'pending' | null
    importSettledSha?: string | null
    transferPending?: boolean
    openQuestions: number
    questionBreakdown?: {
      engineering: number
      human: string[]
      pending: number
    }
    waitingKind?: string | null
    snoozedUntil?: string | null
    usage?: SessionUsageDigest | null
  }>
  omittedSessionCount?: number
}

export const compactPreview = (text: string, max: number): string => {
  const single = text.replace(/\s+/g, ' ').trim()
  if (single.length <= max) return single
  return `${single.slice(0, max - 1)}…`
}

export const parsePrNumber = (url: string | null | undefined): number | null => {
  if (!url) return null
  const match = /\/pulls?\/(\d+)(?:$|[/?#])/.exec(url)
  return match ? Number(match[1]) : null
}

export const parseCheckCounts = (raw: unknown): { passed: number; failed: number; pending: number } | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (typeof rec['passed'] !== 'number' || typeof rec['failed'] !== 'number' || typeof rec['pending'] !== 'number') {
    return null
  }
  return { passed: rec['passed'], failed: rec['failed'], pending: rec['pending'] }
}

export const parseFeedbackSnapshot = (
  raw: unknown,
): { head: string | null; conflicts: FeedbackConflictState | null; state: string | null } => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { head: null, conflicts: null, state: null }
  const outer = raw as Record<string, unknown>
  if (outer['status'] !== 'confirmed') return { head: null, conflicts: null, state: null }
  const snap = outer['snapshot']
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return { head: null, conflicts: null, state: null }
  const rec = snap as Record<string, unknown>
  const head = typeof rec['head'] === 'string' && rec['head'].length > 0 ? rec['head'] : null
  const rawConflicts = rec['conflicts']
  const conflicts: FeedbackConflictState | null = rawConflicts === 'present' || rawConflicts === 'clear'
    || rawConflicts === 'unknown' ? rawConflicts : null
  const state = typeof rec['state'] === 'string' && rec['state'].length > 0 ? rec['state'].toUpperCase() : null
  return { head, conflicts, state }
}

export const isShutdownArchived = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const rec = raw as Record<string, unknown>
  return rec['archived'] === true && rec['missing'] !== true
}

const IMPORT_SETTLEMENT_GRACE_MS = 60 * 60_000

const nonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

export type SettlementReceipts = {
  mergeSettledSha: string | null
  importSettlement: 'confirmed' | 'pending' | null
  importSettledSha: string | null
}

/**
 * Extracts Nessie's recorded merge and import settlement receipts from a
 * released/closed writer's `intent` and `feedbackState` (pure local facts,
 * aligned with `ticket-session-check.ts`).
 */
export const parseSettlementReceipts = (
  intentRaw: unknown,
  feedbackRaw: unknown,
  nowMs: number,
): SettlementReceipts => {
  const fb = feedbackRaw && typeof feedbackRaw === 'object' && !Array.isArray(feedbackRaw)
    ? (feedbackRaw as Record<string, unknown>)
    : null
  const mergeWake = nonEmptyString(fb?.['mergeWake'])
  const settledMerge = nonEmptyString(fb?.['settledMerge'])
  const mergeSettledSha = mergeWake && settledMerge === mergeWake ? mergeWake : null

  const intent = intentRaw && typeof intentRaw === 'object' && !Array.isArray(intentRaw)
    ? (intentRaw as Record<string, unknown>)
    : null
  if (!intent || nonEmptyString(intent['importSuccessor'])) {
    return { mergeSettledSha, importSettlement: null, importSettledSha: null }
  }
  const attempt = intent['importAttempt'] && typeof intent['importAttempt'] === 'object'
    && !Array.isArray(intent['importAttempt'])
    ? (intent['importAttempt'] as Record<string, unknown>)
    : null
  const expectedToken = nonEmptyString(attempt?.['token']) ?? nonEmptyString(intent['importToken'])
  const unsettledAt = nonEmptyString(intent['unsettledImportAt'])
  const recentUnsettled = unsettledAt !== null && Date.parse(unsettledAt) > nowMs - IMPORT_SETTLEMENT_GRACE_MS
  const settled = intent['importSettlement'] && typeof intent['importSettlement'] === 'object'
    && !Array.isArray(intent['importSettlement'])
    ? (intent['importSettlement'] as Record<string, unknown>)
    : null
  const settledSha = nonEmptyString(settled?.['sha'])
  const settledToken = nonEmptyString(settled?.['token'])
  if (mergeWake && expectedToken && settledSha === mergeWake && settledToken === expectedToken) {
    return { mergeSettledSha, importSettlement: 'confirmed', importSettledSha: settledSha }
  }
  if (expectedToken || recentUnsettled) {
    return { mergeSettledSha, importSettlement: 'pending', importSettledSha: null }
  }
  return { mergeSettledSha, importSettlement: null, importSettledSha: null }
}

export const isTransferredReceipt = (raw: unknown): boolean =>
  Boolean(raw && typeof raw === 'object' && !Array.isArray(raw)
    && (raw as Record<string, unknown>)['mode'] === 'transferred')

/**
 * Mirrors the `transferPending` check in `ticket-session-check.ts` and
 * `pendingSettlementCondition`: true when a released PR-carrying session has
 * a transferred turn whose source settlement receipt is not yet confirmed for
 * the current merge wake.
 */
export const hasTransferPending = (
  intentRaw: unknown,
  feedbackRaw: unknown,
  workUnitId: string | null | undefined,
  prNumber: number | null,
  transferredRequestKeys: readonly string[],
): boolean => {
  if (workUnitId || prNumber == null || transferredRequestKeys.length === 0) return false
  const intent = intentRaw && typeof intentRaw === 'object' && !Array.isArray(intentRaw)
    ? (intentRaw as Record<string, unknown>)
    : null
  if (!intent || !('originalEnvironmentId' in intent) || nonEmptyString(intent['importSuccessor'])) return false
  const fb = feedbackRaw && typeof feedbackRaw === 'object' && !Array.isArray(feedbackRaw)
    ? (feedbackRaw as Record<string, unknown>)
    : null
  const mergeWake = nonEmptyString(fb?.['mergeWake'])
  const settlements = intent['transferSettlements'] && typeof intent['transferSettlements'] === 'object'
    && !Array.isArray(intent['transferSettlements'])
    ? (intent['transferSettlements'] as Record<string, unknown>)
    : null
  return transferredRequestKeys.some((key) => {
    const entry = settlements?.[key]
    const rec = entry && typeof entry === 'object' && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : null
    return nonEmptyString(rec?.['sha']) !== mergeWake || nonEmptyString(rec?.['step']) !== 'confirmed'
  })
}

export const extractModel = (intent: unknown, configured: unknown): string | null => {
  const pick = (raw: unknown): string | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Record<string, unknown>
    const choice = rec['choice']
    if (choice && typeof choice === 'object' && !Array.isArray(choice)) {
      const model = (choice as Record<string, unknown>)['model']
      if (typeof model === 'string' && model) return model
    }
    if (typeof rec['model'] === 'string' && rec['model']) return rec['model']
    return null
  }
  return pick(configured) ?? pick(intent)
}

export const sumOptionalBigInt = (a: bigint | null | undefined, b: bigint | null | undefined): number | null =>
  a == null && b == null ? null : Number((a ?? 0n) + (b ?? 0n))

export type GroupedUsageRow = {
  usageThreadId: string
  coverage: string
  _count: { _all: number; inputTokens: number; cacheReadTokens: number }
  _sum: { inputTokens: bigint | null; cacheReadTokens: bigint | null; otherInputTokens: bigint | null }
  _max: { inputTokens: bigint | null }
}

export const aggregateSessionUsageRows = (rows: readonly GroupedUsageRow[]): SessionUsageDigest | null => {
  let totalRuns = 0
  let unmeasuredRuns = 0
  let measuredRuns = 0
  let mainCount = 0
  let cacheCount = 0
  let mainSum: bigint | null = null
  let otherSum: bigint | null = null
  let cacheSum: bigint | null = null
  let peakRun: bigint | null = null

  for (const row of rows) {
    const count = row._count._all
    if (count <= 0) continue
    totalRuns += count
    if (row.coverage === 'unavailable') {
      unmeasuredRuns += count
      continue
    }
    measuredRuns += count
    mainCount += row._count.inputTokens
    cacheCount += row._count.cacheReadTokens
    if (row._sum.inputTokens != null) mainSum = (mainSum ?? 0n) + row._sum.inputTokens
    if (row._sum.otherInputTokens != null) otherSum = (otherSum ?? 0n) + row._sum.otherInputTokens
    if (row._sum.cacheReadTokens != null) cacheSum = (cacheSum ?? 0n) + row._sum.cacheReadTokens
    if (row._max.inputTokens != null && (peakRun == null || row._max.inputTokens > peakRun)) {
      peakRun = row._max.inputTokens
    }
  }
  if (totalRuns <= 0) return null
  const completeMain = measuredRuns > 0 && mainCount === measuredRuns
  const completeCache = completeMain && cacheCount === measuredRuns
  return {
    runs: totalRuns,
    ...(unmeasuredRuns > 0 ? { unmeasuredRuns } : {}),
    inputTokens: measuredRuns > 0 ? sumOptionalBigInt(mainSum, otherSum) : null,
    mainInputTokens: completeMain && mainSum != null ? Number(mainSum) : null,
    cacheReadTokens: completeCache && cacheSum != null ? Number(cacheSum) : null,
    peakRunInputTokens: measuredRuns > 0 && peakRun != null ? Number(peakRun) : null,
  }
}
