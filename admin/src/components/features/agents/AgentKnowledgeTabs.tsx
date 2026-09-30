import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { AgentLearningPane } from './AgentLearningPane'

const views = ['documents', 'memories'] as const
/** Shared by the agent's Documents tab and its Knowledge doorway. */
export const AgentKnowledgeTabs = ({ agentId, children }: { agentId: string; children: ReactNode }) => {
  const { t } = useTranslation('agents')
  const [view, select] = useTabParam('learningView', views, 'documents')
  return <div className="flex h-full min-h-0 flex-col">
    <div className="border-b border-[color:var(--sep)] px-3 py-2">
      <TabBar ariaLabel={t('learning.home')} items={[
        { value: 'documents', label: t('learning.documents') }, { value: 'memories', label: t('learning.memories') },
      ]} onChange={select} size="sm" value={view} />
    </div>
    <div className="min-h-0 flex-1">{view === 'memories' ? <AgentLearningPane agentId={agentId} /> : children}</div>
  </div>
}
