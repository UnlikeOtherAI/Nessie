import { useEffect, useRef } from 'react'
import { useToolGroupEvaluationTransport } from '../../../facades/inference-models/tool-group-evaluation'
import { registerToolGroupEvaluationWebMcp } from '../../../lib/tool-group-evaluation-webmcp'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'

/** Machine-only doorway on AI models; no product controls or visible layout are added. */
export const useToolGroupEvaluationWebMcp = (enabled: boolean) => {
  const transport = useToolGroupEvaluationTransport()
  const currentTransport = useRef(transport)
  currentTransport.current = transport
  const context = useTeamContentContext()
  useEffect(() => {
    if (!enabled || context.key === null) return
    let retired = false
    let dispose: (() => void) | undefined
    const page = new AbortController()
    const retire = () => page.abort()
    context.signal.addEventListener('abort', retire, { once: true })
    if (context.signal.aborted) retire()
    void registerToolGroupEvaluationWebMcp(document, () => currentTransport.current, page.signal).then(cleanup => {
      if (retired) cleanup()
      else dispose = cleanup
    }).catch(() => { /* A browser without native registration keeps the existing Models page. */ })
    return () => {
      retired = true
      context.signal.removeEventListener('abort', retire)
      retire()
      dispose?.()
    }
  }, [enabled, context])
}
