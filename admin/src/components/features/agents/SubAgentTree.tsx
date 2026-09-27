import type { AgentChild } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { AgentRow } from '../../shared/AgentRow'
import { AgentStatusDot } from '../../shared/AgentStatusDot'

type SubAgentTreeProps = {
  onSelect: (agentId: string) => void
  subAgents: AgentChild[]
}

/**
 * The helpers this agent started for parts of its work. Shown only when it
 * has any — an empty list of them answers no question anybody asks.
 */
export const SubAgentTree = ({ onSelect, subAgents }: SubAgentTreeProps) => {
  const { t } = useTranslation('agents')
  return (
    <ul className="grid gap-2">
      {subAgents.map((agent) => (
        <li key={agent.agentId}>
          <AgentRow
            currentTask={agent.purpose}
            footer={agent.purpose ?? t('subAgents.helper')}
            onClick={() => onSelect(agent.agentId)}
            statusDot={<AgentStatusDot status={agent.status} />}
            subtitle={t('subAgents.helper')}
            title={agent.name}
          />
        </li>
      ))}
    </ul>
  )
}
