import { useTranslation } from 'react-i18next'

import {
  useNewsletterSubscriberAlertAgents,
  useNewsletterSubscriberAlerts,
  useUpdateNewsletterSubscriberAlerts,
} from '../../../../facades/comms-newsletter/hooks'
import { agentSelectionLabel } from '../../../shared/AgentVisibilityPill'
import { QueryState } from '../../../shared/QueryState'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { SavedSelect } from './SavedFields'

/** One member's alerts for confirmed signups in the team they have selected. */
export const SubscriberAlertSettings = () => {
  const { t } = useTranslation('commsNewsletter')
  const preference = useNewsletterSubscriberAlerts()
  const agents = useNewsletterSubscriberAlertAgents(preference.data?.channel === 'notification')
  const update = useUpdateNewsletterSubscriberAlerts()
  return (
    <SettingsGroup description={t('settings.subscriberAlerts.help')} title={t('settings.subscriberAlerts.title')}>
      <QueryState errorLabel={t('settings.subscriberAlerts.loadFailed')}
        loadingLabel={t('settings.loading')} query={preference}>
        {() => {
          const saved = preference.data
          if (!saved) return null
          const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || saved.timezone
          return (
            <>
              <SettingsRow title={t('settings.subscriberAlerts.delivery')}>
                <SavedSelect disabled={update.isPending} label={t('settings.subscriberAlerts.delivery')}
                  onSave={(channel) => update.mutateAsync({ ...saved,
                    channel: channel as typeof saved.channel, timezone: browserTimezone() })}
                  size="compact" value={saved.channel}>
                  <option value="off">{t('settings.subscriberAlerts.off')}</option>
                  <option value="notification">{t('settings.subscriberAlerts.notification')}</option>
                  <option value="email">{t('settings.subscriberAlerts.email')}</option>
                </SavedSelect>
              </SettingsRow>
              {saved.channel === 'off' ? null : (
                <>
                  {saved.channel === 'notification' ? (
                    <SettingsRow description={t('settings.subscriberAlerts.agentHelp')}
                      title={t('settings.subscriberAlerts.agent')}>
                      <QueryState errorLabel={t('settings.subscriberAlerts.agentsLoadFailed')}
                        loadingLabel={t('settings.loading')} query={agents}>
                        {() => (
                          <SavedSelect disabled={update.isPending} label={t('settings.subscriberAlerts.agent')}
                            onSave={(agentId) => update.mutateAsync({ ...saved, agentId: agentId || null,
                              timezone: browserTimezone() })}
                            size="compact" value={saved.agentId ?? ''}>
                            <option value="">{t('settings.subscriberAlerts.personalAssistant')}</option>
                            {(agents.data ?? []).map((agent) => (
                              <option key={agent.id} value={agent.id}>
                                {agentSelectionLabel(agent.name, agent.visibility)}
                              </option>
                            ))}
                          </SavedSelect>
                        )}
                      </QueryState>
                    </SettingsRow>
                  ) : null}
                  <SettingsRow description={t(saved.channel === 'email'
                    ? 'settings.subscriberAlerts.deliveryWindow' : 'settings.subscriberAlerts.notificationWindow',
                  { timezone: saved.timezone })}
                    title={t('settings.subscriberAlerts.frequency')}>
                    <SavedSelect disabled={update.isPending} label={t('settings.subscriberAlerts.frequency')}
                      onSave={(cadence) => update.mutateAsync({ ...saved,
                        cadence: cadence as typeof saved.cadence, timezone: browserTimezone() })}
                      size="compact" value={saved.cadence}>
                      <option value="immediate">{t(saved.channel === 'email'
                        ? 'settings.subscriberAlerts.immediateEmail' : 'settings.subscriberAlerts.immediate')}</option>
                      <option value="daily">{t('settings.subscriberAlerts.daily')}</option>
                      <option value="weekly">{t('settings.subscriberAlerts.weekly')}</option>
                    </SavedSelect>
                  </SettingsRow>
                </>
              )}
            </>
          )
        }}
      </QueryState>
    </SettingsGroup>
  )
}
