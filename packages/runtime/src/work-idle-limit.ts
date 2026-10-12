type Env = Record<string, string | undefined>

/**
 * The one limit on work that shows no sign of life: a tool call without a
 * deadline of its own, a streamed model call, a local model's generation, and
 * the clocks of the transport a provider's inference request travels on
 * (`inference/inference-transport.ts`). Every sign of life restarts it and
 * nothing that is still producing data is cut off
 * (docs/standards/tech-and-run-budgets.md → active-run lifecycle controls). A
 * deployment that needs longer sets `NESSIE_WORK_IDLE_LIMIT_MS`; there is no
 * lower default.
 */
export const WORK_IDLE_LIMIT_MS = 30 * 60_000

export const resolveWorkIdleLimitMs = (env: Env = process.env): number => {
  const raw = env['NESSIE_WORK_IDLE_LIMIT_MS']
  if (raw === undefined || raw.trim() === '') return WORK_IDLE_LIMIT_MS
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('NESSIE_WORK_IDLE_LIMIT_MS must be a positive whole number of milliseconds')
  }
  return value
}
