import type { ExecutorSsoVerification } from '@nessie/schemas'

export type SignInCodeCopy = {
  /** Before a code has been sent. */
  describe: string
  /** Once it has. */
  sent: string
  code: string
  authenticator: string
  resend: string
}

/**
 * The fields that collect a code the sign-in service sent, and the person's
 * authenticator code when it asks for one. Only the server checks them.
 * Private DOM keeps page automation from reading or entering either code.
 * One control for every place that asks a person to prove it is them; each
 * place gives it its own words.
 */
export const SignInCodeFields = ({
  copy, verification, twoFactorRequired, pending, onChange, onResend, onConfirm, inputClassName = 'admin-input',
  resendClassName = 'admin-button admin-button-secondary justify-self-start',
}: {
  copy: SignInCodeCopy
  verification: ExecutorSsoVerification | null
  twoFactorRequired: boolean
  pending: boolean
  onChange: (verification: ExecutorSsoVerification) => void
  onResend: () => void
  onConfirm?: () => void
  inputClassName?: string
  resendClassName?: string
}) => (
  <div className="grid gap-3" data-nessie-private="human-verification">
    <p className="text-sm text-[color:var(--tx2)]" role="status">
      {verification ? copy.sent : copy.describe}
    </p>
    {verification ? <>
      <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
        {copy.code}
        <input autoComplete="one-time-code" autoFocus className={inputClassName} disabled={pending}
          inputMode="numeric" maxLength={6}
          onChange={event => onChange({ ...verification, code: event.target.value.replace(/\s/g, '') })}
          onKeyDown={event => {
            if (event.key === 'Enter' && !pending && /^\d{6}$/.test(verification.code)
              && (!twoFactorRequired || /^\d{6}$/.test(verification.twoFactorCode ?? ''))) onConfirm?.()
          }}
          value={verification.code} />
      </label>
      {twoFactorRequired ? <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
        {copy.authenticator}
        <input autoComplete="one-time-code" className={inputClassName} disabled={pending}
          inputMode="numeric" maxLength={6}
          onChange={event => onChange({ ...verification, twoFactorCode: event.target.value.trim() })}
          value={verification.twoFactorCode ?? ''} />
      </label> : null}
      <button className={resendClassName} disabled={pending} onClick={onResend} type="button">{copy.resend}</button>
    </> : null}
  </div>
)
