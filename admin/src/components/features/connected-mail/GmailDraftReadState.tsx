import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../primitives/Skeleton'

/** A provider draft stays read-only until its contents arrive. */
export const GmailDraftReadState = ({ failed, onOpenSettings, onRetry }: {
  failed: boolean
  onOpenSettings?: () => void
  onRetry: () => void
}) => {
  const { t } = useTranslation('mailConnections')
  if (!failed) return <Skeleton className="px-[var(--page-gutter)] py-6"
    label={t('compose.loadingGmailDraft')} variant="detail" />
  return <section className="px-[var(--page-gutter)] py-6">
    <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('compose.gmailDraftLoadFailed')}</p>
    <button className="mt-3 admin-button admin-button-secondary" onClick={onRetry} type="button">
      {t('compose.retry')}
    </button>
    {onOpenSettings ? <button className="ml-2 mt-3 admin-button admin-button-secondary"
      onClick={onOpenSettings} type="button">{t('mail.openSettings')}</button> : null}
  </section>
}
