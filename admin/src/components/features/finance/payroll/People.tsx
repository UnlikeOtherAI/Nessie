import { Section } from '../../../shared/PageBody'
import { PayrollTimeDoorway } from '../payroll-time/PayrollTimePage'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useFinancePageActions } from '../useFinancePageActions'
import { FinanceMobileDisclosure } from '../FinanceMobileDisclosure'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { payrollPath, personPath } from '../../../../facades/finance-payroll/api'
import { TabBar } from '../../../primitives/TabBar'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { useFullTeamRoster } from '../../../../facades/users/team-members'
import { payrollPersonLabel } from '../../../../facades/finance-payroll/person-label'
import { PayrollMemberPicker } from './PayrollMemberPicker'
import { StaffPayrollDetails } from './StaffPayrollDetails'
import { CountryFacts } from './CountryFacts'
import { TermsHistory, type TermsMode } from './Terms'
import { CommandForm, control, EmployerDoorway, EmployerField,
  type Employee, Field, PayrollPage, type PayrollSession,
  stringField, usePayrollCopy } from './shared'

const tabs = ['contract', 'tax'] as const
export function PayrollPeople({ session, person, adding = false }: { session: PayrollSession;
  person?: Employee; adding?: boolean }) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const [search, setSearch] = useState('')
  const [tab, select, , updateSearch] = useTabParam('tab', tabs, 'contract', { clears: ['change', 'reviewTerm'] })
  const [searchParams] = useSearchParams()
  const mode = searchParams.get('change')
  const reviewTerm = searchParams.get('reviewTerm')
  const choose = (next: TermsMode | null) => updateSearch(params => {
    if (next) {
      params.set('change', next)
      params.delete('reviewTerm')
    } else params.delete('change')
  })
  const review = (id: string | null) => updateSearch(params => {
    params.delete('change')
    if (id) params.set('reviewTerm', id)
    else params.delete('reviewTerm')
  })
  const list = payrollPath + '/people'
  const canAdd = session.home.allowedCommands.includes('employee')
  const roster = useFullTeamRoster(session.home.teamId, 'ACTIVE', !!person?.uoaSubject)
  const names = new Map(roster.data?.map(member => [member.uoaSub, member.displayName || member.email]))
  const [recipient, setRecipient] = useState<string | null>(null)
  // An import takes no business and writes to the default one, so it is offered only on those books.
  const { bookIsDefault: canImport } = useActiveFinanceEntity()
  const peopleActions = useFinancePageActions(canAdd ? [
    { id: 'add', priority: 1, primary: true, label: t('addPerson'), onSelect: () => { void open(list + '/new') } },
    ...(canImport ? [{ id: 'import', label: t('importPeople'), priority: 2,
      onSelect: () => { void open(list + '/import') } }] : []),
  ] : [])
  if (adding) return <PayrollPage title={t('addPerson')} back={list}>
    {canAdd && !session.home.employers.length ? <EmployerDoorway /> : canAdd ? <CommandForm session={session} submit={t('addPerson')}
      make={form => ({ action: 'employee', employerId: stringField(form, 'employerId'), employeeNumber: stringField(form, 'number'),
        payslipName: stringField(form, 'payslipName'), ...(recipient && { uoaSubject: recipient }) })}
      saved={id => { void open(personPath(id)) }}>
      <EmployerField employers={session.home.employers} />
      <Field label={t('payNumber')}><input className={control} required maxLength={64} name="number" /></Field>
      <Field label={t('payslipName')}><input className={control} name="payslipName" required maxLength={160} /></Field>
      <PayrollMemberPicker teamId={session.home.teamId} value={recipient} onChange={setRecipient} />
    </CommandForm> : <p>{t('denied')}</p>}
  </PayrollPage>
  const displayName = (employee: Employee) => employee.uoaSubject ? names.get(employee.uoaSubject) : undefined
  const needle = search.trim().toLocaleLowerCase()
  const people = session.home.employees.filter(p => [p.employeeNumber, p.payslipName]
    .some(value => value?.toLocaleLowerCase().includes(needle)))
  const singleEmployer = people.length > 0 && session.home.employers.some(e => people.every(p => p.employerId === e.id))
  if (!person) return <PayrollPage title={t('people')} back="/finance" actions={peopleActions}>
    <StaffPayrollDetails session={session} />
    <FinanceMobileDisclosure label={t('searchNumber')} detail={search.trim()}>
      <Field label={t('searchNumber')}><input className={control} value={search}
        onChange={e => setSearch(e.target.value)} type="search" /></Field>
    </FinanceMobileDisclosure>
    <DataTable label={t('people')} expandable={false} rows={people} stackBelowSm viewportClassName="finance-table"
      rowActionLabel={payrollPersonLabel}
      rowKey={p => p.id} onRowClick={p => { void open(personPath(p.id)) }} columns={[
        { key: 'number', header: t('personAndNumber'), render: p => payrollPersonLabel(p) },
        { key: 'contract', header: t('jobTitle'), render: p => p.terms.find(term => !term.superseded)?.jobTitle ??
          <Pill size="sm" tone="warning">{t('needsDetails')}</Pill> },
        ...(singleEmployer ? [] : [{ key: 'employer', header: t('employer'), render: (p: Employee) =>
          session.home.employers.find(e => e.id === p.employerId)?.legalName ?? '—' }]),
      ]} empty={<p>{t(search ? 'noMatches' : 'noPeople')}</p>} />
  </PayrollPage>
  const edit = session.home.allowedCommands.includes('terms')
  const actions = edit && tab === 'contract' && mode !== 'dated' && mode !== 'terms' ? [
    { id: 'terms', label: t('changeTerms'), priority: 1, onSelect: () => choose('dated') },
    ...(person.terms.length ? [{ id: 'fix-terms', label: t('termsFix'), priority: 2, onSelect: () => choose('terms') }] : []),
  ] : []
  return <PayrollPage title={payrollPersonLabel(person)} back={list} actions={actions}>
    <StaffPayrollDetails key={person.id} session={session} person={person} />
    <TabBar ariaLabel={t('people')} items={tabs.map(value => ({ value, label: t(value) }))} value={tab} onChange={select} />
    {tab === 'tax' ? <CountryFacts person={person} session={session} /> : <>
      <PersonName key={person.id + ':' + (person.payslipName ?? '')} person={person} session={session} />
      <PersonMember key={person.id + ':' + (person.uoaSubject ?? '')} person={person}
        session={session} name={displayName(person)} />
      <PayrollTimeDoorway employeeId={person.id} />
      <TermsHistory key={person.id} person={person} session={session}
        mode={edit && (mode === 'dated' || mode === 'terms') ? mode : null} choose={choose}
        reviewed={person.terms.find(term => term.id === reviewTerm)} review={review} />
    </>}
  </PayrollPage>
}

function PersonName({ person, session }: { person: Employee; session: PayrollSession }) {
  const { t } = usePayrollCopy()
  const [editing, setEditing] = useState(false)
  const current = person.payslipName ?? null
  const [name, setName] = useState(current ?? '')
  return <Section title={t('payslipName')}>
    {editing ? <CommandForm session={session} submit={t('saveDetails')} submitDisabled={!name.trim() || name.trim() === current}
      make={form => ({ action: 'payslipName', employeeId: person.id, expectedName: current,
        payslipName: name.trim(), ...(current && { reason: stringField(form, 'reason') }) })}
      saved={() => { setEditing(false); session.refresh() }}>
      <Field label={t('payslipName')}><input className={control} value={name} required maxLength={160}
        onChange={event => setName(event.target.value)} /></Field>
      {current && <Field label={t('changeReason')}><input name="reason" required maxLength={250} className={control} /></Field>}
      <p className="text-sm text-[color:var(--tx2)]">{t('payslipNameHelp')}</p>
      <button type="button" className="admin-button admin-button-secondary justify-self-start" onClick={() => setEditing(false)}>{t('cancel')}</button>
    </CommandForm> : <div className="flex flex-wrap items-center gap-3">
      <span>{current || t('nameMissing')}</span>
      {session.home.allowedCommands.includes('payslipName') && <button type="button" className="admin-button admin-button-secondary"
        onClick={() => { setName(current ?? ''); setEditing(true) }}>{t('editPayslipName')}</button>}
    </div>}
  </Section>
}

function PersonMember({ person, session, name }: { person: Employee; session: PayrollSession; name?: string }) {
  const { t } = usePayrollCopy()
  const [editing, setEditing] = useState(false)
  const current = person.uoaSubject ?? null
  const [selected, setSelected] = useState(current)
  const canEdit = session.home.allowedCommands.includes('member')
  return <Section title={t('linkedMember')}>
    {editing && canEdit ? <CommandForm session={session} submit={t('saveDetails')} submitDisabled={selected === current}
      make={form => ({ action: 'member', employeeId: person.id, expectedSubject: current, uoaSubject: selected,
        ...(current && { reason: stringField(form, 'reason') }) })}
      saved={() => { setEditing(false); session.refresh() }}>
      <PayrollMemberPicker teamId={session.home.teamId} value={selected} onChange={setSelected} />
      {current && selected === current && <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={() => setSelected(null)}>{t('unlinkMember')}</button>}
      {current && selected !== current && <Field label={t('changeReason')}>
        <input name="reason" required maxLength={250} className={control} /></Field>}
      <p className="text-sm text-[color:var(--tx2)]">{t('memberSlipAccess')}</p>
      <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={() => setEditing(false)}>{t('cancel')}</button>
    </CommandForm> : <div className="flex flex-wrap items-center gap-3">
      <span>{current ? name || t('common:unknownUser') : t('noLinkedMember')}</span>
      {canEdit && <button type="button" className="admin-button admin-button-secondary"
        onClick={() => { setSelected(current); setEditing(true) }}>{t('changeMember')}</button>}
    </div>}
  </Section>
}
