import { useTranslation } from 'react-i18next'
import { estimateSmsSegments } from './sms-segments'

export const SmsSegmentEstimate = ({ body, compact = false }: { body: string; compact?: boolean }) => {
  const { t } = useTranslation('sms')
  const estimate = estimateSmsSegments(body)
  return <p className="text-xs text-[color:var(--tx2)]" data-testid="sms-segments">
    {compact ? t('segmentEstimateCompact', { count: estimate.segments }) : t('segmentEstimate', estimate)}
  </p>
}

export const SmsReplyUnavailable = () => {
  const { t } = useTranslation('sms')
  return <p role="status" className="text-sm text-[color:var(--tx2)]">{t('replyUnavailable')}</p>
}
