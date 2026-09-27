import { useTranslation } from 'react-i18next'
import { Pill } from '../../primitives/Pill'

// Compact chip flagging an unreviewed agent-authored draft, shown alongside
// (never instead of) the normal status label so reviewers can spot Librarian
// work waiting for a human pass without it changing existing status styling.
export const AgentDraftBadge = () => {
  const { t } = useTranslation('knowledgeContent')
  return <span title={t('agentDraftBadgeTitle')}>
    <Pill size="sm" tone="accent">
      {t('agentDraft')}
    </Pill>
  </span>
}
