import { useRef, useState, type ReactNode } from 'react'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { payrollError, runPath, usePayrollDatedTermsImpact, usePayrollTermImpact,
  usePayrollWriter } from '../../../../facades/finance-payroll/api'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { FinanceInput } from '../FinanceDateInput'
import { button, CommandForm, control, CurrencyField, type Employee, Field, Money, PayrollReadState,
  type PayrollSession, stringField, useDateLabel, usePayrollCopy } from './shared'

type Term = Employee['terms'][number]
export type TermsMode = 'dated' | 'terms'

export function TermsHistory({ person, session, mode, choose, reviewed, review }: {
  person: Employee; session: PayrollSession; mode: TermsMode | null; choose: (mode: TermsMode | null) => void
  reviewed?: Term; review: (id: string | null) => void
}) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const canReadRuns = session.home.runsVisible
  return <>
    {mode && <TermsEditor key={mode} person={person} session={session}
      mode={mode === 'terms' && !person.terms.length ? 'dated' : mode} choose={choose}
      saved={id => { review(id); session.refresh() }} />}
    {reviewed && <Section title={t(reviewed.replacesTermId ? 'termsFixed' : 'termsSaved')}>
      <button type="button" className={button} onClick={() => review(null)}>{t('dismissTermsReview')}</button>
      {reviewed.replacesTermId && canReadRuns && <TermImpact employeeId={person.id} termId={reviewed.id}
        key={reviewed.id} session={session} canPrepare={!reviewed.superseded} />}
    </Section>}
    <Section title={t('termsHistory')}>
      <DataTable stackBelowSm viewportClassName="finance-table" label={t('termsHistory')} expandable={false} rows={person.terms} rowKey={term => term.id} columns={[
        { key: 'from', header: t('from'), render: term => date(term.effectiveOn) },
        { key: 'job', header: t('jobTitle'), render: term => term.jobTitle },
        { key: 'department', header: t('department'), render: term => term.departmentName ?? t('unassigned') },
        { key: 'amount', align: 'right', header: t('basePay'), render: term => <Money amount={term.basePay} currency={term.currency} /> },
        { key: 'frequency', header: t('frequency'), render: term => t(term.frequency) },
        { key: 'country', header: t('country'), render: term => term.country },
        { key: 'record', header: t('termsRecord'), render: term => <div className="grid gap-1">
          {term.superseded ? t('termsReplaced') : t(term.replacesTermId ? 'termsCorrected' : 'termsInEffect')}
          {term.reason && <span>{term.reason}</span>}
          {!!term.replacesTermId && canReadRuns && <button className={button} type="button"
            onClick={() => review(term.id)}>{t('termsReviewRuns')}</button>}
        </div> },
      ]} empty={<p>{t('needsTerms')}</p>} />
    </Section>
  </>
}

function TermsEditor({ person, session, mode, choose, saved }: { person: Employee; session: PayrollSession;
  mode: TermsMode; choose: (mode: TermsMode | null) => void; saved: (id: string) => void }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const active = person.terms.filter(term => !term.superseded)
  const [termId, setTermId] = useState(active[0]?.id ?? '')
  const correction = mode === 'terms'
  const [effectiveOn, setEffectiveOn] = useState(correction ? active[0]?.effectiveOn ?? '' : '')
  const basis = correction
    ? active.find(term => term.id === termId) : active.find(term => term.effectiveOn <= effectiveOn)
  const before = correction && basis ? active.find(term => term.effectiveOn < basis.effectiveOn) : undefined
  const after = correction && basis ? active.filter(term => term.effectiveOn > basis.effectiveOn).at(-1) : undefined
  const outside = !!(before && effectiveOn <= before.effectiveOn || after && effectiveOn >= after.effectiveOn)
  const duplicate = !correction && basis?.effectiveOn === effectiveOn
  const employer = session.home.employers.find(e => e.id === person.employerId)
  const showDatedImpact = session.home.runsVisible && !correction && !!effectiveOn && !duplicate
  const datedImpact = usePayrollDatedTermsImpact(person.id, effectiveOn, showDatedImpact)
  const showCorrectionImpact = correction && session.home.runsVisible && !!effectiveOn && !outside
  const correctionImpact = usePayrollTermImpact(person.id, basis?.id, showCorrectionImpact, effectiveOn)
  const locked = showDatedImpact && datedImpact.data?.periods.some(p => p.status !== 'draft')
  const previewPending = (showDatedImpact && !datedImpact.data) || (showCorrectionImpact && !correctionImpact.data)
  const awaitingFinish = showCorrectionImpact && correctionImpact.data?.periods.some(p => p.status === 'approved')
  const canSave = effectiveOn && !outside && !duplicate && !locked && !previewPending && !awaitingFinish &&
    (!correction || basis)
  return <Section title={t('whatHappened')}>
    <div className="grid max-w-2xl gap-4">
      {!!active.length && <Field label={t('termsChangeType')}>
        <select value={mode} onChange={e => choose(e.target.value === 'terms' ? 'terms' : 'dated')} className={control}>
          <option value="dated">{t('termsDated')}</option>
          <option value="terms">{t('termsFix')}</option>
        </select>
      </Field>}
      {correction ? <Field label={t('termToFix')}>
        <select className={control} value={termId} onChange={event => {
          setTermId(event.target.value)
          setEffectiveOn(active.find(term => term.id === event.target.value)?.effectiveOn ?? '')
        }}>
          {active.map(term => <option key={term.id} value={term.id}>
            {date(term.effectiveOn)} · {term.jobTitle}
          </option>)}
        </select>
      </Field> : null}
      <Field label={t('from')}><FinanceInput value={effectiveOn} required type="date" name="from"
        onChange={event => setEffectiveOn(event.target.value)} /></Field>
      {outside && <p role="status">{t('termsBoundary')}</p>}
      {duplicate && <p role="status">{t('termsDateInUse')}</p>}
      {showDatedImpact && (datedImpact.data?.periods.length ? <div role="status">
        <p>{t(locked ? 'termsDatedLocked' : 'termsDatedDrafts')}</p>
        <ul>{datedImpact.data.periods.map(p => <li key={p.id}>
          {date(p.startOn)} – {date(p.endOn)} · {t(p.status)}
        </li>)}</ul>
      </div> : !datedImpact.data && <PayrollReadState error={datedImpact.error}
        retry={() => { void datedImpact.refetch() }} />)}
      {awaitingFinish && <p role="status">{t('termsAwaitFinish')}</p>}
      {showCorrectionImpact && (correctionImpact.data
        ? <TermImpactRows periods={correctionImpact.data.periods} />
        : <PayrollReadState error={correctionImpact.error} retry={() => { void correctionImpact.refetch() }} />)}
      {canSave && <CommandForm key={basis?.id} session={session}
        submit={t(correction ? 'termsSaveRecord' : 'saveTerms')} saved={saved}
        make={form => ({ action: 'terms', employeeId: person.id, jobTitle: stringField(form, 'title'),
          effectiveOn,
          country: correction ? basis!.country : employer?.country ?? stringField(form, 'country').toUpperCase(),
          departmentId: employer ? stringField(form, 'department') || null : undefined,
          currency: correction ? basis!.currency : PayrollCurrencySchema.parse(stringField(form, 'currency')),
          frequency: stringField(form, 'frequency') === 'weekly' ? 'weekly' : 'monthly',
          basePay: stringField(form, 'amount'), reason: stringField(form, 'changeReason'),
          ...(correction && { replacesTermId: basis!.id }) })}>
        <TermsFields basis={basis} employer={employer} correction={correction} />
      </CommandForm>}
      <div><button type="button" className={button} onClick={() => choose(null)}>{t('cancel')}</button></div>
    </div>
  </Section>
}

function TermsFields({ basis, employer, correction }: {
  basis?: Term; employer?: PayrollSession['home']['employers'][number]; correction: boolean
}) {
  const { t } = usePayrollCopy()
  return <>
    <Field label={t('jobTitle')}><input className={control} required name="title" maxLength={150} defaultValue={basis?.jobTitle} /></Field>
    <Field label={t('countryCode')}><input className={control} required name="country" pattern="[a-zA-Z]{2}"
      maxLength={2} readOnly={correction || !!employer}
      defaultValue={correction ? basis?.country : employer?.country ?? basis?.country} /></Field>
    {employer && <Field label={t('department')}><select name="department" className={control} defaultValue={basis?.departmentId ?? ''}>
      <option value="">{t('unassigned')}</option>
      {basis?.departmentId && !employer.departments.some(d => d.id === basis.departmentId) &&
        <option value={basis.departmentId}>{basis.departmentName}</option>}
      {employer.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></Field>}
    {correction ? <Field label={t('currency')}><span>{basis?.currency}</span></Field> : <CurrencyField value={basis?.currency} />}
    <Field label={t('frequency')}><select className={control} name="frequency" required defaultValue={basis?.frequency ?? ''}>
      <option value="">{t('choose')}</option>{(['weekly', 'monthly'] as const).map(f => <option key={f} value={f}>{t(f)}</option>)}
    </select></Field>
    <Field label={t('basePay')}><input className={control} required name="amount" inputMode="decimal" defaultValue={basis?.basePay} /></Field>
    <Field label={t('termsReason')}><input className={control} required name="changeReason" maxLength={250} /></Field>
  </>
}

function TermImpact({ employeeId, termId, session, canPrepare = false }: {
  employeeId: string; termId: string; session: PayrollSession; canPrepare?: boolean
}) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const impact = usePayrollTermImpact(employeeId, termId, true)
  const write = usePayrollWriter()
  const busy = useRef(false)
  const [preparing, setPreparing] = useState(false)
  const [failure, setFailure] = useState('')
  if (!impact.data) return <PayrollReadState error={impact.error} retry={() => { void impact.refetch() }} />
  const prepare = canPrepare && session.home.allowedCommands.includes('prepareTermCorrection')
  const canUse = () => session.canUse() && impact.canUse()
  const eligible = impact.data.periods.filter(p => p.status === 'finalized' && !p.correctionId)
  const command = (period: ImpactPeriod) => ({ action: 'prepareTermCorrection' as const, employeeId,
    termId, periodId: period.id, version: period.version })
  const prepareAll = async () => {
    if (busy.current || !canUse()) return
    busy.current = true
    setPreparing(true)
    setFailure('')
    try {
      for (const period of eligible) {
        if (!canUse()) break
        await write(command(period), canUse)
      }
    } catch (error) {
      setFailure(payrollError(error))
    } finally {
      busy.current = false
      setPreparing(false)
      if (session.canUse()) void impact.refetch()
    }
  }
  return <>
    {prepare && eligible.length > 1 &&
      <button className={button} type="button" disabled={preparing} onClick={() => { void prepareAll() }}>
        {t('prepareAllTermCorrections')}
      </button>}
    {failure && <p role="alert">{t(failure)}</p>}
    <TermImpactRows periods={impact.data.periods} actions={period => period.correctionId
      ? <button type="button" className={button} onClick={() => { void open(runPath(period.correctionId!)) }}>
          {t('openTermCorrection')}
        </button>
      : prepare && !preparing && period.status === 'finalized' &&
        <CommandForm session={{ ...session, canUse }} submit={t('prepareTermCorrection')} make={() => command(period)}
          saved={id => { void impact.refetch(); session.refresh(); void open(runPath(id)) }} />} />
  </>
}

type ImpactPeriod = NonNullable<ReturnType<typeof usePayrollTermImpact>['data']>['periods'][number]
function TermImpactRows({ periods, actions }: {
  periods: ImpactPeriod[]; actions?: (period: ImpactPeriod) => ReactNode
}) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const date = useDateLabel()
  if (!periods.length) return <p>{t('noLockedTermsRuns')}</p>
  return <div className="grid gap-3">
    <p>{t('termsLockedRuns')}</p>
    <ul className="grid gap-3">
      {periods.map(period => <li key={period.id} className="grid justify-items-start gap-2 border-b border-[var(--sep)] pb-3">
        <p>{date(period.startOn)} – {date(period.endOn)} · {t(period.status)}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => { void open(runPath(period.id)) }}>{t('reviewTermsRun')}</button>
          {actions?.(period)}
        </div>
      </li>)}
    </ul>
  </div>
}
