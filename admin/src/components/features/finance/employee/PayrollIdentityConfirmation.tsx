import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecretRevealChallengeSchema, type SecretRevealChallenge } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { payslipApi } from './useEmployeeFinance'

export function PayrollIdentityConfirmation({ canUse, onVerified, help }: {
  help?: string; canUse: () => boolean; onVerified: () => void
}) {
  const api = useApiClient()
  const { t } = useTranslation('finance')
  const [challenge, setChallenge] = useState<SecretRevealChallenge>()
  const [code, setCode] = useState('')
  const [second, setSecond] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function confirm(send: boolean) {
    if (busy || !canUse()) return
    setBusy(true)
    setFailed(false)
    try {
      if (send) setChallenge(await api.post(payslipApi + '/verification', {}, undefined, SecretRevealChallengeSchema))
      else if (challenge) {
        await api.post(payslipApi + '/verification', { verification: { challengeId: challenge.challengeId, code,
          ...(challenge.twoFactorRequired && { twoFactorCode: second }) } })
        setChallenge(undefined)
        onVerified()
      }
    } catch { setFailed(true) }
    finally { setCode(''); setSecond(''); setBusy(false) }
  }
  return <form className="grid max-w-sm gap-4" onSubmit={e => { e.preventDefault(); void confirm(!challenge) }}>
    <div className="grid gap-1">
      <h2 className="text-lg font-semibold">{t('employee.confirm')}</h2>
      <p className="text-sm text-[color:var(--tx2)]">{help ?? t('employee.codeHelp')}</p>
    </div>
    {challenge && <>
      <p role="status" className="text-sm">{!busy && !failed && t('employee.codeSent')}</p>
      <FormField label={t('employee.code')}>
        <Input style={{ maxWidth: '9rem' }} mono inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required value={code} onChange={e => setCode(e.target.value)} />
      </FormField>
    </>}
    {challenge?.twoFactorRequired && <FormField label={t('employee.second')}>
      <Input style={{ maxWidth: '9rem' }} mono inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
        required value={second} onChange={e => setSecond(e.target.value)} />
    </FormField>}
    <div className="@container flex flex-wrap items-center gap-x-4 gap-y-1">
      <button disabled={busy} style={{ minHeight: 44 }} className="admin-button admin-button-primary @max-[25rem]:w-full">
        {t(challenge ? 'employee.verify' : 'employee.sendCode')}
      </button>
      {challenge && <button type="button" disabled={busy}
        className="min-h-11 text-sm text-[color:var(--accent)] underline underline-offset-2"
        onClick={() => { void confirm(true) }}>{t('employee.resend')}</button>}
    </div>
    {failed && <p role="alert">{t('employee.verificationError')}</p>}
  </form>
}
