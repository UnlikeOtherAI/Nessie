import { executeSiteAgentCallback } from './capability-execution.js'
import { readHostResourcePresenter, type ResourceControl, type SiteAgentHostResourceReference,
  type SiteAgentHostResourcePresenter } from './resource-contract.js'

export type SiteAgentHostResourceAdapter = {
  resolve: (reference: SiteAgentHostResourceReference, options: { signal: AbortSignal }) =>
    Promise<SiteAgentHostResourcePresenter | null>
  open: (reference: SiteAgentHostResourceReference, options: { signal: AbortSignal }) => Promise<boolean>
}
/** Product APIs remain the authority. Cards accept no URL, API method, arbitrary action or approval command. */
export const createHostResources = (send: (value: ResourceControl) => void,
  authorize: () => Promise<boolean>, available: () => boolean, onOpened?: () => void) => {
  let adapter: SiteAgentHostResourceAdapter | undefined
  const active = new Map<string, AbortController>()
  const suspend = () => { for (const item of active.values()) item.abort(); active.clear() }
  return {
    setAdapter: (value: SiteAgentHostResourceAdapter | undefined) => { suspend(); adapter = value },
    suspend,
    receive: (message: ResourceControl) => {
      if(message.type==='resource-cancel') {
        active.get(message.requestId)?.abort();active.delete(message.requestId);return true
      }
      if (message.type !== 'resource-request') return false
      if (!available() || !adapter || active.size >= 4 || active.has(message.requestId)) {
        send({ type:'resource-result',requestId:message.requestId,result:{status:'unavailable'} }); return true
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(),15_000)
      const current = adapter
      active.set(message.requestId,controller)
      void executeSiteAgentCallback(controller.signal, async () => {
        if (!await authorize() || controller.signal.aborted) return null
        const options = { signal:controller.signal }
        const presenter = readHostResourcePresenter(await current.resolve(message.reference,options))
        if (!presenter || controller.signal.aborted || adapter !== current || !available()) return null
        if (message.action === 'resolve') return {status:'available' as const,presenter}
        if (!presenter.action || controller.signal.aborted
          || !await current.open(message.reference,options)) return null
        return {status:'opened' as const}
      }).catch(() => null).then((result) => {
        if (!controller.signal.aborted && available()) {
          send({type:'resource-result',requestId:message.requestId,result:result ?? {status:'unavailable'}})
          if(result?.status==='opened') onOpened?.()
        }
      }).finally(() => { clearTimeout(timer); active.delete(message.requestId) })
      return true
    },
  }
}
