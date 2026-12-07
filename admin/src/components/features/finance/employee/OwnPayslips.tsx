import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecretRevealChallengeSchema, type SecretRevealChallenge } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { DataTable } from '../../../shared/DataTable'
import { payslipApi, type useOwnPayslips } from './useEmployeeFinance'

export function OwnPayslips({ query }: { query: ReturnType<typeof useOwnPayslips> }) {
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const { t, i18n } = useTranslation('finance')
  const [challenge, setChallenge] = useState<SecretRevealChallenge>()
  const [code, setCode] = useState('')
  const [second, setSecond] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const until = Date.parse(query.data?.verifiedUntil ?? '')
  const [, setExpired] = useState(0)
  useEffect(() => {
    if (until > Date.now()) {
      const timer = window.setTimeout(() => setExpired(v => v + 1), until - Date.now() + 1)
      return () => window.clearTimeout(timer)
    }
  }, [until])
  async function confirm(send: boolean) {
    if (busy || !query.canUse()) return
    setBusy(true)
    setFailed(false)
    try {
      if (send) setChallenge(await api.post(payslipApi + '/verification', {}, undefined, SecretRevealChallengeSchema))
      else if (challenge) {
        await api.post(payslipApi + '/verification', { verification: { challengeId: challenge.challengeId, code,
          ...(challenge.twoFactorRequired && { twoFactorCode: second }) } })
        setChallenge(undefined)
        query.refetch()
      }
    } catch { setFailed(true) }
    finally { setCode(''); setSecond(''); setBusy(false) }
  }
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  if (!query.data) return <p role="status">{t(query.isError ? 'employee.unavailable' : 'cash.loading')}</p>
  if (until > Date.now()) return <>
    <DataTable expandable={false} label={t('employee.payslips')} rows={query.data.rows} rowKey={row => row.id}
      columns={[{ key: 'period', header: t('employee.period'), render: row => <span className="tabular-nums">
        {date.format(new Date(row.startOn))} – {date.format(new Date(row.endOn))}</span> },
      { key: 'open', align: 'right', headerSrOnly: true, header: t('common:attachment.download'),
        render: row => <button className="admin-button admin-button-secondary"
        onClick={() => { if (query.canUse() && until > Date.now()) void downloadAuthedPath(payslipApi + '/' + row.id,
          'payslip.txt', session?.token ?? null).catch(() => setFailed(true)) }}>{t('employee.download')}</button> }]} />
    {failed && <p role="alert">{t('employee.unavailable')}</p>}
  </>
  return <form className="grid max-w-sm gap-4" onSubmit={e => { e.preventDefault(); void confirm(!challenge) }}>
    <div className="grid gap-1">
      <h2 className="text-lg font-semibold">{t('employee.confirm')}</h2>
      <p className="text-sm text-[color:var(--tx2)]">{t('employee.codeHelp')}</p>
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
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <button disabled={busy} style={{ minHeight: 44 }} className="admin-button admin-button-primary max-[400px]:w-full">
        {t(challenge ? 'employee.verify' : 'employee.sendCode')}
      </button>
      {challenge && <button type="button" disabled={busy}
        className="min-h-11 text-sm text-[color:var(--accent)] underline underline-offset-2"
        onClick={() => { void confirm(true) }}>{t('employee.resend')}</button>}
    </div>
    {failed && <p role="alert">{t('employee.verificationError')}</p>}
  </form>
}
