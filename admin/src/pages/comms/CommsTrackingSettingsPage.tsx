import { useTranslation } from 'react-i18next'
import { Switch } from '../../components/primitives/Switch'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { useOutboxTrackingSettings } from '../../facades/comms/outbox'

export const CommsTrackingSettingsPage = () => {
  const { t } = useTranslation('commsOutbox')
  const { query, update } = useOutboxTrackingSettings()
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('tracking.title')} />
    <PageBody>
      <QueryState loadingLabel={t('tracking.title')} query={query} errorLabel={t('problem.generic')}>
        {() => query.data && <SettingsGroup title={t('title')}>
          <SettingsRow title={t('tracking.label')} description={t('tracking.policy')}>
            <Switch checked={query.data.enabled} disabled={!query.data.canManage || update.isPending}
              label={t('tracking.label')} onChange={(enabled) => update.mutate(enabled)} />
          </SettingsRow>
          {!query.data.canManage && <p className="px-3 py-2 text-sm">{t('tracking.adminOnly')}</p>}
          {update.isError && <p role="alert">{t('problem.generic')}</p>}
        </SettingsGroup>}
      </QueryState>
    </PageBody>
  </div>
}
