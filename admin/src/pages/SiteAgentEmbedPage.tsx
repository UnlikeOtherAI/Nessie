import '../components/shared/site-agent-product.css'
import { connectSiteAgentFrame, type SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { useLayoutEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { BillingRecoveryNotice } from '../components/features/billing/BillingRecoveryNotice'
import { SiteAgentChat } from '../components/shared/SiteAgentChat'
import { SiteAgentLoading } from '../components/shared/SiteAgentLoading'
import { useSiteAgentEmbedConfig } from '../facades/site-agents/embed'
import { signInSiteAgent } from '../lib/site-agent-sign-in'
import { useSiteAgentEmbedSession } from '../hooks/useSiteAgentEmbedSession'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { SiteAgentProvider } from '../providers/SiteAgentProvider'

import { SiteAgentHostEmbedPage } from './SiteAgentHostEmbedPage'
import { useSiteAgentFrameLanguage } from '../hooks/useSiteAgentFrameLanguage'
import { SiteAgentFrameLocalization } from '../providers/SiteAgentFrameLocalization'

export const SiteAgentEmbedPage = () => {
  const [params] = useSearchParams()
  return <SiteAgentFrameLocalization language={params.get('lang')}
    pending={<main className="flex h-dvh"><SiteAgentLoading /></main>}>
    <SiteAgentEmbedSessionPage />
  </SiteAgentFrameLocalization>
}

const SiteAgentEmbedSessionPage = () => {
  const { publicId = '' } = useParams()
  const [params] = useSearchParams()
  const auth = useAuthSession()
  const session = useSiteAgentEmbedSession(publicId, params.get('hostOrigin'), auth.sessionState, auth.redeemLoginCode)
  const { t } = useTranslation('common')
  const content = useTeamContentContext()
  if (session.state !== 'ready') return <main
    className={`flex h-dvh flex-col gap-3 bg-[color:var(--main)] ${session.state === 'failed' ? 'justify-end p-4' : ''}`}>
    {session.state === 'failed' ? <p role="alert">{t('siteAgent.connectionRefused')}</p> : <SiteAgentLoading />}
    {session.state === 'failed' ? <button className="admin-button admin-button-secondary min-h-11"
      onClick={session.retry} type="button">{t('siteAgent.retry')}</button> : null}
  </main>
  if (session.hostIdentity) return <SiteAgentHostEmbedPage publicId={publicId}
    hostOrigin={params.get('hostOrigin') ?? ''} assistantName={session.hostIdentity.assistantName}
    presentation={params.get('presentation') === 'product' ? 'product' : undefined}
    controls={params.get('sdk') === 'chat-v1'} />
  return <TeamQueryProvider key={content.generation}>
    <SiteAgentEmbedContent reconnect={session.retry} />
  </TeamQueryProvider>
}

/** The frame owns normal Nessie authentication and billing; its agent can read only the parent-provided page. */
const SiteAgentEmbedContent = ({ reconnect }: { reconnect: () => void }) => {
  const { t } = useTranslation('common')
  const { publicId = '' } = useParams()
  const [params] = useSearchParams()
  const requestedOrigin = params.get('hostOrigin')
  const auth = useAuthSession()
  const content = useTeamContentContext()
  const config = useSiteAgentEmbedConfig(publicId, auth.sessionState === 'authenticated', requestedOrigin)
  const [transport, setTransport] = useState<SiteAgentFrameTransport | null>(null)
  useSiteAgentFrameLanguage(transport)
  const [error, setError] = useState<'signIn' | 'connection' | null>(null)
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [signingIn, setSigningIn] = useState(false)
  // Nessie's same-origin mount adds a presentation fence. The reusable host
  // contract proves identity and team at the server, without requiring this DOM marker.
  let expectedScope: string | null = null
  try {
    const frame = window.frameElement
    const root = frame?.getRootNode()
    // The parent document has different DOM constructors from this iframe.
    const host = root && 'host' in root ? (root as ShadowRoot).host : frame
    expectedScope = host?.closest('[data-nessie-expected-team-scope]')
      ?.getAttribute('data-nessie-expected-team-scope') ?? null
  } catch { /* Cross-origin parents have an independent signed-in frame team. */ }
  const matchingScope = expectedScope === null || expectedScope === content.key
  const permitted = config.data?.enabled && requestedOrigin === config.data.hostOrigin && matchingScope
  useLayoutEffect(() => {
    if (!permitted || !config.data) return
    const controller = new AbortController()
    let current: SiteAgentFrameTransport | null = null
    setError(null)
    void connectSiteAgentFrame({ installationId: publicId, hostOrigin: config.data.hostOrigin,
      signal: controller.signal }).then((value) => {
      current = value
      if (controller.signal.aborted) value.dispose()
      else setTransport(value)
    }).catch(() => { if (!controller.signal.aborted) setError('connection') })
    return () => { controller.abort(); current?.dispose(); setTransport(null) }
  }, [config.data, connectionAttempt, permitted, publicId])
  const signIn = async () => {
    if (signingIn) return
    setSigningIn(true)
    setError(null)
    try {
      await signInSiteAgent(publicId, (code) => auth.redeemLoginCode(code,
        requestedOrigin ? { installationId: publicId, hostOrigin: requestedOrigin } : undefined),
      requestedOrigin ?? undefined)
    }
    catch { setError('signIn') }
    finally { setSigningIn(false) }
  }
  const signedIn = auth.sessionState === 'authenticated'
  return <main className="flex h-dvh min-h-0 flex-col gap-4 bg-[color:var(--main)] text-[color:var(--tx)]"
    data-nessie-site-agent-ignore onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !transport) return
      event.preventDefault()
      event.stopPropagation()
      transport.dismiss()
    }}>
    {auth.sessionState === 'loading' ? <SiteAgentLoading />
      : !signedIn ? <section className="mt-auto grid gap-3 p-4">
      <p className="text-sm text-[color:var(--tx2)]">{t('siteAgent.signInExplanation')}</p>
      {error === 'signIn' ? <p className="text-sm text-[color:var(--danger)]" role="alert">
        {t('siteAgent.signInFailed')}</p> : null}
      <button className="admin-button admin-button-primary min-h-11" disabled={signingIn}
        onClick={() => { void signIn() }} type="button">
        {t(signingIn ? 'siteAgent.signingIn' : 'siteAgent.signIn')}
      </button>
    </section> : transport && permitted ? <SiteAgentProvider transport={transport}
      endpoint={`/api/site-agent/embed/${encodeURIComponent(publicId)}`}
      siteOrigin={config.data?.hostOrigin}
      admission={{ enabled: true, canTeach: config.data?.canTeach === true }}>
      <SiteAgentChat onReconnect={reconnect} creditRecovery={<BillingRecoveryNotice embedded />} />
    </SiteAgentProvider> : !error && !config.isError && !(config.data && !permitted)
      ? <SiteAgentLoading /> : null}
    {error === 'connection' || config.isError || (config.data && !permitted) ? <div className="mt-auto grid gap-2 p-4">
      <p className="text-sm text-[color:var(--danger)]" role="alert">
        {t(error === 'signIn' ? 'siteAgent.signInFailed' : 'siteAgent.connectionRefused')}
      </p>
      {error !== 'signIn' ? <button className="admin-button admin-button-secondary min-h-11" type="button"
        onClick={() => { setError(null); setConnectionAttempt((value) => value + 1); reconnect() }}>
        {t('siteAgent.retry')}</button> : null}
    </div> : null}
  </main>
}
