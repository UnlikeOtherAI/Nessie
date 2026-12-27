import { QueryState } from '../../shared/QueryState'
import { useAgentRunFailures } from '../../../facades/agents/queries'
import { useTranslation } from 'react-i18next'
import { formatTimestamp } from '../triggers/trigger-presentation'

type AgentRunFailuresPanelProps = {
  agentId: string
}

/**
 * The unattended runs of this agent that failed recently, newest first, as
 * rows under the Activity tab's own heading — a list, not a card of cards.
 */
export const AgentRunFailuresPanel = ({ agentId }: AgentRunFailuresPanelProps) => {
  const { t } = useTranslation('agents')
  const query = useAgentRunFailures(agentId)
  const failures = query.data?.failures ?? []

  return (
    <QueryState
      className="py-2"
      emptyLabel={t('runFailures.empty')}
      errorLabel={t('runFailures.loadFailed')}
      isEmpty={failures.length === 0}
      loadingLabel={t('runFailures.loading')}
      query={query}
    >
      {() => (
        <ul className="grid divide-y divide-[color:var(--sep)]" data-testid="agent-run-failures">
          {failures.map((failure) => (
            <li className="grid gap-1 py-2" key={failure.runId}>
              <span className="text-xs text-[color:var(--tx3)]">{formatTimestamp(failure.failedAt)}</span>
              <span className="text-sm text-[color:var(--tx)]">{failure.message}</span>
            </li>
          ))}
        </ul>
      )}
    </QueryState>
  )
}
