const transientInspectionErrors = new Set([
  'page_transition_pending',
  'stale_page',
  'page_changed',
  'stale_capabilities',
])

/** Reinspect only known transient read failures; never repeat browser actions. */
export const inspectWithTransientRetry = async (inspect, { timeoutMs = 1_500 } = {}) => {
  const deadline = Date.now() + Math.min(1_500, Math.max(0, timeoutMs))
  let result = await inspect()
  const inspection = () => result?.snapshot ?? result
  while (inspection()?.status === 'failed'
    && transientInspectionErrors.has(inspection().error)
    && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(50, Math.max(0, deadline - Date.now()))))
    result = await inspect()
  }
  return result
}
