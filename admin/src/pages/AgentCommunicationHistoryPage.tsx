import { useOpenRoute } from '../navigation/useOpenRoute'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AgentConversationBrowser } from '../components/features/agents/conversations/AgentConversationBrowser'
import { agentDisplayName } from '../components/features/agents/agent-display-name'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useAgents } from '../facades/agents/hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

/** The conversation history reached from an agent's Tree branch. */
export const AgentCommunicationHistoryPage = () => {
  const { agentId } = useParams<{ agentId: string }>()
  const { t } = useTranslation('agents')
  const query = useAgents({ scope: 'all' })
  const agent = query.isError ? undefined : query.data?.find((candidate) => candidate.id === agentId)
  const navigation = usePhoneNavigation()
  const navigate = useOpenRoute()
  const back = () => {
    if (navigation) navigation.back({ fallback: '/channels' })
    else void navigate('/channels')
  }
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="agent-communication-history">
      <ScreenHeader title={agent ? agentDisplayName(agent, t) : t('detail.title')} onBack={back} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <QueryState
          emptyLabel={t('detail.notFound')} errorLabel={t('detail.loadFailed')}
          isEmpty={!agent} loadingLabel={t('detail.loading')} query={query}
        >
          {() => agent ? <AgentConversationBrowser
            activeThreadId={null} agent={agent} channelId={null} layout="tab"
          /> : null}
        </QueryState>
      </div>
    </div>
  )
}
