import { useTranslation } from 'react-i18next'
import { AgentModelFunding } from '../../../components/features/agents/AgentModelFunding'
import { agentDisplayName } from '../../../components/features/agents/agent-display-name'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { QueryState } from '../../../components/shared/QueryState'
import { useAccounts } from '../../../facades/accounts/hooks'
import { useAgents } from '../../../facades/agents/hooks'
import type { TeamRecord } from '../../../lib/api-client'
import { ModelSubscriptionSection } from '../connections/ModelSubscriptionSection'

/** Personal AI accounts, with exact agent assignments for the team named by this address. */
export const TeamAiConnectionsPage = ({ host, team }: { host: SettingsTabHostProps; team: TeamRecord }) => {
  const { t } = useTranslation('settingsConnections')
  const { t: agentsT } = useTranslation('agents')
  const accounts = useAccounts('me')
  const agents = useAgents({ scope: 'all' })
  return (
    <SettingsPanel host={host} title={t('funding.accounts')}>
      <div className="grid gap-8">
        <ModelSubscriptionSection loading={accounts.isLoading}
          accounts={(accounts.data?.accounts ?? []).filter((account) => account.kind === 'ai-plan')} />
        <section className="grid gap-4">
          <h2 className="text-base font-semibold">{t('funding.assignments')}</h2>
          <QueryState query={agents} loadingLabel={t('subscription.loading')} errorLabel={t('funding.failed')}>
            {() => <div className="grid gap-6">{(agents.data ?? []).filter((agent) =>
              agent.teamId === team.id || agent.systemManaged).map((agent) => (
              <div className="grid min-w-0 gap-2" key={agent.id}>
                <h3 className="text-sm font-medium">{agentDisplayName(agent, agentsT)}</h3>
                <AgentModelFunding agentId={agent.id} teamId={team.id} privateHome={agent.systemManaged} />
              </div>
            ))}</div>}
          </QueryState>
        </section>
      </div>
    </SettingsPanel>
  )
}
