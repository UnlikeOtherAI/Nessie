import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { payrollPersonLabel } from '../../../../facades/finance-payroll/person-label'
import { FinanceInput } from '../FinanceDateInput'
import { useId, useState } from 'react'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import type { PayrollDetail, PayrollPeriod } from '@nessie/schemas/finance-payroll-records'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { payrollPath, personPath, runPath, usePayrollRun } from '../../../../facades/finance-payroll/api'
import { TabBar } from '../../../primitives/TabBar'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { PayrollImportHistory } from './PayrollImportHistory'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { PayrollTimeDoorway } from '../payroll-time/PayrollTimePage'
import { ParticipationForm, ParticipationHistory, RunDifferences, RunGuidance, RunTotals, type ParticipationChoice } from './RunSections'
import { StaffPayrollDetails } from './StaffPayrollDetails'
import { RunPaymentHistory, RunPayments, RunPaymentSummary } from './RunPayments'
import { PayrollWorkingPapers } from './WorkingPapers'
import { CommandForm, CurrencyField, EmployerDoorway, EmployerField, Field,
  control, Money, PayrollPage, type PayrollSession,
  stringField, useDateLabel, usePayrollCopy } from './shared'

const tabs = ['runs', 'attention'] as const
function RunDates({ employer, original }: { employer?: PayrollSession['home']['employers'][number];
  original?: { startOn: string; endOn: string } }) {
  const { t } = usePayrollCopy()
  const help = useId()
  const [start, setStart] = useState(original?.startOn ?? employer?.nextPeriod?.startOn ?? '')
  const [end, setEnd] = useState(original?.endOn ?? employer?.nextPeriod?.endOn ?? '')
  const uk = employer?.country === 'GB'
  return <>
    <fieldset className="finance-date-row">
      <legend className="sr-only">{t('period')}</legend>
      <Field label={t('startOn')}><FinanceInput type="date" required name="startOn" value={start} readOnly={!!original}
        max={end || undefined} onChange={event => setStart(event.target.value)} /></Field>
      <Field label={t('endOn')}><FinanceInput type="date" required name="endOn" value={end} readOnly={!!original}
        min={start || undefined} onChange={event => setEnd(event.target.value)} /></Field>
    </fieldset>
    <div className="grid gap-1.5">
      <div className="finance-date-row">
        <Field label={t('payOn')}><FinanceInput type="date" required name="payOn" defaultValue={original ? undefined : employer?.nextPeriod?.payOn} /></Field>
        {uk && <Field label={t('taxPayOn')}><FinanceInput type="date" required name="taxPayOn"
          aria-describedby={help} defaultValue={original ? undefined : employer.nextPeriod?.regularPayOn} /></Field>}
      </div>
      {uk && <small id={help} className="text-[color:var(--tx2)]">{t('taxPayHelp')}</small>}
    </div>
  </>
}

export function PayrollRuns({ session, adding }: { session: PayrollSession; adding?: boolean }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const open = useOpenRoute()
  const [tab, select] = useTabParam('tab', tabs, 'runs')
  const { periods, allowedCommands, employees, employers } = session.home
  const [chosen, setChosen] = useState<string | undefined>()
  const [params] = useSearchParams()
  const deferred = adding ? session.home.deferredPeople?.find(p => p.periodId === params.get('from')
    && p.employeeId === params.get('person')) : undefined
  const employerId = deferred?.employerId ?? chosen ?? (employers.length === 1 ? employers[0]!.id : '')
  const employer = employers.find(e => e.id === employerId)
  const canAdd = allowedCommands.includes('period')
  const singleEmployer = periods.length > 0 && employers.some(e => periods.every(p => p.employerId === e.id))
  const missing = employees.filter(p => !p.terms.length)
  const periodName = (p: PayrollPeriod) => [p.correctsPeriodId && t('correction'), date(p.startOn), '–', date(p.endOn)].filter(Boolean).join(' ')
  const attention = [
    ...periods.flatMap(p => p.attention ? [{
      title: [periodName(p), !singleEmployer && employers.find(e => e.id === p.employerId)?.legalName]
        .filter(Boolean).join(' · '),
      status: t(p.attention === 'approve' ? 'attentionApprove' : 'attentionFinish'), path: runPath(p.id) }] : []),
    ...(session.home.deferredPeople ?? []).map(p => ({
      title: [p.payslipName, t('personNumber', { number: p.employeeNumber }), date(p.startOn) + ' – ' + date(p.endOn)].filter(Boolean).join(' · '),
      status: t('payLater'), path: runPath(p.periodId) + '/people/' + encodeURIComponent(p.employeeId),
    })),
    ...missing.map(p => ({ title: t('personNumber', { number: p.employeeNumber }),
      status: t('needsTerms'), path: personPath(p.id) })),
  ]
  if (adding) return <PayrollPage title={t('startRun')} back={payrollPath}>
    {params.has('from') && !deferred ? <p>{t('notFound')}</p> : canAdd && !employers.length ? <EmployerDoorway /> : canAdd ? <CommandForm className="finance-pay-run-form" session={session} submit={t('startRun')} saved={id => { void open(runPath(id)) }}
      make={form => ({ action: 'period', employerId,
        ...(deferred && { deferredFrom: { periodId: deferred.periodId, employeeId: deferred.employeeId } }), ...(employer?.country === 'GB' && { taxPayOn: stringField(form, 'taxPayOn') }), startOn: stringField(form, 'startOn'), endOn: stringField(form, 'endOn'),
        payOn: stringField(form, 'payOn'), currency: deferred?.currency ?? PayrollCurrencySchema.parse(stringField(form, 'currency')) })}>
      <EmployerField employers={deferred && employer ? [employer] : employers} value={employerId}
        onChange={setChosen} />
      <RunDates key={employerId} employer={employer} original={deferred} />
      {deferred ? <p>{t('currency')} · {deferred.currency}</p> : <CurrencyField />}
    </CommandForm> : <p>{t('denied')}</p>}
  </PayrollPage>
  if (canAdd && !employers.length && !periods.length) return <PayrollPage title={t('payroll')} back="/finance"><EmployerDoorway /></PayrollPage>
  return <PayrollPage title={t('payroll')} back="/finance" actions={canAdd ? [{ id: 'new', label: t('startRun'),
    primary: true, priority: 1, onSelect: () => { void open(runPath('new')) } }] : []}>
    <PayrollTimeDoorway />
    <TabBar ariaLabel={t('payroll')} items={tabs.map(value => ({ value, label: t(value),
      count: value === 'attention' && attention.length ? attention.length : undefined }))} value={tab} onChange={select} />
    {tab === 'attention' ? <><DataTable viewportClassName="finance-table" label={t('attention')} expandable={false}
      stackBelowSm rows={attention} rowKey={item => item.path} rowActionLabel={item => item.title + ' · ' + item.status}
      onRowClick={item => { if (session.canUse()) void open(item.path) }} columns={[
        { key: 'item', header: t('attention'), render: item => item.title },
        { key: 'needed', header: t('status'), render: item => item.status },
      ]} empty={<p>{t('noAttention')}</p>} />
      <StaffPayrollDetails session={session} embedded /></>
      : <DataTable viewportClassName="finance-table" label={t('runs')} expandable={false} stackBelowSm rows={periods} rowKey={p => p.id}
        rowActionLabel={periodName} onRowClick={p => { void open(runPath(p.id)) }} columns={[
          { key: 'period', header: t('periodColumn'), render: p => <span className="tabular-nums">{periodName(p)}</span> },
          { key: 'pay', header: t('paydayColumn'), render: p => <time className="tabular-nums" dateTime={p.payOn}>{date(p.payOn)}</time> },
          { key: 'state', header: t('status'), render: p => t(p.status) },
          ...(singleEmployer ? [] : [{ key: 'employer', header: t('employer'), render: (p: PayrollPeriod) =>
            employers.find(e => e.id === p.employerId)?.legalName ?? '—' }]),
        ]} empty={<p>{t('noRuns')}</p>} />}
  </PayrollPage>
}

export function RunReview({ session, run, correct }: { session: PayrollSession;
  run: PayrollDetail; correct?: boolean }) {
  const { t } = usePayrollCopy()
  const { t: finance } = useTranslation('finance')
  const date = useDateLabel()
  const open = useOpenRoute()
  const [review, setReview] = useState<{ action: 'approve' | 'finalize'; version: number } | null>(null)
  const { allowedCommands } = session.home
  const [choice, setChoice] = useState<ParticipationChoice | null>(null)
  const route = runPath(run.id)
  // An import takes no business and writes to the default one, so it is offered only on those books.
  const { bookIsDefault: canImport } = useActiveFinanceEntity()
  const title = [run.correctsPeriodId && t('correction'), date(run.startOn), '–', date(run.endOn)].filter(Boolean).join(' ')
  const original = usePayrollRun(run.correctsPeriodId ?? undefined, run.status === 'draft' && !!run.correctsPeriodId)
  const reviewTabs = ['people', 'changes', 'totals', 'payments', 'history'] as const
  const [tab, select] = useTabParam('tab', reviewTabs, 'people')
  const correctable = run.status === 'finalized' && !run.correctsPeriodId && allowedCommands.includes('correct')
  const eligible = run.status === 'draft' && run.canApprove && allowedCommands.includes('approve') ? 'approve'
    : run.status === 'approved' && allowedCommands.includes('finalize') ? 'finalize' : null
  const entered = new Map(run.entries.map(entry => [entry.employeeId, entry]))
  const rows = run.entries.map(entry => ({ id: entry.employeeId, number: payrollPersonLabel(entry), entry }))
  const outstanding = new Map(run.outstandingPeople.map(p => [p.employeeId, p]))
  const excluded = new Map(run.excludedPeople.map(p => [p.employeeId, p]))
  const originalPeople = original.data && original.canUse() ? original.data.entries
    .filter(e => !entered.has(e.employeeId))
    .map(entry => ({ id: entry.employeeId, number: payrollPersonLabel(entry), entry: undefined })) : []
  const allRows = [...rows, ...originalPeople,
    ...[...run.outstandingPeople, ...run.excludedPeople].map(p => ({ id: p.employeeId,
    number: payrollPersonLabel(p), entry: undefined }))]
  const reservedPeople = new Set(run.overlappingPay?.filter(p => p.reserved).map(p => p.employeeId))
  const overlapPeople = new Set(run.overlappingPay?.map(p => p.employeeId))
  const changes = run.differences.length + run.participationHistory.length
  const missingAmount = <><span aria-hidden="true">—</span><span className="sr-only">{t('unknown')}</span></>
  if (correct) return <PayrollPage back={route} title={t('correctRun')}>
    {correctable ? <CommandForm session={session} submit={t('createCorrection')} make={form => ({
      action: 'correct', periodId: run.id, version: run.version, reason: stringField(form, 'reason'),
    })} saved={id => { void open(runPath(id)) }}>
      <p>{title}</p><p>{t('correctionHelp')}</p>
      <Field label={t('reason')}><input className={control} name="reason" required maxLength={250} /></Field>
    </CommandForm> : <p>{t('denied')}</p>}
  </PayrollPage>
  return <PayrollPage back={payrollPath} title={title} actions={[
    ...(eligible ? [{ id: eligible, label: t(eligible), priority: 1, primary: true,
      onSelect: () => setReview({ action: eligible, version: run.version }) }] : []),
    ...(correctable ? [{ id: 'correct', label: t('correctRun'), priority: 2, onSelect: () => { void open(route + '/correct') } }] : []),
    ...(canImport && run.status === 'draft' && allowedCommands.includes('entry') ? [{ id: 'import', label: t('import'), priority: 2,
      onSelect: () => { void open(route + '/import') } }] : []),
  ]}>
    {run.outsideDepartmentCount > 0 && <p>{t('outsideDepartments', { count: run.outsideDepartmentCount })}</p>}
    <p>{t(run.status)} · {t('payOn')} {date(run.payOn)} · {t('version', { version: run.version })}</p>
    {session.home.canExportPapers && run.status === 'finalized' &&
      <PayrollWorkingPapers selection={{ runId: run.id }} canUse={session.canUse} onSaved={session.refresh} />}
    {!session.home.canExportPapers && run.status === 'finalized' && <p>{finance('cashReports.payrollPermission')}</p>}
    {session.home.canExportPapers && run.status !== 'finalized' && <p>{finance('cashReports.payrollPending')}</p>}
    {run.taxPayOn && run.taxPayOn !== run.payOn && <p>{t('taxPayOn')} · {date(run.taxPayOn)}</p>}
    {run.correctsPeriodId && <div><p>{run.reason}</p><button className="admin-button admin-button-secondary"
      onClick={() => { void open(runPath(run.correctsPeriodId!)) }}>{t('openOriginal')}</button></div>}
    {!!run.staleTermEmployeeIds?.length && <p role="status">{t('staleRunTermsHelp')}</p>}
    <RunGuidance run={run} commands={allowedCommands}
      needsPreparation={run.outstandingPeople.length > 0 || !!run.staleTermEmployeeIds?.length} />
    {run.excludedPeople.length > 0 && <p>{t('runPeopleCount', { count: allRows.length })} · {t('leftOutCount', { count: run.excludedPeople.length })}</p>}
    {run.status === 'finalized' && tab !== 'payments' && <div className="flex flex-wrap items-center gap-2">
      <RunPaymentSummary run={run} />
      <button type="button" className="admin-button admin-button-secondary" onClick={() => select('payments')}>{t('payments')}</button>
    </div>}
    {run.outstandingPeople.length > 0 && <p role="status">{t('outstanding', { count: run.outstandingPeople.length })}</p>}
    {review && (review.action !== eligible || run.version !== review.version ? <p role="alert">{t('changed')}</p> :
      <CommandForm session={session} submit={t(review.action)} make={() => ({ ...review, periodId: run.id })}
        saved={() => { setReview(null); session.refresh() }}>
        <p>{t(review.action === 'approve' ? 'confirmApprove' : 'confirmFinish')}</p>
        <button type="button" className="admin-button admin-button-secondary" onClick={() => setReview(null)}>{t('cancel')}</button>
      </CommandForm>)}
    <TabBar ariaLabel={t('period')} items={reviewTabs.map(value => ({ value, label: t(value),
      count: value === 'changes' && changes ? changes : undefined,
    }))} value={tab} onChange={select} />
    {tab === 'changes' && <>{(run.differences.length > 0 || !run.participationHistory.length) && <RunDifferences run={run} />}
      <ParticipationHistory run={run} /></>}
    {tab === 'history' && <>
      {run.paperDownloads?.map(item => <p key={item.id}>{finance('cashReports.payrollDownloaded', {
        date: new Date(item.at).toLocaleString(),
      })}</p>)}
      <ParticipationHistory run={run} />
      <RunPaymentHistory run={run} />
      {allowedCommands.includes('entry') ? canImport
        && <><PayrollImportHistory runId={run.id} /><PayrollImportHistory runId={run.id} hours /></>
        : !run.paperDownloads?.length && !run.participationHistory.length && <p>{t('denied')}</p>}
    </>}
    {tab === 'totals' && <RunTotals run={run} />}
    {tab === 'payments' && <RunPayments run={run} session={session} />}
    {tab === 'people' && <>
    {choice && <ParticipationForm session={session} choice={choice} run={run} close={() => setChoice(null)} />}
    <DataTable stackBelowSm viewportClassName="finance-table" expandable={false} label={t('peopleInRun')} rows={allRows} rowKey={p => p.id}
      rowActionLabel={p => p.number}
      onRowClick={p => { void open(route + '/people/' + encodeURIComponent(p.id)) }} columns={[
        { key: 'person', header: t('people'), render: p => p.number },
        { key: 'gross', align: 'right', header: t('gross'), render: p =>
          p.entry ? <Money amount={p.entry.gross} currency={run.currency} /> : missingAmount },
        { key: 'net', align: 'right', header: t('net'), render: p =>
          p.entry ? <Money amount={p.entry.net} currency={run.currency} /> : missingAmount },
        { key: 'state', header: t('status'), render: p => {
          if (run.staleTermEmployeeIds?.includes(p.id)) return <Pill size="sm" tone="warning">{t('staleRunTerms')}</Pill>
          const state = p.entry ? t(p.entry.source.kind === 'calculated' ? 'calculated' : 'entered') : null
          if (run.correctsPeriodId) return state ?? t('noAdjustment')
          const person = p.entry ?? outstanding.get(p.id) ?? excluded.get(p.id)
          const wasExcluded = excluded.has(p.id)
          return <div className="flex flex-wrap items-center gap-2">
            {state ?? (wasExcluded ? t('excluded') : <Pill size="sm" tone="warning">
              {t(reservedPeople.has(p.id) ? 'payLater' : overlapPeople.has(p.id) ? 'overlapAmounts' : 'needsDetails')}
            </Pill>)}
            {person && run.status === 'draft' && allowedCommands.includes('participation') && <button type="button" className="admin-button admin-button-secondary"
              onClick={event => {
                event.stopPropagation()
                setChoice({ ...person, excluded: !wasExcluded, version: run.version, removesAmounts: !!p.entry })
              }}>
              {t(wasExcluded ? 'includePerson' : 'excludePerson')}
            </button>}
          </div>
        } },
      ]} empty={<p>{t('noEntries')}</p>} />
    </>}
  </PayrollPage>
}
