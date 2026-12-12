import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useSiteAgentDrawer } from '../../providers/site-agent-context'
import { Sheet } from '../overlays/Sheet'

const HelpRail = lazyDoorway(() => import('./HelpRail').then((module) => module.HelpRail))

/** Pages without written help use the same rail; no second chat bubble or conversation surface. */
export const SiteAgentFallbackRail = () => {
  const agent = useSiteAgentDrawer()
  const { t } = useTranslation('common')
  if (!agent?.enabled || agent.globalRail || !agent.fallbackOpen) return null
  return (
    <Sheet onClose={agent.closeFallback} open side="right" size="auto" title={t('siteAgent.pageAssistant')}>
      <div className="h-full w-[min(22rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl">
        <Suspense fallback={null}>
          <HelpRail hasHelp={false} id="site-agent-fallback" onClose={agent.closeFallback} />
        </Suspense>
      </div>
    </Sheet>
  )
}
