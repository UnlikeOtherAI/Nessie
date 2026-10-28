import { useEffect } from 'react'
import { useToolGroupEvaluationTransport } from '../../../facades/inference-models/tool-group-evaluation'
import { registerToolGroupEvaluationWebMcp } from '../../../lib/tool-group-evaluation-webmcp'

/** Machine-only doorway on AI models; no product controls or visible layout are added. */
export const useToolGroupEvaluationWebMcp = (enabled: boolean) => {
  const transport = useToolGroupEvaluationTransport()
  useEffect(() => {
    if (!enabled) return
    let retired = false
    let dispose: (() => void) | undefined
    void registerToolGroupEvaluationWebMcp(document, transport).then(cleanup => {
      if (retired) cleanup()
      else dispose = cleanup
    }).catch(() => { /* A browser without native registration keeps the existing Models page. */ })
    return () => { retired = true; dispose?.() }
  }, [enabled, transport])
}
