import { buildContextPlan, type ContextPlan } from '@deep/agent'

/**
 * A run's window arithmetic is deep.agent's `buildContextPlan` — three
 * budgets from one window (docs/plans/2026-09-29-prepared-runs/prompt-layout.md
 * → "The window"). What Nessie owns is what it feeds in: the model, the window
 * a connector discovered for it, the schemas this request carries, and the
 * accumulation cap — the most conversation ever kept across runs, which is a
 * deployment number read once per run.
 */

export const DEFAULT_CONTEXT_ACCUMULATION_CAP_TOKENS = 200_000

/**
 * The most compactions one run attempts, forced or not — the same ceiling
 * deep.agent's compaction governor keeps for itself, held here because the
 * loop also counts the forced attempts the governor is not asked about.
 */
export const MAX_COMPACTIONS_PER_RUN = 6

/** `measured / estimated` of the last call, clamped so one odd call cannot swing the next estimate. */
export const clampTokenRatio = (ratio: number): number =>
  Number.isFinite(ratio) && ratio > 0 ? Math.min(2, Math.max(0.5, ratio)) : 1

/** `NESSIE_CONTEXT_ACCUMULATION_CAP`, read once per run; unset or unusable is the default. */
export const readContextAccumulationCap = (
  env: NodeJS.ProcessEnv = process.env,
): number => {
  const raw = env['NESSIE_CONTEXT_ACCUMULATION_CAP']?.trim()
  if (!raw) return DEFAULT_CONTEXT_ACCUMULATION_CAP_TOKENS
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_CONTEXT_ACCUMULATION_CAP_TOKENS
}

export type RunContextPlanInput = {
  model: string | null | undefined
  toolSchemaTokens: number
  /** The window a connector discovered for the model (Kimi's `maxInputTokens`); wins over the table. */
  windowTokens?: number | undefined
  accumulationCapTokens: number
}

/** The run's plan: the table's or the discovered window, the reserve, the cap. */
export const buildRunContextPlan = (input: RunContextPlanInput): ContextPlan => buildContextPlan({
  accumulationCapTokens: input.accumulationCapTokens,
  model: input.model ?? null,
  toolSchemaTokens: input.toolSchemaTokens,
  ...(input.windowTokens ? { windowTokens: input.windowTokens } : {}),
})
