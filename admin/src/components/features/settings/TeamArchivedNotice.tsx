import { useTranslation } from 'react-i18next'
import { Notice } from '../../primitives/Notice'

export const TeamArchivedNotice = ({ teamName, onContinue }: {
  teamName: string
  onContinue: () => void
}) => {
  const { t } = useTranslation('settings')
  return <main className="flex min-h-dvh items-center justify-center bg-[color:var(--main)] p-6">
    <div className="w-full max-w-lg space-y-6">
      <h1 className="text-2xl font-semibold text-[color:var(--tx)]">{t('danger.doneTitle', { team: teamName })}</h1>
      <Notice tone="success" role="status">{t('danger.billingStopped')}</Notice>
      <p className="text-sm text-[color:var(--tx2)]">{t('danger.accessStopped')}</p>
      <p className="text-sm text-[color:var(--tx2)]">{t('danger.deletionHeld')}</p>
      <button className="admin-button admin-button-primary" type="button" onClick={onContinue}>
        {t('danger.continue')}
      </button>
    </div>
  </main>
}
