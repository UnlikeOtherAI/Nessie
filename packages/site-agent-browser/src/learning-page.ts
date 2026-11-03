import { isRecord, type SiteAgentResult } from './contract.js'
import type { PageTools } from './page-tools.js'

export type SiteLearningPolicy = {
  /** Return a stable, host-owned destination/state key for a reviewed navigation control. */
  classify: (element: Element) => string | null
  signal: AbortSignal
}

/** Attended discovery reuses the page executor and retains the exact inspected element and policy key. */
export const createLearningPage = (tools: Pick<PageTools, 'inspect' | 'execute' | 'resolveControl'>,
  policy: SiteLearningPolicy, lifetime: AbortSignal) => {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, policy.signal, lifetime])
  const targets = new Map<string, { element: Element; key: string }>()
  const stop = () => { controller.abort(); targets.clear() }
  signal.addEventListener('abort', () => targets.clear(), { once: true })
  return {
    stop,
    inspect: async () => {
      targets.clear()
      if (signal.aborted) return { status: 'failed' as const, error: 'cancelled' }
      const result = await tools.inspect(signal)
      if (signal.aborted) return { status: 'failed' as const, error: 'cancelled' }
      if (result.status !== 'observed' || !isRecord(result.value) || !Array.isArray(result.value.controls)) {
        return { status: 'failed' as const, error: result.error ?? 'page_unavailable' }
      }
      for (const control of result.value.controls) {
        if (!isRecord(control) || typeof control.ref !== 'string') continue
        const element = tools.resolveControl(control.ref)
        const key = element && policy.classify(element)
        if (element && key) targets.set(control.ref, { element, key })
      }
      return { status: 'observed' as const,
        targets: [...targets].map(([ref, { key }]) => ({ ref, key })),
        unreviewedLinks: result.value.controls.filter((control) => isRecord(control)
          && control.role === 'link' && typeof control.ref === 'string' && !targets.has(control.ref)).length,
        truncated: result.value.truncated === true,
        gaps: Array.isArray(result.value.gaps) ? result.value.gaps.filter((gap): gap is string => typeof gap === 'string') : [],
        capabilityFingerprint: typeof result.value.capabilityFingerprint === 'string' ? result.value.capabilityFingerprint : null,
      }
    },
    click: async (ref: string): Promise<SiteAgentResult> => {
      const target = targets.get(ref)
      if (signal.aborted) return { status: 'failed', error: 'cancelled' }
      if (!target) return { status: 'failed', error: 'stale_target' }
      return tools.execute('page_click', { ref }, signal, (element) => !signal.aborted
        && element === target.element && policy.classify(element) === target.key)
    },
  }
}
export type SiteLearningPage = ReturnType<typeof createLearningPage>
