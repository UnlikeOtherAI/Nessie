import { OpenNativeKelpie } from './OpenNativeKelpie'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice } from '@nessie/schemas'
import { FormError } from '../../shared/FormActions'
import { KelpieLists, type KelpieListsProps } from './KelpieLists'

/** The account home, also rendered by the headless journey over controlled data. */
export const KelpieHome = ({ actionError, ...lists }: KelpieListsProps & {
  actionError?: string
  onDisconnect: (device: KelpieAccountDevice) => void
  onAllow?: (device: KelpieAccountDevice) => void
}) => {
  const { t } = useTranslation('kelpie')
  const nativeAvailable = useNativeKelpieAvailable()
  return <section className="space-y-4" aria-label={t('browsers')}>
    <div><h2 className="text-base font-semibold">{t('browsers')}</h2>
      <p className="mt-1 text-sm text-[color:var(--tx3)]">{t(nativeAvailable ? 'nativeIntro' : 'intro')}</p></div>
    <OpenNativeKelpie />
    {actionError ? <FormError>{actionError}</FormError> : null}
    <KelpieLists {...lists} nativeAvailable={nativeAvailable} />
  </section>
}
