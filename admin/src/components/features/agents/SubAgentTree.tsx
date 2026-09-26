import type { AgentChild } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { AgentRow } from '../../shared/AgentRow'
import { EmptyState } from '../../shared/EmptyState'
import { SectionLabel } from '../../primitives/SectionLabel'
import { AgentStatusDot } from '../../shared/AgentStatusDot'

type SubAgentTreeProps = {
  onSelect: (agentId: string) => void
  selectedAgentId?: string | null
  subAgents: AgentChild[]
}

export const SubAgentTree = ({ onSelect, selectedAgentId, subAgents }: SubAgentTreeProps) => {
  const { t } = useTranslation('agents')
  return (
  <section className="grid gap-3">
    <SectionLabel>{t('subAgents.title')}</SectionLabel>
    {subAgents.length === 0 ? (
      <EmptyState>{t('subAgents.empty')}</EmptyState>
    ) : (
      subAgents.map((agent) => (
        <div
          key={agent.agentId}
          className={`rounded-[1.5rem] border ${
            selectedAgentId === agent.agentId
              ? 'border-[color:var(--accent)] bg-[var(--accent-soft)]'
              : 'border-[color:var(--line)]/0'
          }`}
        >
          <AgentRow
            currentTask={agent.purpose}
            footer={agent.purpose ?? t('subAgents.member')}
            onClick={() => onSelect(agent.agentId)}
            statusDot={<AgentStatusDot status={agent.status} />}
            subtitle={t('subAgents.member')}
            title={agent.name}
          />
        </div>
      ))
    )}
  </section>
  )
}
