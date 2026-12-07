import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { payrollPath, personPath } from '../../../../facades/finance-payroll/api'
import { TabBar } from '../../../primitives/TabBar'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { useFullTeamRoster } from '../../../../facades/users/team-members'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import type { Recipient } from '../../../../lib/channel-compose-recipients'
import { RecipientBar } from '../../../shared/RecipientBar'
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
    <Field label={t('searchNumber')}><input className={control} value={search}
      onChange={e => setSearch(e.target.value)} type="search" /></Field>
    <DataTable label={t('people')} expandable={false} rows={people}
      rowKey={p => p.id} onRowClick={p => { void open(personPath(p.id)) }} columns={[
        { key: 'number', header: t('payNumber'), render: p => p.employeeNumber },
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
  return <PayrollPage title={t('personNumber', { number: person.employeeNumber })} back={list} actions={actions}>
    <TabBar ariaLabel={t('people')} items={tabs.map(value => ({ value, label: t(value) }))} value={tab} onChange={select} />
    {tab === 'tax' ? <CountryFacts person={person} session={session} /> :
      <TermsHistory key={person.id} person={person} session={session}
        mode={edit && (mode === 'dated' || mode === 'terms') ? mode : null} choose={choose}
        reviewed={person.terms.find(term => term.id === reviewTerm)} review={review} />}
  </PayrollPage>
}
