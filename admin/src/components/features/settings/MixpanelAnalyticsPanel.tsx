import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { adminMixpanel, trackAdminEvent } from '../../../lib/mixpanel-analytics'
import { Switch } from '../../primitives/Switch'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

/**
 * Opt-out control for Mixpanel product analytics, rendered only when analytics is configured
 * at build time (`VITE_MIXPANEL_ENABLED="true"` + `VITE_MIXPANEL_TOKEN`).
 * Self-hosted and default builds render nothing.
 */
export const MixpanelAnalyticsPanel = () => {
  const { t } = useTranslation('settings')
  const [optedOut, setOptedOut] = useState(() => adminMixpanel.isOptedOut())
  const descriptionId = useId()

  if (!adminMixpanel.isConfigured()) return null

  const dnt = adminMixpanel.isDntActive()
  const active = !dnt && !optedOut
  const region = adminMixpanel.getRegion().toUpperCase()

  const handleChange = (enabled: boolean) => {
    if (dnt) return
    const nextOptOut = !enabled
    adminMixpanel.setOptOut(nextOptOut)
    setOptedOut(nextOptOut)
    if (!nextOptOut) {
      trackAdminEvent('analytics.preference_changed', { opted_in: true })
    }
  }

  return (
    <SettingsGroup
      title={t('mixpanelAnalytics.title')}
      description={t('mixpanelAnalytics.intro', { region })}
    >
      <SettingsRow
        title={t('mixpanelAnalytics.choice')}
        description={
          <span id={descriptionId}>
            {dnt
              ? t('mixpanelAnalytics.dnt')
              : active
                ? t('mixpanelAnalytics.on', { region })
                : t('mixpanelAnalytics.off')}
          </span>
        }
      >
        <Switch
          checked={active}
          describedBy={descriptionId}
          disabled={dnt}
          label={t('mixpanelAnalytics.choice')}
          onChange={handleChange}
        />
      </SettingsRow>
      <SettingsRow
        title={t('mixpanelAnalytics.privacyTitle')}
        description={t('mixpanelAnalytics.privacy')}
      >
        {null}
      </SettingsRow>
    </SettingsGroup>
  )
}
