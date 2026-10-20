import { connectSiteAgentFrame, type SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { useLayoutEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SiteAgentChat } from '../components/shared/SiteAgentChat'
import { useSiteAgentEmbedConfig } from '../facades/site-agents/embed'
import { signInSiteAgent } from '../lib/site-agent-sign-in'
import { teamsFromMe } from '../lib/teams'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { SiteAgentProvider } from '../providers/SiteAgentProvider'

export const SiteAgentEmbedPage = () => {
  const content = useTeamContentContext()
  return <TeamQueryProvider key={content.generation}><SiteAgentEmbedContent /></TeamQueryProvider>
}

/** The frame owns normal Nessie authentication and billing; its agent can read only the parent-provided page. */
const SiteAgentEmbedContent = () => {
  const { t } = useTranslation('common')
  const { publicId = '' } = useParams()
  const [params] = useSearchParams()
  const requestedOrigin = params.get('hostOrigin')
  const auth = useAuthSession()
  const content = useTeamContentContext()
  const config = useSiteAgentEmbedConfig(publicId, auth.sessionState === 'authenticated')
  const [transport, setTransport] = useState<SiteAgentFrameTransport | null>(null)
  const [error, setError] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  // Only the same-origin dogfood mount carries this presentation fence. Generic
  // external hosts never receive identity fields or choose the frame's payer.
  let expectedScope: string | null = null
  try {
    const frame = window.frameElement
    const root = frame?.getRootNode()
    // The parent document has different DOM constructors from this iframe.
    const host = root && 'host' in root ? (root as ShadowRoot).host : frame
    expectedScope = host?.closest('[data-nessie-expected-team-scope]')
      ?.getAttribute('data-nessie-expected-team-scope') ?? null
  } catch { /* Cross-origin parents have an independent signed-in frame team. */ }
  const firstParty = config.data?.hostOrigin === window.location.origin
  const matchingScope = firstParty ? Boolean(expectedScope && expectedScope === content.key) : !expectedScope
  const permitted = config.data?.enabled && requestedOrigin === config.data.hostOrigin && matchingScope
  useLayoutEffect(() => {
    if (!permitted || !config.data) return
    const controller = new AbortController()
    let current: SiteAgentFrameTransport | null = null
    setError(false)
    void connectSiteAgentFrame({ installationId: publicId, hostOrigin: config.data.hostOrigin,
      signal: controller.signal }).then((value) => {
      current = value
      if (controller.signal.aborted) value.dispose()
      else setTransport(value)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => { controller.abort(); current?.dispose(); setTransport(null) }
  }, [config.data, permitted, publicId])
  const signIn = async () => {
    if (signingIn) return
    setSigningIn(true)
    setError(false)
    try { await signInSiteAgent(publicId, auth.redeemLoginCode) }
    catch { setError(true) }
    finally { setSigningIn(false) }
  }
  const team = teamsFromMe(auth.me).find((team) => team.active || team.teamId === auth.me?.context.teamId)
  const signedIn = auth.sessionState === 'authenticated'
  return <main className="flex h-dvh min-h-0 flex-col gap-4 bg-[color:var(--panel)] p-4 text-[color:var(--tx)]"
    data-nessie-site-agent-ignore onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !transport) return
      event.preventDefault()
      event.stopPropagation()
      transport.dismiss()
    }}>
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-sm font-semibold">{t('siteAgent.agent')}</h1>
      {signedIn ? <button className="admin-button admin-button-secondary min-h-11" disabled={signingIn}
        onClick={() => { void signIn() }} type="button">{t('siteAgent.changeTeam')}</button> : null}
    </div>
    {signedIn && team ? <p className="text-xs text-[color:var(--tx2)]">{t('siteAgent.payingTeam', { team: team.label })}</p> : null}
    {!signedIn ? <>
      <p className="text-sm text-[color:var(--tx2)]">{t('siteAgent.signInExplanation')}</p>
      <button className="admin-button admin-button-primary min-h-11" disabled={signingIn}
        onClick={() => { void signIn() }} type="button">
        {t(signingIn ? 'siteAgent.signingIn' : 'siteAgent.signIn')}
      </button>
    </> : transport && permitted ? <SiteAgentProvider transport={transport}
      endpoint={`/api/site-agent/embed/${encodeURIComponent(publicId)}`}
      siteOrigin={config.data?.hostOrigin}
      admission={{ enabled: true, canTeach: config.data?.canTeach === true }}>
      <SiteAgentChat />
    </SiteAgentProvider> : <p role="status">{t(config.isError || (config.data && !permitted)
      ? 'siteAgent.connectionRefused' : 'siteAgent.connecting')}</p>}
    {error ? <p className="text-sm text-[color:var(--danger)]" role="alert">{t('siteAgent.signInFailed')}</p> : null}
  </main>
}
