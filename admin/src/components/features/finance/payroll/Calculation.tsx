import { useState } from 'react'
import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import type { PayrollPreview } from '@nessie/schemas/finance-payroll-live'
import { useTranslation } from 'react-i18next'
import { localizePayrollRefusal } from '../../../../features/payroll/policy-localization'
import { payrollError } from '../../../../facades/finance-payroll/api'
import { useCalculatePay } from '../../../../facades/finance-payroll/calculation'
import { Section } from '../../../shared/PageBody'
import { button, Money, primary, usePayrollCopy, type PayrollSession } from './shared'

export function Calculation({ run, workerId, session }: { run: PayrollDetail;
  workerId: string; session: PayrollSession }) {
  const { t } = usePayrollCopy()
  const { t: policy } = useTranslation('payrollPolicy')
  const terms = session.home.employees.find(person => person.id === workerId)?.terms.filter(term => !term.superseded)
  const country = terms?.find(term => term.effectiveOn <= run.endOn)?.country ?? ''
  const calc = useCalculatePay(run.id, workerId)
  const [result, setResult] = useState<{ preview: PayrollPreview; version: number; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const perform = async (apply: boolean) => {
    if (busy || !session.canUse()) return
    setBusy(true)
    setError('')
    try {
      if (apply) {
        if (result?.preview.status !== 'calculated' || run.version !== result.version) return
        await calc.apply(result.version, result.preview.previewToken, result.key)
        if (session.canUse()) session.refresh()
      } else {
        setResult(null)
        const preview = await calc.preview(run.version)
        if (preview.status === 'calculated' && preview.currency !== run.currency) throw new Error('currency')
        if (session.canUse()) setResult({ preview, version: run.version, key: crypto.randomUUID() })
      }
    } catch (failure) { setError(payrollError(failure)) }
    finally { setBusy(false) }
  }
  const preview = result?.version === run.version ? result.preview : null
  return <Section title={t('calculate')}>
    <div><button className={button} disabled={busy} onClick={() => { void perform(false) }}>{t('preview')}</button></div>
    {error && <p role="alert">{t(error)}</p>}
    {preview?.status === 'unsupported' && <div role="status">
      <p>{localizePayrollRefusal(policy, country, preview.reason)}</p>
      {preview.missingFields?.length ? <ul>{preview.missingFields.map(field =>
        <li key={field}>{policy('fields.' + country + '.' + field + '.label')}</li>)}</ul> : null}
      <p>{t(preview.missingFields?.length ? 'missingFacts' : 'manualCountry')}</p>
    </div>}
    {preview?.status === 'calculated' && <>
      <p>{t('rules', { version: preview.policyVersion })}</p>
      <dl className="grid gap-2">{(['gross', 'incomeTax', 'employeeContributions', 'employerContributions', 'net', 'employerCost'] as const)
        .map(key => <div key={key} className="flex justify-between gap-3"><dt>{t(key)}</dt><dd>
          <Money currency={run.currency} amount={preview[key]} /></dd></div>)}</dl>
      <div><button className={primary} disabled={busy} onClick={() => { void perform(true) }}>{t('apply')}</button></div>
    </>}
  </Section>
}
