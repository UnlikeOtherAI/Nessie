import { performance } from 'node:perf_hooks'

/**
 * Run independently scoped cases. The adapter owns setup and assertions.
 * Driver overlap and timings exclude setup. Measure product overlap separately.
 */
export async function runPermissionBatch(cases, {
  concurrency = 50,
  execute,
  keyOf = (item) => item.key,
} = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer')
  }
  if (!Array.isArray(cases) || !cases.length || typeof execute !== 'function') {
    throw new TypeError('expected a nonempty case array and an execute function')
  }

  const keys = new Set()
  const plan = Array.from(cases, (item) => {
    const key = keyOf(item)
    if (typeof key !== 'string' || !key.trim() || keys.has(key)) {
      throw new Error('each case needs a unique, nonempty string key')
    }
    keys.add(key)
    return { key, item }
  })

  const results = new Array(plan.length)
  const started = performance.now()
  let next = 0
  let active = 0
  let peakInFlight = 0
  let failed = 0

  async function consume() {
    while (next < plan.length) {
      const index = next++
      const { key, item } = plan[index]
      const startMs = performance.now() - started
      peakInFlight = Math.max(peakInFlight, ++active)
      try {
        const observation = await execute(item)
        results[index] = { key, startMs, status: 'passed', observation }
      } catch (error) {
        failed++
        results[index] = { key, startMs, status: 'failed', error: String(error) }
      } finally {
        results[index].endMs = performance.now() - started
        active--
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, plan.length) }, consume))
  return {
    concurrency, total: plan.length, passed: plan.length - failed, failed,
    peakInFlight, elapsedMs: performance.now() - started, cases: results,
  }
}
