import { usePushStatus } from '../../facades/platform-push/hooks'
import { SuperAdminGate, useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { ApnsCard } from './push/ApnsCard'
import { FcmCard } from './push/FcmCard'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Section } from '../../components/shared/PageBody'
import { useTranslation } from 'react-i18next'

/**
 * Advanced › Mobile push setup: the deployment's own APNs and FCM credentials.
 * Instance-wide, so it is the super-admin's; anyone else who follows a link
 * here is told so under the page's own header rather than sent elsewhere.
 */
export const PushCredentialsPage = () => {
  const { t } = useTranslation('settings')
  const isSuperAdmin = useIsSuperAdmin()
  const { data: status } = usePushStatus(isSuperAdmin)

  return (
    <SettingsPanel eyebrow={t('push.advanced')} title={t('push.title')}>
      <SuperAdminGate>
        <div className="grid gap-8">
          <Section title={t('push.apple')}>
            <ApnsCard status={status?.apns} />
          </Section>
          <Section title={t('push.google')}>
            <FcmCard status={status?.fcm} />
          </Section>
        </div>
      </SuperAdminGate>
    </SettingsPanel>
  )
}
