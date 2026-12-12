import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from './Dialog'
import { AdminReleaseNotes } from './AdminReleaseNotes'
import {
  acceptNativeAdminUpdate, dismissNativeAdminUpdate, nativeAdminUpdateSnapshot, subscribeNativeAdminUpdate,
} from '../../lib/native-admin-cache'

const UpdatePrompt = ({ update }: { update: ReturnType<typeof nativeAdminUpdateSnapshot> }) => {
  const { t } = useTranslation('nativeShell')
  const [showNotes, setShowNotes] = useState(false)
  if (!update.release) return null
  return (
    <Dialog blocking description={t(update.apiFailure ? 'adminUpdate.apiFailure' : 'adminUpdate.description')}
      dismissDisabled={update.updating} maxHeight="80dvh" maxWidth={showNotes ? 'min(40rem, 80dvw)' : undefined}
      size={showNotes ? 'lg' : 'md'}
      onClose={() => { void dismissNativeAdminUpdate() }} open title={t('adminUpdate.title')}
      footer={<div className="flex flex-wrap justify-end gap-2 border-t border-[color:var(--sep)] pt-4">
        <button className="admin-button admin-button-secondary min-h-11 min-w-11" disabled={update.updating}
          style={{ minHeight: 44, minWidth: 44 }}
          onClick={() => { void dismissNativeAdminUpdate() }} type="button">{t('adminUpdate.notNow')}</button>
        <button className="admin-button admin-button-primary min-h-11 min-w-11" disabled={update.updating}
          style={{ minHeight: 44, minWidth: 44 }}
          onClick={() => { void acceptNativeAdminUpdate() }} type="button">
          {update.updating ? t('adminUpdate.updating') : t('adminUpdate.update')}
        </button>
      </div>}>
      <div className="flex min-w-0 flex-col gap-4">
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt>{t('adminUpdate.currentVersion')}</dt>
          <dd className="m-0 text-right font-medium">{update.currentReleaseVersion ?? t('adminUpdate.earlierVersion')}</dd>
          <dt>{t('adminUpdate.newVersion')}</dt>
          <dd className="m-0 text-right font-medium">{update.release.releaseVersion ?? t('adminUpdate.earlierVersion')}</dd>
        </dl>
        {update.failed ? <p className="m-0 text-sm text-[color:var(--danger)]" role="alert">
          {t('adminUpdate.failed')}
        </p> : null}
        <button aria-expanded={showNotes} className="admin-button admin-button-secondary min-h-11 self-start"
          style={{ minHeight: 44, minWidth: 44 }}
          onClick={() => { setShowNotes((value) => !value) }} type="button">
          {t(showNotes ? 'adminUpdate.hideReleaseNotes' : 'adminUpdate.showReleaseNotes')}
        </button>
        {showNotes ? <AdminReleaseNotes current={update.currentVersion} target={update.release.version} /> : null}
      </div>
    </Dialog>
  )
}

/** One decision for the cached web release, shared by every native wrapper. */
export const NativeAdminUpdatePrompt = () => {
  const update = useSyncExternalStore(subscribeNativeAdminUpdate, nativeAdminUpdateSnapshot, nativeAdminUpdateSnapshot)
  return update.release ? <UpdatePrompt key={update.release.version} update={update} /> : null
}
