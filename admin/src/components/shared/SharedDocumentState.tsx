import { useTranslation } from 'react-i18next'
import { SkeletonBlock } from '../primitives/Skeleton'

export const SharedDocumentLoading = () => {
  const { t } = useTranslation('knowledgeContent')
  return <div aria-label={t('publicLinks.loading')} className="grid gap-4 py-4" role="status">
    <SkeletonBlock className="h-9 w-2/3" />
    <SkeletonBlock className="h-4 w-full" />
    <SkeletonBlock className="h-4 w-4/5" />
  </div>
}

export const SharedDocumentFailure = ({ retry }: { retry?: () => void }) => {
  const { t } = useTranslation('knowledgeContent')
  return <section className="mx-auto w-full max-w-2xl px-[var(--page-gutter)] py-8 sm:py-12"
    aria-labelledby="shared-document-failure">
    <h1 className="text-2xl font-semibold" id="shared-document-failure">
      {t(retry ? 'publicLinks.temporaryFailure' : 'publicLinks.unavailable')}
    </h1>
    {retry ? <button className="admin-button admin-button-secondary mt-4 min-h-11" onClick={retry} type="button">
      {t('publicLinks.tryAgain')}
    </button> : <p className="mt-2 text-[color:var(--tx2)]">{t('publicLinks.askSender')}</p>}
  </section>
}
