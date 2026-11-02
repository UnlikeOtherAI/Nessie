import { useTranslation } from 'react-i18next'
import { useSiteAgentDrawer } from '../../providers/site-agent-context'
import { Sheet } from '../overlays/Sheet'
import { HelpRail } from './HelpRail'

/** Pages without written help use the same rail; no second chat bubble or conversation surface. */
export const SiteAgentFallbackRail = () => {
  const agent = useSiteAgentDrawer()
  const { t } = useTranslation('common')
  if (!agent?.enabled || agent.globalRail) return null
  return <Sheet onClose={agent.closeFallback} open={agent.fallbackOpen} side="right" size="auto" title={t('siteAgent.pageAssistant')}>
    <div className="h-full w-[min(22rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl">
      <HelpRail hasHelp={false} id="site-agent-fallback" onClose={agent.closeFallback} />
    </div>
  </Sheet>
}
