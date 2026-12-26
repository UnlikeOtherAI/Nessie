import { useRef, useState, type ReactNode, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { PayrollCommand, PayrollHome } from '@nessie/schemas/finance-payroll-records'
import { PAYROLL_PRECISION, PayrollCurrencySchema, type PayrollCurrency } from '@nessie/schemas/finance-payroll-records'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { formatExactCurrency } from '../../../../facades/finance-display-money'
import { payrollError, usePayrollWriter } from '../../../../facades/finance-payroll/api'
import { Skeleton } from '../../../primitives/Skeleton'
import { Icon } from '../../../primitives/icons'
import { ScreenHeader, type ScreenHeaderProps } from '../../../shared/ScreenHeader'
import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { SetupDoorway } from '../../../shared/SetupDoorway'
import { PageBody } from '../../../shared/PageBody'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export type PayrollSession = {
  home: PayrollHome
  canUse: () => boolean
  refresh: () => void
}
export type Employee = PayrollHome['employees'][number]
export const usePayrollCopy = () => useTranslation('financePayroll')
export const control = 'admin-input min-h-11 min-w-0 w-full'
export const button = 'admin-button admin-button-secondary'
export const primary = 'admin-button admin-button-primary'
export function PayrollPage({ title, back, children, actions }: {
  title: string; back: string; children: ReactNode; actions?: ScreenHeaderProps['actions']
}) {
  const open = useOpenRoute()
  return <div data-nessie-private="" className="flex h-full min-h-0 min-w-0 flex-col">
    <ScreenHeader title={title} actions={actions} leading={<Icon name="credits" size="lg" />}
      onBack={() => { void open(back) }} />
    <PageBody><FinanceBusinessLine />{children}</PageBody>
  </div>
}

export function PayrollReadState({ error, retry, denied = false, deniedHeading = 'denied' }: { error?: unknown;
  retry?: () => void; denied?: boolean; deniedHeading?: 'denied' | 'deniedRuns' | 'deniedPeople' }) {
  const { t } = usePayrollCopy()
  if (!denied && !error) return <Skeleton variant="list" />
  return <div role="alert" className="grid justify-items-start gap-3">
    <p>{t(denied || payrollError(error) === 'denied' ? deniedHeading : 'unavailable')}</p>
    {(denied || payrollError(error) === 'denied') && <FinanceAccessDoorway />}
    {retry && <button className={button} onClick={retry}>{t('retry')}</button>}
  </div>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-sm"><span>{label}</span>{children}</label>
}
export function EmployerField({ employers, onChange, value }: { employers: PayrollHome['employers']
  value?: string; onChange?: (id: string) => void }) {
  const { t } = usePayrollCopy()
  if (employers.length === 1) return <Field label={t('employer')}>
    <input type="hidden" name="employerId" value={employers[0]!.id} /><span>{employers[0]!.legalName}</span>
  </Field>
  const selected = value === undefined ? { defaultValue: '' } : { value }
  return <Field label={t('employer')}><select name="employerId" className={control} required {...selected}
    onChange={event => onChange?.(event.target.value)}>
    <option value="">{t('choose')}</option>{employers.map(e => <option key={e.id} value={e.id}>{e.legalName}</option>)}
  </select></Field>
}
export function EmployerDoorway() {
  const { t } = usePayrollCopy()
  const { t: finance } = useTranslation('finance')
  const { pathname, search, hash } = useLocation()
  return <SetupDoorway title={t('employerRequired')} mark={<Icon name="settings" />}
    home={{ to: financeSettingsPath('employers'), place: [finance('bankSettings.settings'), finance('payrollSetup.employers')],
      state: { financeSettingsPayrollOrigin: pathname + search + hash } }}>
    {t('employerHelp')}
  </SetupDoorway>
}
export function CurrencyField({ value }: { value?: PayrollCurrency }) {
  const { t } = usePayrollCopy()
  return <Field label={t('currency')}><select className={control} name="currency" defaultValue={value ?? ''} required>
    <option value="">{t('choose')}</option>{PayrollCurrencySchema.options.map(c => <option key={c}>{c}</option>)}
  </select></Field>
}
export function Money({ amount, currency }: { amount: string; currency: PayrollCurrency }) {
  const { i18n } = usePayrollCopy()
  return <bdi className="tabular-nums">{formatExactCurrency(amount, currency, PAYROLL_PRECISION[currency], i18n.language)}</bdi>
}
export function useDateLabel() {
  const { i18n } = usePayrollCopy()
  return (date: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))
}
export function CommandForm({ session, make, saved, submit, children, className, submitDisabled }: {
  session: PayrollSession; make: (data: FormData) => PayrollCommand; saved: (id: string) => void
  submit: string; children?: ReactNode; className?: string; submitDisabled?: boolean
}) {
  const { t } = usePayrollCopy()
  const write = usePayrollWriter()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy.current || submitDisabled || !session.canUse()) return
    busy.current = true
    setPending(true)
    setError('')
    try {
      const command = make(new FormData(event.currentTarget))
      if (!session.home.allowedCommands.includes(command.action)) throw new Error('denied')
      const receipt = await write(command, session.canUse)
      if (session.canUse()) saved(receipt.id)
    } catch (failure) { setError(payrollError(failure)) }
    finally { busy.current = false; setPending(false) }
  }
  return <form className={className ?? 'grid max-w-2xl gap-4'} onSubmit={send}>
    <fieldset disabled={pending} className="grid gap-4">{children}</fieldset>
    {error && <p role="alert">{t(error)}</p>}
    <div><button type="submit" className={primary} disabled={pending || submitDisabled}>{submit}</button></div>
  </form>
}
export const stringField = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
