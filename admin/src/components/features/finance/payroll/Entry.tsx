import { payrollPersonLabel } from '../../../../facades/finance-payroll/person-label'
import { ParticipationForm, type ParticipationChoice } from './RunParticipation'
import { useState } from 'react'
import type { PayrollDetail, PayrollEntry, PayrollLine, PayrollPayslip } from '@nessie/schemas/finance-payroll-records'
import type { PayrollCurrency } from '@nessie/schemas/finance-payroll-records'
import { payrollApi, payrollPath, personPath, runPath, usePayrollRun } from '../../../../facades/finance-payroll/api'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Section } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { Calculation } from './Calculation'
import { button, CommandForm, control, Field, Money, PayrollPage, type PayrollSession, stringField,
  useDateLabel, usePayrollCopy } from './shared'

const kinds = ['earning', 'deduction', 'employerLiability'] as const
export function PayLines({ entry, currency }: { entry: PayrollEntry; currency: PayrollCurrency }) {
  const { t } = usePayrollCopy()
  const group = (kind: PayrollLine['kind']) => {
    const lines = entry.lines.map((line, index) => ({ ...line, index })).filter(line => line.kind === kind)
    return lines.length ? <Section title={t(kind)}>
      <DataTable expandable={false} label={t(kind)} rows={lines} rowKey={l => String(l.index)} columns={[
        { key: 'item', header: t('item'), render: l => l.label },
        { key: 'amount', header: t('amount'), align: 'right', render: l => <Money amount={l.amount} currency={currency} /> },
        { key: 'source', header: t('source'), render: () => entry.sourceReference },
      ]} />
    </Section> : null
  }
  return <>
    {group('earning')}{group('deduction')}
    <Section title={t('net')}><strong className="text-2xl"><Money amount={entry.net} currency={currency} /></strong></Section>
    {group('employerLiability')}
    <p>{entry.source.kind === 'calculated' ? t('rules', { version: entry.source.rulesVersion }) : t('entered')}</p>
  </>
}

export function PersonRun({ run, workerId, session }: { run: PayrollDetail;
  workerId: string; session: PayrollSession }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const open = useOpenRoute()
  const [editing, setEditing] = useState(false)
  const entry = run.entries.find(e => e.employeeId === workerId)
  const person = session.home.employees.find(p => p.id === workerId && p.employerId === (run.employerId ?? null))
  const original = usePayrollRun(run.correctsPeriodId ?? undefined, !!run.correctsPeriodId && !entry)
  const prior = original.canUse() ? original.data?.entries.find(e => e.employeeId === workerId) : undefined
  const outstanding = run.outstandingPeople.find(p => p.employeeId === workerId)
  const excluded = run.excludedPeople.find(p => p.employeeId === workerId)
  const participant = entry ?? outstanding ?? excluded
  const display = participant ?? prior
  const number = display ? payrollPersonLabel(display) : undefined
  const [choice, setChoice] = useState<ParticipationChoice | null>(null)
  const overlaps = run.overlappingPay?.filter(p => p.employeeId === workerId) ?? []
  const editable = session.home.allowedCommands.includes('entry') && run.status === 'draft'
    && !excluded && !overlaps.length
  const openFollowUp = session.home.periods.find(p => !p.correctsPeriodId && p.status !== 'finalized'
    && p.employerId === run.employerId && p.startOn === run.startOn && p.endOn === run.endOn
    && p.currency === run.currency)
  const deferred = session.home.deferredPeople?.some(p => p.periodId === run.id && p.employeeId === workerId)
  return <PayrollPage back={runPath(run.id)} title={number ?? t('peopleInRun')} actions={[
    ...(editable && number && !editing ? [{ id: 'manual', priority: 1, label: t('enterAmounts'), onSelect: () => setEditing(true) }] : []),
    ...(participant && !run.correctsPeriodId && run.status === 'draft' && session.home.allowedCommands.includes('participation')
      ? [{ id: 'participation', priority: 2, label: t(excluded ? 'includePerson' : 'excludePerson'),
        onSelect: () => setChoice({ ...participant, version: run.version, excluded: !excluded,
          removesAmounts: !!entry }) }] : []),
    ...(deferred ? [{ id: 'followup', priority: 1, primary: true, label: t(openFollowUp ? 'openFollowUp' : 'startSamePeriod'),
      onSelect: () => { void open(openFollowUp ? runPath(openFollowUp.id) : runPath('new') + '?' + new URLSearchParams({ from: run.id, person: workerId })) } }] : []),
  ]}>
    {choice && <ParticipationForm choice={choice} run={run} session={session} close={() => setChoice(null)} />}
    {!number ? <p>{t('notFound')}</p> : <>
      <p>{date(run.startOn)} – {date(run.endOn)} · {t(run.status)}</p>
      {prior && <Section title={t('openOriginal')}><PayLines entry={prior} currency={run.currency} /></Section>}
      {editing && editable ? <EntryForm run={run} entry={entry} employeeId={workerId} session={session}
        close={() => setEditing(false)} /> : <>
        {entry ? <PayLines entry={entry} currency={run.currency} /> : overlaps.length ? <>
          <p>{t('overlapReview')}</p>
          {overlaps.map(other => <button key={other.periodId} className={button}
            onClick={() => { void open(runPath(other.periodId) + '/people/' + encodeURIComponent(workerId)) }}>
            {date(other.startOn)} – {date(other.endOn)}
          </button>)}
        </> : <p>{t(excluded ? 'excluded' : 'needsAmounts')}</p>}
        {editable && !run.correctsPeriodId && <Calculation run={run} workerId={workerId} session={session} />}
      </>}
      {person && <button className={button} onClick={() => { void open(personPath(workerId) + '?tab=tax') }}>{t('tax')}</button>}
      {entry && run.status === 'finalized' && <button className={button}
        onClick={() => { void open(payrollPath + '/payslips/' + encodeURIComponent(entry.id)) }}>{t('openSlip')}</button>}
    </>}
  </PayrollPage>
}

function EntryForm({ run, employeeId, entry, session, close }: { run: PayrollDetail;
  employeeId: string; entry?: PayrollEntry
  session: PayrollSession; close: () => void }) {
  const { t } = usePayrollCopy()
  const [version] = useState(run.version)
  const blank = (): PayrollLine => ({ kind: 'earning', label: '', amount: '' })
  const [lines, setLines] = useState(() => (entry?.lines ?? [blank()])
    .map(line => ({ line, key: crypto.randomUUID() })))
  const change = (key: string, patch: Partial<PayrollLine>) => setLines(old =>
    old.map(row => row.key === key ? { ...row, line: { ...row.line, ...patch } } : row))
  return <CommandForm session={session} submit={t('saveAmounts')} saved={() => { close(); session.refresh() }}
    make={form => ({ action: 'entry', periodId: run.id, version, employeeId, lines: lines.map(row => row.line),
      sourceReference: stringField(form, 'source') })}>
    <p>{t(run.correctsPeriodId ? 'adjustmentHelp' : 'manualHelp')}</p>
    {lines.map(({ line, key }) => <fieldset key={key} className="grid gap-2 border-b border-[var(--sep)] pb-4">
      <legend>{t('item')}</legend>
      <Field label={t('kind')}><select className={control} value={line.kind}
        onChange={e => change(key, { kind: e.target.value as PayrollLine['kind'] })}>
        {kinds.map(k => <option key={k} value={k}>{t(k)}</option>)}</select></Field>
      <Field label={t('item')}><input className={control} required maxLength={160} value={line.label}
        onChange={e => change(key, { label: e.target.value })} /></Field>
      <Field label={t('amount') + ' (' + run.currency + ')'}><input className={control} required inputMode="decimal"
        value={line.amount} onChange={e => change(key, { amount: e.target.value })} /></Field>
      {lines.length > 1 && <button className={button} type="button"
        onClick={() => setLines(old => old.filter(row => row.key !== key))}>{t('remove')}</button>}
    </fieldset>)}
    <button className={button} type="button" disabled={lines.length >= 128}
      onClick={() => setLines(old => [...old, { key: crypto.randomUUID(), line: blank() }])}>{t('addLine')}</button>
    {run.regularItems.length > 0 && <Field label={t('regularItem')}>
      <select className={control} value="" disabled={lines.length >= 128} onChange={event => {
        const item = run.regularItems[Number(event.target.value)]
        if (!item || event.target.value === '') return
        const row = { key: crypto.randomUUID(), line: { kind: item.kind, label: item.name, amount: '' } }
        setLines(old => old.length === 1 && !old[0]!.line.label && !old[0]!.line.amount ? [row] : [...old, row])
      }}>
        <option value="">{t('choose')}</option>{run.regularItems.map((item, i) =>
          <option key={i} value={i}>{item.name} · {t(item.kind)}</option>)}
      </select>
    </Field>}
    <Field label={t('source')}><input className={control} required maxLength={250} name="source"
      defaultValue={entry?.source.kind === 'staff_entered' ? entry.sourceReference : ''} /></Field>
    {version !== run.version && <p role="alert">{t('changed')}</p>}
    <button className={button} type="button" onClick={close}>{t('cancel')}</button>
  </CommandForm>
}

export function Payslip({ slip, session }: { slip: PayrollPayslip; session: PayrollSession }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const token = useOptionalAuthSession()?.token
  const [download, setDownload] = useState<'idle' | 'pending' | 'failed'>('idle')
  const save = async () => {
    if (!token || !session.canUse() || download === 'pending') return
    setDownload('pending')
    try {
      await downloadAuthedPath(payrollApi + '/payslips/' + encodeURIComponent(slip.entry.id) + '/download',
        'payslip-' + slip.period.endOn + '.txt', token)
      setDownload('idle')
    } catch { setDownload('failed') }
  }
  return <PayrollPage title={t('payslip') + ' · ' + date(slip.period.endOn)} back={runPath(slip.period.id)}
    actions={session.home.actions.includes('export') ? [{ id: 'download', label: t('download'),
      disabled: download === 'pending', priority: 1, onSelect: () => { void save() } }] : []}>
    <p>{t('personNumber', { number: slip.employeeNumber })} · {slip.term.jobTitle}</p>
    <p>{date(slip.period.startOn)} – {date(slip.period.endOn)} · {t('payOn')} {date(slip.period.payOn)}</p>
    {download === 'failed' && <p role="alert">{t('downloadFailed')}</p>}
    <PayLines entry={slip.entry} currency={slip.term.currency} />
  </PayrollPage>
}
