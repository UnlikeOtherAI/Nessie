import { FinanceInput } from '../FinanceDateInput'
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
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import type { Recipient } from '../../../../lib/channel-compose-recipients'
import { RecipientBar } from '../../../shared/RecipientBar'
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
  const roster = useFullTeamRoster(session.home.teamId, 'ACTIVE', adding && canAdd)
  const [recipient, setRecipient] = useState<Recipient[]>([])
  const auth = useOptionalAuthSession()
  if (adding) return <PayrollPage title={t('addPerson')} back={list}>
    {canAdd && !session.home.employers.length ? <EmployerDoorway /> : canAdd ? <CommandForm session={session} submit={t('addPerson')}
      make={form => ({ action: 'employee', employerId: stringField(form, 'employerId'), employeeNumber: stringField(form, 'number'),
        ...(recipient[0] && { uoaSubject: recipient[0].id }) })}
      saved={id => { void open(personPath(id)) }}>
      <EmployerField employers={session.home.employers} />
      {roster.data && <RecipientBar single closeAfterSelection agents={[]} token={auth?.token ?? null}
        users={roster.data.filter(member => member.displayName || member.email).map(member => ({ id: member.uoaSub,
          displayName: member.displayName || member.email || '', email: member.email }))} recipients={recipient}
        label={t('member')} placeholder={t('findMember')} onChange={next => setRecipient(next.slice(-1))} />}
      <Field label={t('payNumber')}><input className={control} required maxLength={64} name="number" /></Field>
    </CommandForm> : <p>{t('denied')}</p>}
  </PayrollPage>
  const people = session.home.employees.filter(p => p.employeeNumber.includes(search))
  const singleEmployer = people.length > 0 && session.home.employers.some(e => people.every(p => p.employerId === e.id))
  if (!person) return <PayrollPage title={t('people')} back="/finance" actions={canAdd ? [{
    id: 'add', priority: 1, primary: true, label: t('addPerson'), onSelect: () => { void open(list + '/new') },
  }, { id: 'import', label: t('importPeople'), priority: 2, onSelect: () => { void open(list + '/import') } }] : []}>
    <StaffPayrollDetails session={session} />
    <Field label={t('searchNumber')}><input className={control} value={search}
      onChange={e => setSearch(e.target.value)} type="search" /></Field>
    <DataTable label={t('people')} expandable={false} rows={people}
      rowKey={p => p.id} onRowClick={p => { void open(personPath(p.id)) }} columns={[
        { key: 'number', header: t('payNumber'), render: p => p.employeeNumber },
        { key: 'contract', header: t('jobTitle'), render: p => p.terms[0]?.jobTitle ??
          <Pill size="sm" tone="warning">{t('needsDetails')}</Pill> },
        ...(singleEmployer ? [] : [{ key: 'employer', header: t('employer'), render: (p: Employee) =>
          session.home.employers.find(e => e.id === p.employerId)?.legalName ?? '—' }]),
      ]} empty={<p>{t(search ? 'noMatches' : 'noPeople')}</p>} />
  </PayrollPage>
  const edit = session.home.allowedCommands.includes('terms')
  return <PayrollPage title={t('personNumber', { number: person.employeeNumber })} back={list} actions={edit && tab === 'contract' && !editing ? [{
    id: 'terms', label: t('changeTerms'), priority: 1, onSelect: () => setEditing(true),
  }] : []}>
    <StaffPayrollDetails key={person.id} session={session} person={person} />
    <TabBar ariaLabel={t('people')} items={tabs.map(value => ({ value, label: t(value) }))} value={tab} onChange={select} />
    {tab === 'tax' ? <CountryFacts person={person} session={session} /> : <>
      {editing && edit ? <TermsForm person={person} session={session} close={() => setEditing(false)} /> : null}
      <Section title={t('contract')}>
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
