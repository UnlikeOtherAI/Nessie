import '../components/shared/site-agent-product.css'
import { SiteAgentLoading } from '../components/shared/SiteAgentLoading'
import { connectSiteAgentFrame, type SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SiteAgentChat } from '../components/shared/SiteAgentChat'
import { siteAgentHostApi } from '../facades/site-agents/host'
import { useSiteAgentFrameLanguage } from '../hooks/useSiteAgentFrameLanguage'
import { SiteAgentHostChatController } from '../providers/SiteAgentHostChatController'
import { SiteAgentProvider } from '../providers/SiteAgentProvider'

/** Product visitors use the shared page assistant, without a Nessie account or account recovery surface. */
export const SiteAgentHostEmbedPage = ({
  publicId, hostOrigin, assistantName, presentation, controls = false,
}: {
  publicId: string; hostOrigin: string; assistantName: string; presentation?: 'product'; controls?: boolean
}) => {
  const { t } = useTranslation('common')
  const api = useMemo(() => siteAgentHostApi(publicId, hostOrigin, controls), [publicId, hostOrigin, controls])
  const [transport, setTransport] = useState<SiteAgentFrameTransport | null>(null)
  useSiteAgentFrameLanguage(transport)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    document.title = assistantName
    const controller = new AbortController()
    let connected: SiteAgentFrameTransport | null = null
    setFailed(false)
    void (async () => {
      const config = await api.config(controller.signal)
      if (!config.enabled || config.hostOrigin !== hostOrigin || config.frameOrigin !== window.location.origin
        || config.assistantName !== assistantName) throw new Error('site_registration_changed')
      connected = await connectSiteAgentFrame({ installationId: publicId, hostOrigin,
        signal: controller.signal, chatControls: controls })
      if (controller.signal.aborted) connected.dispose()
      else setTransport(connected)
    })().catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort(); connected?.dispose(); setTransport(null) }
  }, [api, assistantName, attempt, hostOrigin, publicId, controls])
  const retry = () => { setTransport(null); setAttempt((value) => value + 1) }
  return <main className="flex h-dvh min-h-0 flex-col gap-4 bg-[color:var(--panel)] p-4 text-[color:var(--tx)]"
    data-presentation={presentation} data-nessie-site-agent-ignore onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && transport) {
        event.preventDefault(); event.stopPropagation(); transport.dismiss()
      }
    }}>
    {transport ? <SiteAgentProvider transport={transport} chatApi={api.chatApi}
      admission={{ enabled: true, canTeach: false }}>
      {controls ? <SiteAgentHostChatController transport={transport} history={api.history}>
        <SiteAgentChat assistantName={assistantName} onReconnect={retry} presentation={presentation}
          hostTransport={transport} />
      </SiteAgentHostChatController> : <SiteAgentChat assistantName={assistantName} onReconnect={retry}
          presentation={presentation}
          hostTransport={transport} />}
    </SiteAgentProvider> : <div className={failed ? 'mt-auto grid gap-3' : 'flex min-h-0 flex-1'}>
      {failed ? <p role="alert">{t('siteAgent.connectionRefused')}</p> : <SiteAgentLoading />}
      {failed ? <button className="admin-button admin-button-secondary min-h-11" type="button"
        onClick={retry}>{t('siteAgent.retry')}</button> : null}
    </div>}
  </main>
}
