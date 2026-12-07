import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { DataTable } from '../../../shared/DataTable'
import { CommandForm, control, Field, stringField, usePayrollCopy, type PayrollSession } from './shared'

export type ParticipationChoice = PayrollDetail['outstandingPeople'][number] & { excluded: boolean; version: number; removesAmounts?: boolean }

export function ParticipationForm({ session, choice, run, close }: {
  session: PayrollSession; choice: ParticipationChoice; run: PayrollDetail; close: () => void
}) {
  const { t } = usePayrollCopy()
  if (choice.version !== run.version) return <p role="alert">{t('changed')}</p>
  return <CommandForm session={session} submit={t(choice.excluded ? 'excludePerson' : 'includePerson')}
    make={form => ({ action: 'participation', periodId: run.id, version: choice.version,
      employeeId: choice.employeeId, termId: choice.termId, excluded: choice.excluded,
      ...(choice.excluded && { category: stringField(form, 'category') === 'later' ? 'later' : 'notOwed' }),
      reason: stringField(form, 'reason') })}
    saved={() => { close(); session.refresh() }}>
    <p>{t('personNumber', { number: choice.employeeNumber })}</p>
    {choice.excluded && <>
      {choice.removesAmounts && <p role="status">{t('removeAmounts')}</p>}
      <Field label={t('reason')}><select className={control} name="category" defaultValue="" required>
        <option value="">{t('choose')}</option>
        <option value="notOwed">{t('notOwed')}</option><option value="later">{t('payLater')}</option>
      </select></Field>
    </>}
    <Field label={t('decisionNote')}><input className={control} required name="reason" maxLength={250} /></Field>
    <button className="admin-button admin-button-secondary" type="button" onClick={close}>{t('cancel')}</button>
  </CommandForm>
}

export function ParticipationHistory({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  if (!run.participationHistory.length) return null
  return <DataTable label={t('participationHistory')} expandable={false} stackBelowSm
    rows={[...run.participationHistory].reverse()} rowKey={p => String(p.version)} columns={[
      { key: 'person', header: t('payNumber'), render: p => p.employeeNumber },
      { key: 'status', header: t('status'), render: p => t(p.excluded ? 'excluded' : 'restored') },
      { key: 'reason', header: t('reason'), render: p => <>
        {p.category && <p>{t(p.category === 'later' ? 'payLater' : 'notOwed')}</p>}<p>{p.reason}</p>
      </> },
      { key: 'version', headerSrOnly: true, header: t('history'), render: p => t('version', { version: p.version }) },
    ]} />
}
