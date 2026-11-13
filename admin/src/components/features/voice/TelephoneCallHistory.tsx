import { Skeleton } from '../../primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import { useTelephoneCallHistory } from '../../../facades/voice/telephone-calls'

/** The participant's saved agent speech; the provider supplies no caller transcript. */
export const TelephoneCallHistory = ({ callId }: { callId: string | null }) => {
  const { t, i18n } = useTranslation('sms')
  const history = useTelephoneCallHistory(callId)
  if (!callId) return null
  const date = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value))
  return <div className="space-y-3" aria-label={t('callHistory')}>
    <h3 className="text-sm font-semibold">{t('callHistory')}</h3>
    <p className="text-xs text-[color:var(--tx2)]">{t('callHistoryScope')}</p>
    {history.isError ? <p role="alert">{t('callHistoryFailed')}</p> : null}
    {history.isPending ? <Skeleton label={t('callHistoryLoading')} variant="list" /> : null}
    {history.data?.entries.length === 0 ? <p>{t('callHistoryEmpty')}</p> : null}
    {history.data?.entries.map(entry => <p className="text-sm" key={entry.id}>
      <span className="text-xs text-[color:var(--tx3)]">{date(entry.receivedAt)} · </span>
      {entry.text}
    </p>)}
    {history.data?.truncated ? <p className="text-xs text-[color:var(--tx2)]">
      {t('callHistoryTruncated')}</p> : null}
  </div>
}
