import { OpenNativeKelpie } from './OpenNativeKelpie'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { FormError } from '../../shared/FormActions'
import { KelpieDeviceList } from './KelpieDeviceList'
import { KelpieActivity } from './KelpieActivity'

/** The account home, also rendered by the headless journey over controlled data. */
export const KelpieHome = ({ devices, jobs, loading, jobsLoading, failed, actionError, pending,
  onDisconnect, onAllow, onStop }: {
  devices: KelpieAccountDevice[]; jobs: KelpieJobSummary[]; loading?: boolean; jobsLoading?: boolean
  failed?: boolean; actionError?: string; pending?: boolean
  onDisconnect: (device: KelpieAccountDevice) => void; onStop: (id: string) => void
  onAllow?: (device: KelpieAccountDevice) => void
}) => {
  const { t } = useTranslation('kelpie')
  const nativeAvailable = useNativeKelpieAvailable()
  return <section className="space-y-4" aria-label={t('browsers')}>
    <div><h2 className="text-base font-semibold">{t('browsers')}</h2>
      <p className="mt-1 text-sm text-[color:var(--tx3)]">{t(nativeAvailable ? 'nativeIntro' : 'intro')}</p></div>
    <OpenNativeKelpie />
    {failed ? <FormError>{t('loadFailed')}</FormError> : null}
    {actionError ? <FormError>{actionError}</FormError> : null}
    <KelpieDeviceList emptyMessage={nativeAvailable ? t('nativeEmpty') : undefined} devices={devices} loading={loading} onDisconnect={onDisconnect}
      onAllow={onAllow} pending={pending} />
    <div><h3 className="mb-2 text-sm font-semibold">{t('activity')}</h3>
      <KelpieActivity jobs={jobs} devices={devices} loading={jobsLoading} pending={pending} onStop={onStop} /></div>
  </section>
}
