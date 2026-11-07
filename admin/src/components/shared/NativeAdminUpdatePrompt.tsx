import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from './Dialog'
import {
  acceptNativeAdminUpdate, dismissNativeAdminUpdate, nativeAdminUpdateSnapshot, subscribeNativeAdminUpdate,
} from '../../lib/native-admin-cache'

/** One decision for the cached web release, shared by every native wrapper. */
export const NativeAdminUpdatePrompt = () => {
  const { t } = useTranslation('nativeShell')
  const update = useSyncExternalStore(subscribeNativeAdminUpdate, nativeAdminUpdateSnapshot, nativeAdminUpdateSnapshot)
  if (!update.release) return null
  return (
    <Dialog description={t('adminUpdate.description')} dismissDisabled={update.updating}
      onClose={() => { void dismissNativeAdminUpdate() }} open title={t('adminUpdate.title')}>
      <div className="flex flex-col gap-4">
        {update.apiFailure ? <p className="m-0 text-sm">{t('adminUpdate.apiFailure')}</p> : null}
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt>{t('adminUpdate.currentVersion')}</dt>
          <dd className="m-0 text-right font-medium">{update.currentReleaseVersion ?? t('adminUpdate.earlierVersion')}</dd>
          <dt>{t('adminUpdate.newVersion')}</dt>
          <dd className="m-0 text-right font-medium">{update.release.releaseVersion ?? t('adminUpdate.earlierVersion')}</dd>
        </dl>
        {update.failed ? <p className="m-0 text-sm text-[color:var(--danger)]" role="alert">
          {t('adminUpdate.failed')}
        </p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={update.updating}
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={() => { void dismissNativeAdminUpdate() }} type="button">{t('adminUpdate.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={update.updating}
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={() => { void acceptNativeAdminUpdate() }} type="button">
            {update.updating ? t('adminUpdate.updating') : t('adminUpdate.update')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
