// Per-model context budget.
//
// One flat budget is wrong in both directions: it truncates a large model's run
// far too early and overflows a small one. A run uses the window its lane
// reported (`Run.modelContextWindowTokens`: a local model, a personal plan, or
// Ledger's published `max_input_tokens`), else the table below, else a default
// for unknown/custom ids. Every window is discounted by a safety factor because the token count is a chars/4
// estimate (see context-management.ts) that under-counts code, JSON, and CJK.
//
// See docs/plans/2026-08-05-run-budgets-context-and-research-routing.md §8.

// The smallest context window of any model in use.
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000

// Discount applied to every window: the chars/4 estimator is approximate and a
// provider-side overflow costs a whole inference call to discover.
export const CONTEXT_ESTIMATE_SAFETY_FACTOR = 0.85

export const COMPACTION_TRIGGER_FRACTION = 0.8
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
  /** Compaction fires when the transcript passes this. */
  triggerTokens: number
  /** Rebuild target for a compaction pass. */
  targetTokens: number
}

export const buildContextPlan = (input: {
  model: string | null | undefined
  toolSchemaTokens: number
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  /** Instructions projected at inference time rather than retained in the transcript. */
  reservedInstructionTokens?: number
}): ContextPlan => {
  const capacity = input.contextWindowTokens
  const window = Math.floor((capacity && Number.isInteger(capacity) && capacity > 0
    ? capacity : contextWindowForModel(input.model)) * CONTEXT_ESTIMATE_SAFETY_FACTOR)
  // A pathological tool-schema payload must never produce a negative or absurd
  // transcript budget; keep at least a usable floor for the conversation.
  const reserve = input.outputReserveTokens
  const usable = Math.max(1, window - (reserve && Number.isInteger(reserve) && reserve > 0 ? reserve : 0))
  const availableTokens = Math.max(Math.floor(usable * 0.25),
    usable - input.toolSchemaTokens - (input.reservedInstructionTokens ?? 0))
  return {
    availableTokens,
    targetTokens: Math.floor(availableTokens * COMPACTION_TARGET_FRACTION),
    triggerTokens: Math.floor(availableTokens * COMPACTION_TRIGGER_FRACTION),
  }
}

// Avoid repeating maintenance on adjacent iterations. The total number of
// compactions is accounting only; long runs retain the ability to maintain context.
export const COMPACTION_ITERATION_COOLDOWN = 2

export type CompactionGovernor = {
  shouldAttempt: (input: { iteration: number; transcriptTokens: number; triggerTokens?: number }) => boolean
  recordAttempt: (iteration: number) => void
}

export const createCompactionGovernor = (plan: ContextPlan): CompactionGovernor => {
  let lastAttemptIteration = -Infinity
  return {
    recordAttempt: (iteration) => {
      lastAttemptIteration = iteration
    },
    shouldAttempt: ({ iteration, transcriptTokens, triggerTokens }) =>
      transcriptTokens > (triggerTokens ?? plan.triggerTokens)
      && iteration - lastAttemptIteration >= COMPACTION_ITERATION_COOLDOWN,
  }
}
