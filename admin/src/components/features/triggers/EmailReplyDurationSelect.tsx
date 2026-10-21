import { useTranslation } from 'react-i18next'
import { EMAIL_REPLY_DURATIONS, type EmailReplyDuration } from '../../../facades/triggers/email-reply-consent'
import { fieldLabelClass } from './trigger-config'

/** "Allow for": how long an owner's approval of automatic replies lasts. */
export const EmailReplyDurationSelect = ({ id, value, onChange, disabled = false }: {
  id: string; value: EmailReplyDuration; onChange: (value: EmailReplyDuration) => void; disabled?: boolean
}) => {
  const { t } = useTranslation('emailTriggerReplies')
  return <div className="grid gap-1.5">
    <label className={fieldLabelClass} htmlFor={id}>{t('duration')}</label>
    <select className="admin-input" disabled={disabled} id={id} value={value}
      onChange={event => onChange(event.target.value as EmailReplyDuration)}>
      {EMAIL_REPLY_DURATIONS.map(duration => <option key={duration} value={duration}>{t(`duration${duration}`)}</option>)}
    </select>
  </div>
}
