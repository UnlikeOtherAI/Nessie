import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { readAgentPreview } from '../../../../providers/useDirectConversationNavigation'
import { Icon } from '../../../primitives/icons'

/**
 * Marks a conversation as the try-out of an agent that was just created. The
 * conversation is the agent's real one; the strip is this visit's alone, and
 * leaves with Done or with the next navigation.
 */
export const AgentPreviewBanner = () => {
  const { t } = useTranslation('agentSetup')
  const location = useLocation()
  const navigate = useOpenRoute()
  const preview = readAgentPreview(location.state)
  if (!preview) return null
  return (
    <div className="agent-preview-banner" data-testid="agent-preview-banner" role="status">
      <span className="agent-preview-banner-title">
        <Icon name="eye" size="sm" />
        {t('preview.title')}
      </span>
      <span className="min-w-0 text-[color:var(--tx2)]">{t('preview.body', { name: preview.name })}</span>
      <span className="agent-preview-banner-actions">
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          onClick={() => void navigate(`/admin/agents/${preview.id}`)}
          type="button"
        >
          {t('preview.edit')}
        </button>
        <button
          className="admin-button admin-button-primary admin-button-compact"
          onClick={() => void navigate(`${location.pathname}${location.search}`, { replace: true, state: null })}
          type="button"
        >
          {t('preview.done')}
        </button>
      </span>
    </div>
  )
}
