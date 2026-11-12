import { Skeleton } from '../primitives/Skeleton'
import type { SiteAgentFrameTransport, SiteAgentHostResourceReference,
  SiteAgentHostResourcePresenter } from '@nessie/site-agent-browser'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentCardSummaryBlock } from './AgentCardSummaryBlock'
import { ChatCardShell } from './ChatCardShell'

/** No ordinary Nessie card, attachment or human-account API is reachable from a product visitor's card. */
export const SiteAgentHostResourceCard = ({ reference, transport }: {
  reference:SiteAgentHostResourceReference; transport?:SiteAgentFrameTransport
}) => {
  const {t}=useTranslation('common')
  const [presenter,setPresenter]=useState<SiteAgentHostResourcePresenter|null>(null)
  const [failed,setFailed]=useState(false)
  const [attempt,setAttempt]=useState(0)
  const [opening,setOpening]=useState(false)
  const action=useRef<AbortController|null>(null)
  useEffect(()=> {
    let controller:AbortController|null=null
    const refresh=()=> {
      controller?.abort()
      if(!transport?.resources || !transport.isVisible() || document.visibilityState!=='visible') {
        action.current?.abort(); setOpening(false); setPresenter(null); setFailed(false); return
      }
      setFailed(false)
      const current=new AbortController(); controller=current
      void transport.resources.resolve(reference,current.signal).then((result)=> {
        if(current.signal.aborted) return
        if(result.status==='available') setPresenter(result.presenter)
        else { setPresenter(null); setFailed(true) }
      }).catch(()=> { if(!current.signal.aborted) { setPresenter(null); setFailed(true) } })
    }
    const visibility=transport?.subscribeVisibility(refresh)
    document.addEventListener('visibilitychange',refresh)
    const timer=setInterval(()=> { if(transport?.isVisible() && document.visibilityState==='visible') refresh() },30_000)
    setPresenter(null)
    refresh()
    return ()=> {
      controller?.abort(); action.current?.abort(); visibility?.(); clearInterval(timer)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[reference,transport,attempt])
  return <ChatCardShell testId="site-agent-host-resource-card">
    {presenter ? <>
      <div className="agent-card-blocks">{presenter.blocks.map((block,index)=>
        <AgentCardSummaryBlock block={block} key={index} />)}</div>
      {presenter.action ? <button type="button" className="admin-button admin-button-secondary mt-3 min-h-11"
        disabled={opening} onClick={()=> {
          if(!transport?.resources) return
          action.current?.abort()
          const controller=new AbortController(); action.current=controller
          setOpening(true)
          void transport.resources.open(reference,controller.signal).then((result)=> {
            if(!controller.signal.aborted && result.status!=='opened') { setPresenter(null);setFailed(true) }
          }).catch(()=> { if(!controller.signal.aborted) { setPresenter(null); setFailed(true) } })
          .finally(()=> { if(!controller.signal.aborted) setOpening(false) })
        }}>{presenter.action.label}</button> : null}
    </> : <div className="grid gap-2">
      {failed ? <p role="status">{t('siteAgent.cardUnavailable')}</p>
        : <div aria-label={t('siteAgent.cardLoading')} role="status"><Skeleton count={2} variant="list" /></div>}
      {failed ? <button type="button" className="admin-button admin-button-secondary min-h-11"
        onClick={()=>setAttempt((value)=>value+1)}>{t('siteAgent.retry')}</button> : null}
    </div>}
  </ChatCardShell>
}
