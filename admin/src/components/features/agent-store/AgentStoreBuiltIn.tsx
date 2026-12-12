import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/queries'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { Section } from '../../shared/PageBody'
import { Row, RowList } from '../../shared/RowList'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'

/**
 * The agents that come with Nessie, shown in the store beside what people
 * published: somebody browsing for an agent should meet the ones they already
 * have before deciding they need another. Each row opens the agent's own page.
 * They are listed here and never in the publish picker, because a built-in
 * agent is nobody's to publish.
 */
export const AgentStoreBuiltIn = () => {
  const { t } = useTranslation('agentStore')
  const { t: agentsT } = useTranslation('agents')
  const { token } = useAuthSession()
  const list = useAgentList('built-in')
  if (list.items.length === 0) return null
  return (
    <div className="mt-10" data-testid="agent-store-built-in">
      <Section description={t('store.builtInDescription')} title={t('store.builtInTitle')}>
        <RowList label={t('store.builtInTitle')}>
          {list.items.map((agent) => (
            <Row
              href={`/admin/agents/${agent.id}`}
              key={agent.id}
              leading={<AgentAvatar agent={agent} size="md" token={token} />}
              subtitle={agentDisplayRole(agent, agentsT)}
              title={agentDisplayName(agent, agentsT)}
            />
          ))}
        </RowList>
      </Section>
    </div>
  )
}
