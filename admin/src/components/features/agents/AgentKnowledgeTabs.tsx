import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { AgentLearningPane } from './AgentLearningPane'

const VIEWS = ['documents', 'memories'] as const

/**
 * Documents | Memories, shared by the agent's Documents (on its page's
 * Instructions tab) and its Knowledge doorway (`/knowledge-base/agents/:id`),
 * so both open the same Memories view. The choice is in the URL as
 * `?agentView=`.
 */
export const AgentKnowledgeTabs = ({ agentId, children }: { agentId: string; children: ReactNode }) => {
  const { t } = useTranslation('agents')
  const [view, select] = useTabParam('agentView', VIEWS, 'documents')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-[color:var(--sep)] px-3 py-2">
        <TabBar
          ariaLabel={t('memories.home')}
          items={[
            { label: t('memories.documents'), value: 'documents' },
            { label: t('memories.memories'), value: 'memories' },
          ]}
          onChange={select}
          size="sm"
          value={view}
        />
      </div>
      <div className="min-h-0 flex-1">{view === 'memories' ? <AgentLearningPane agentId={agentId} /> : children}</div>
    </div>
  )
}
