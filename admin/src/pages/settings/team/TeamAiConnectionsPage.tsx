import { useTranslation } from 'react-i18next'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { useAccounts } from '../../../facades/accounts/hooks'
import { ModelSubscriptionSection } from '../connections/ModelSubscriptionSection'

/** AI connections stay personal; agent model selection belongs to the agent's existing editor. */
export const TeamAiConnectionsPage = ({ host }: { host: SettingsTabHostProps }) => {
  const { t } = useTranslation('settingsConnections')
  const accounts = useAccounts('me')
  return (
    <SettingsPanel host={host} title={t('funding.accounts')}>
      <div className="grid gap-8">
        <ModelSubscriptionSection loading={accounts.isLoading}
          accounts={(accounts.data?.accounts ?? []).filter((account) => account.kind === 'ai-plan')} />
      </div>
    </SettingsPanel>
  )
}
