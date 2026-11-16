import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { Icon } from '../../../primitives/icons'
import { AgentPageBand } from './AgentPageIntro'
import { agentPageViewLabel, type AgentAdvancedSurface } from './agent-page-tabs'

/**
 * Heads a surface Advanced opened: where it was opened from, as the way back,
 * and what it is. Back — the header's, a phone's, the edge swipe — returns to
 * Advanced before it leaves the agent, below anything the surface itself has
 * open (a document, a folder).
 */
export const AgentAdvancedSurfaceBar = ({ onBack, surface }: { onBack: () => void; surface: AgentAdvancedSurface }) => {
  const { t } = useTranslation('agentPage')
  useLocalBack({
    active: true,
    id: 'agent-advanced-surface',
    label: t('advanced.back'),
    onBack,
    priority: LOCAL_BACK_PRIORITY.agentAdvancedSurface,
  })
  return (
    <AgentPageBand className="pt-4">
      <nav aria-label={t('advanced.back')} className="flex min-w-0 items-center gap-2 text-sm">
        <Link
          className="inline-flex min-h-8 items-center gap-1 text-[color:var(--lnk)] hover:underline"
          data-testid="agent-advanced-back"
          replace
          to="?tab=advanced"
        >
          <Icon name="arrowLeft" size="sm" />
          {t('tabs.advanced')}
        </Link>
        <span aria-hidden="true" className="text-[color:var(--tx3)]">/</span>
        <h2 className="truncate font-medium text-[color:var(--tx)]">{agentPageViewLabel(surface, t)}</h2>
      </nav>
    </AgentPageBand>
  )
}
