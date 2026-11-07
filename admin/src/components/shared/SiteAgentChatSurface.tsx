import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSiteAgentDrawer } from '../../providers/site-agent-context'
import { SiteAgentChat } from './SiteAgentChat'
import { SiteAgentLoading } from './SiteAgentLoading'

/** The SDK-owned frame stays in the persistent global rail; Help/Chat only hides its slot. */
export const SiteAgentChatSurface = () => {
  const drawer = useSiteAgentDrawer()
  const { t } = useTranslation('common')
  const slot = useRef<HTMLDivElement>(null)
  const mount = drawer?.mount
  useLayoutEffect(() => {
    const target = slot.current
    if (!mount || !target) return
    target.appendChild(mount)
  }, [mount])
  if (!drawer || !('mount' in drawer)) return <SiteAgentChat />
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
