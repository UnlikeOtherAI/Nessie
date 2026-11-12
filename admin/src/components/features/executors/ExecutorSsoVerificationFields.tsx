import type { ExecutorSsoVerification } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/** These fields collect a UOA challenge response; only the server verifies it.
 * Private DOM also prevents page automation from reading or entering the code.
 */
export const ExecutorSsoVerificationFields = ({
  verification, twoFactorRequired, pending, onChange, onResend, onConfirm,
}: {
  verification: ExecutorSsoVerification | null
  twoFactorRequired: boolean
  pending: boolean
  onChange: (verification: ExecutorSsoVerification) => void
  onResend: () => void
  onConfirm?: () => void
}) => {
  const { t } = useTranslation('executors')
  return <div className="grid gap-3" data-nessie-private="human-verification">
    <p className="text-sm text-[color:var(--tx2)]" role="status">
      {verification ? t('review.sentCode') : t('review.verifyDescription')}
    </p>
    {verification ? <>
      <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
        {t('review.emailCode')}
        <input autoComplete="one-time-code" autoFocus className="admin-input" disabled={pending}
          inputMode="numeric" maxLength={6}
          onChange={event => onChange({ ...verification, code: event.target.value.replace(/\s/g, '') })}
          onKeyDown={event => {
            if (event.key === 'Enter' && !pending && /^\d{6}$/.test(verification.code)
              && (!twoFactorRequired || /^\d{6}$/.test(verification.twoFactorCode ?? ''))) onConfirm?.()
          }}
          value={verification.code} />
      </label>
      {twoFactorRequired ? <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
        {t('review.authenticatorCode')}
        <input autoComplete="one-time-code" className="admin-input" disabled={pending}
          inputMode="numeric" maxLength={6}
          onChange={event => onChange({ ...verification, twoFactorCode: event.target.value.trim() })}
          value={verification.twoFactorCode ?? ''} />
      </label> : null}
      <button className="admin-button admin-button-secondary justify-self-start"
        disabled={pending} onClick={onResend} type="button">{t('review.resend')}</button>
    </> : null}
  </div>
}
