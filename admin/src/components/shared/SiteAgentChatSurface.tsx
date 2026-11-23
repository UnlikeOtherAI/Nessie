import { Suspense, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useSiteAgent, useSiteAgentDrawer } from '../../providers/site-agent-context'
import { SiteAgentLoading } from './SiteAgentLoading'

// The transcript draws Markdown. The admin's own rail shows the SDK's frame
// instead, so only a host without one loads it (docs/standards/admin/first-load.md).
// This surface is mounted while Help is showing, so the transcript is there when Chat is chosen.
const SiteAgentChat = lazyDoorway(() => import('./SiteAgentChat').then((module) => module.SiteAgentChat))

/** The SDK-owned frame stays in the persistent global rail; Help/Chat only hides its slot. */
export const SiteAgentChatSurface = () => {
  const drawer = useSiteAgentDrawer()
  const agent = useSiteAgent()
  const { t } = useTranslation('common')
  const slot = useRef<HTMLDivElement>(null)
  const mount = drawer?.mount
  useLayoutEffect(() => {
    const target = slot.current
    if (!mount || !target) return
    target.appendChild(mount)
  }, [mount])
  if (!drawer || !('mount' in drawer)) {
    // The transcript draws nothing for an assistant that is off, so neither does its wait.
    return agent?.enabled ? <Suspense fallback={<SiteAgentLoading />}><SiteAgentChat /></Suspense> : null
  }
  return <>
    {drawer.connection?.loading ? <SiteAgentLoading /> : drawer.connection ? <div className="mt-auto grid gap-3 p-3" data-nessie-site-agent-ignore>
      <p role="alert">
        {t('siteAgent.connectionRefused')}
      </p>
      {!drawer.connection.loading ? <button className="admin-button admin-button-secondary min-h-11"
        onClick={drawer.connection.retry} type="button">{t('siteAgent.retry')}</button> : null}
    </div> : null}
    <div className="flex min-h-0 flex-1 flex-col" data-nessie-site-agent-ignore
      hidden={Boolean(drawer.connection)} style={drawer.connection ? { display: 'none' } : undefined} ref={slot} />
  </>
}
