import { FinanceInput } from '../FinanceDateInput'
import { PayrollTimeDoorway } from '../payroll-time/PayrollTimePage'
import { useState } from 'react'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { payrollPath, personPath } from '../../../../facades/finance-payroll/api'
import { TabBar } from '../../../primitives/TabBar'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { useFullTeamRoster } from '../../../../facades/users/team-members'
import { payrollPersonLabel } from '../../../../facades/finance-payroll/person-label'
import { PayrollMemberPicker } from './PayrollMemberPicker'
import { StaffPayrollDetails } from './StaffPayrollDetails'
import { CountryFacts } from './CountryFacts'
import { CommandForm, control, CurrencyField, EmployerDoorway, EmployerField,
  type Employee, Field, Money, PayrollPage, type PayrollSession,
  stringField, useDateLabel, usePayrollCopy } from './shared'

const tabs = ['contract', 'tax'] as const
export function PayrollPeople({ session, person, adding = false }: { session: PayrollSession;
  person?: Employee; adding?: boolean }) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const [tab, select] = useTabParam('tab', tabs, 'contract')
  const date = useDateLabel()
  const list = payrollPath + '/people'
  const canAdd = session.home.allowedCommands.includes('employee')
  const roster = useFullTeamRoster(session.home.teamId, 'ACTIVE', !!person?.uoaSubject)
  const names = new Map(roster.data?.map(member => [member.uoaSub, member.displayName || member.email]))
  const [recipient, setRecipient] = useState<string | null>(null)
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
  const people = session.home.employees.filter(p => [p.employeeNumber, p.payslipName].some(value => value?.toLocaleLowerCase().includes(needle)))
  const singleEmployer = people.length > 0 && session.home.employers.some(e => people.every(p => p.employerId === e.id))
  if (!person) return <PayrollPage title={t('people')} back="/finance" actions={canAdd ? [{
    id: 'add', priority: 1, primary: true, label: t('addPerson'), onSelect: () => { void open(list + '/new') },
  }, { id: 'import', label: t('importPeople'), priority: 2, onSelect: () => { void open(list + '/import') } }] : []}>
    <StaffPayrollDetails session={session} />
    <Field label={t('searchNumber')}><input className={control} value={search}
      onChange={e => setSearch(e.target.value)} type="search" /></Field>
    <DataTable label={t('people')} expandable={false} rows={people}
      rowKey={p => p.id} onRowClick={p => { void open(personPath(p.id)) }} columns={[
        { key: 'number', header: t('personAndNumber'), render: p => payrollPersonLabel(p) },
        { key: 'contract', header: t('jobTitle'), render: p => p.terms[0]?.jobTitle ??
          <Pill size="sm" tone="warning">{t('needsDetails')}</Pill> },
        ...(singleEmployer ? [] : [{ key: 'employer', header: t('employer'), render: (p: Employee) =>
          session.home.employers.find(e => e.id === p.employerId)?.legalName ?? '—' }]),
      ]} empty={<p>{t(search ? 'noMatches' : 'noPeople')}</p>} />
  </PayrollPage>
  const edit = session.home.allowedCommands.includes('terms')
  return <PayrollPage title={payrollPersonLabel(person)} back={list} actions={edit && tab === 'contract' && !editing ? [{
    id: 'terms', label: t('changeTerms'), priority: 1, onSelect: () => setEditing(true),
  }] : []}>
    <StaffPayrollDetails key={person.id} session={session} person={person} />
    <TabBar ariaLabel={t('people')} items={tabs.map(value => ({ value, label: t(value) }))} value={tab} onChange={select} />
    {tab === 'tax' ? <CountryFacts person={person} session={session} /> : <>
      {editing && edit ? <TermsForm person={person} session={session} close={() => setEditing(false)} /> : null}
      <PersonName key={person.id + ':' + (person.payslipName ?? '')} person={person} session={session} />
      <PersonMember key={person.id + ':' + (person.uoaSubject ?? '')} person={person} session={session} name={displayName(person)} />
      <Section title={t('contract')}>
        <PayrollTimeDoorway employeeId={person.id} />
        <DataTable label={t('contract')} expandable={false} rows={person.terms} rowKey={term => term.id} columns={[
          { key: 'from', header: t('from'), render: term => date(term.effectiveOn) },
          { key: 'job', header: t('jobTitle'), render: term => term.jobTitle },
          { key: 'department', header: t('department'), render: term => term.departmentName ?? t('unassigned') },
          { key: 'amount', align: 'right', header: t('basePay'), render: term => <Money amount={term.basePay} currency={term.currency} /> },
          { key: 'frequency', header: t('frequency'), render: term => t(term.frequency) },
          { key: 'country', header: t('country'), render: term => term.country },
        ]} empty={<p>{t('needsTerms')}</p>} />
      </Section>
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

function TermsForm({ person, session, close }: { person: Employee; session: PayrollSession; close: () => void }) {
  const { t } = usePayrollCopy()
  const last = person.terms[0]
  const employer = session.home.employers.find(e => e.id === person.employerId)
  return <CommandForm session={session} submit={t('saveTerms')} saved={() => { close(); session.refresh() }}
    make={form => ({ action: 'terms', employeeId: person.id, jobTitle: stringField(form, 'title'),
      effectiveOn: stringField(form, 'from'), country: employer?.country ?? stringField(form, 'country').toUpperCase(),
      departmentId: stringField(form, 'department') || null,
      currency: PayrollCurrencySchema.parse(stringField(form, 'currency')),
      frequency: stringField(form, 'frequency') === 'weekly' ? 'weekly' : 'monthly', basePay: stringField(form, 'amount') })}>
    <Field label={t('from')}><FinanceInput required type="date" name="from" /></Field>
    <Field label={t('jobTitle')}><input className={control} required name="title" maxLength={150} defaultValue={last?.jobTitle} /></Field>
    <Field label={t('countryCode')}><input className={control} required name="country" pattern="[a-zA-Z]{2}"
      maxLength={2} readOnly={!!employer} defaultValue={employer?.country ?? last?.country} /></Field>
    {employer && <Field label={t('department')}><select name="department" className={control} defaultValue={last?.departmentId ?? ''}>
      <option value="">{t('unassigned')}</option>
      {employer.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></Field>}
    <CurrencyField value={last?.currency} />
    <Field label={t('frequency')}><select className={control} name="frequency" required defaultValue={last?.frequency ?? ''}>
      <option value="">{t('choose')}</option>{['weekly', 'monthly'].map(f => <option key={f} value={f}>{t(f)}</option>)}
    </select></Field>
    <Field label={t('basePay')}><input className={control} required name="amount" inputMode="decimal" defaultValue={last?.basePay} /></Field>
    <button type="button" className="admin-button admin-button-secondary" onClick={close}>{t('cancel')}</button>
  </CommandForm>
}
