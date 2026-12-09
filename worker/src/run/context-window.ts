// Per-model context budget.
//
// One flat budget is wrong in both directions: it truncates a large model's run
// far too early and overflows a small one. A run uses the window its lane
// reported (`Run.modelContextWindowTokens`: a local model, a personal plan, or
// Ledger's published `max_input_tokens`), else the table below, else a default
// for unknown/custom ids. The transcript budget below is discounted by a safety
// factor because the token count is a chars/4 estimate (see
// context-management.ts) that under-counts code, JSON, and CJK. When a run
// saves and condenses is decided on the whole measured request against the
// real window (`context-pressure.ts`), not on this discounted budget.
//
// See docs/standards/context-capacity.md.

// The smallest context window of any model in use.
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000

// Discount applied to every window: the chars/4 estimator is approximate and a
// provider-side overflow costs a whole inference call to discover.
export const CONTEXT_ESTIMATE_SAFETY_FACTOR = 0.85

export const COMPACTION_TARGET_FRACTION = 0.6

// Matched by the whole model id: no alias or sibling model inherits a figure.
const EXACT_MODEL_WINDOWS: ReadonlyMap<string, number> = new Map([
  // UnlikeOtherAI/nessie-computer `src/chatgpt-models.ts` `VERIFIED_MODELS`:
  // "Exact official model metadata, verified 2026-10-13".
  ['gpt-6.1-sol', 1_050_000],
])

// Deliberately small and conservative: an under-stated window only compacts
// earlier, an over-stated one overflows. Matched by longest prefix.
const KNOWN_MODEL_WINDOWS: Array<[string, number]> = [
  ['gpt-4.1', 1_000_000],
  ['gpt-4o', 128_000],
  ['gpt-5', 400_000],
  ['o1', 200_000],
  ['o3', 200_000],
  ['o4', 200_000],
  ['claude', 200_000],
  ['deepseek', 128_000],
  ['kimi', 262_144],
  ['k3', 262_144],
  // Model-name keyed, not provider keyed: a MiniMax model served through
  // Ledger's openai-compatible route still resolves here even though the
  // compiled MiniMax connector was removed.
  ['minimax', 128_000],
]

export const contextWindowForModel = (model: string | null | undefined): number => {
  const normalized = model?.trim().toLowerCase() ?? ''
  if (!normalized) return DEFAULT_CONTEXT_WINDOW_TOKENS
  const exact = EXACT_MODEL_WINDOWS.get(normalized)
  if (exact !== undefined) return exact
  let best: { prefix: string; window: number } | null = null
  for (const [prefix, window] of KNOWN_MODEL_WINDOWS) {
    if (!normalized.startsWith(prefix)) continue
    if (!best || prefix.length > best.prefix.length) best = { prefix, window }
  }
  return best?.window ?? DEFAULT_CONTEXT_WINDOW_TOKENS
}

export type ContextPlan = {
  /** Tokens available to the transcript once tool schemas are accounted for. */
  availableTokens: number
  /** Rebuild target for a compaction pass. */
  targetTokens: number
  /** The model's real context window, undiscounted. */
  windowTokens: number
  /**
   * Room kept for the answer: a fixed 4,000 on hosted runs, which report no
   * output limit; the lane's reported maximum, at most 8,000, on a local lane.
   */
  answerReserveTokens: number
  /** Instructions projected at inference (product awareness), outside the transcript. */
  reservedInstructionTokens: number
}

/** Hosted runs hold this much answer room below the real window (`modelMaxOutputTokens` is local-lane only). */
export const HOSTED_ANSWER_RESERVE_TOKENS = 4_000
/** A local lane's reported output maximum counts toward the answer room up to this. */
export const LOCAL_ANSWER_RESERVE_CAP_TOKENS = 8_000

export const buildContextPlan = (input: {
  model: string | null | undefined
  toolSchemaTokens: number
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  /** Instructions projected at inference time rather than retained in the transcript. */
  reservedInstructionTokens?: number
}): ContextPlan => {
  const capacity = input.contextWindowTokens
  const windowTokens = capacity && Number.isInteger(capacity) && capacity > 0
    ? capacity : contextWindowForModel(input.model)
  const window = Math.floor(windowTokens * CONTEXT_ESTIMATE_SAFETY_FACTOR)
  // A pathological tool-schema payload must never produce a negative or absurd
  // transcript budget; keep at least a usable floor for the conversation.
  const reserve = input.outputReserveTokens
  const reported = reserve && Number.isInteger(reserve) && reserve > 0 ? reserve : 0
  const usable = Math.max(1, window - reported)
  const availableTokens = Math.max(Math.floor(usable * 0.25),
    usable - input.toolSchemaTokens - (input.reservedInstructionTokens ?? 0))
  return {
    availableTokens,
    targetTokens: Math.floor(availableTokens * COMPACTION_TARGET_FRACTION),
    windowTokens,
    answerReserveTokens: reported ? Math.min(reported, LOCAL_ANSWER_RESERVE_CAP_TOKENS) : HOSTED_ANSWER_RESERVE_TOKENS,
    reservedInstructionTokens: input.reservedInstructionTokens ?? 0,
  }
}

/** What a provider request may hold before the model rejects it: the real window less the answer room. */
export const inputCapacityTokens = (plan: Pick<ContextPlan, 'windowTokens' | 'answerReserveTokens'>): number =>
  Math.max(1, plan.windowTokens - plan.answerReserveTokens)

// Avoid repeating maintenance on adjacent iterations. The total number of
// compactions is accounting only; long runs retain the ability to maintain context.
export const COMPACTION_ITERATION_COOLDOWN = 2

export type CompactionGovernor = {
  /** False on the iteration right after a compaction; the request is measured anew first. */
  cooledDown: (iteration: number) => boolean
  recordAttempt: (iteration: number) => void
}

export const createCompactionGovernor = (): CompactionGovernor => {
  let lastAttemptIteration = -Infinity
  return {
    recordAttempt: (iteration) => {
      lastAttemptIteration = iteration
    },
    cooledDown: (iteration) => iteration - lastAttemptIteration >= COMPACTION_ITERATION_COOLDOWN,
  }
}
