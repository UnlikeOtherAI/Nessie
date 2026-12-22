import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAdminRole, type LocalPerson } from '@nessie/schemas'
import { z } from 'zod'
import { useLocalTeamAddition } from '../../../components/features/people/LocalAddToTeamDialog'
import { LOCAL_ROLE_OPTIONS, localTeamsLine, roleWord } from '../../../components/features/people/LocalPersonRow'
import { useCreateUser, useSetUserDeactivated, useUpdateUserRole } from '../../../facades/users/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import type { AgentRecord } from '../../../lib/api-client'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useLocalPeopleRoster } from '../LocalPeopleRoster'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { RosterProps } from './People'
import { SectionAccess, TransferOwnership } from './PeopleAccess'
import { Supervision } from './PeopleSupervision'

function useAgentRows() {
  const openRoute = useOpenRoute()
  return (agents: AgentRecord[]): AdminItem[] => agents.map(agent => ({
    id: 'agent-' + agent.id, kind: 'row', label: agent.name, detail: agent.role, avatar: true,
    run: () => void openRoute('/admin/agents/' + agent.id),
  }))
}

export function LocalPeople({ title, publish, team, organisation }: RosterProps) {
  const model = useLocalPeopleRoster({ team, organisation })
  const { t: operations, settingsT, me, tabValues, tab, setTab, list, setList, scope, roster, permissions,
    manageSections, adding, setAdding, tree, add, emptyLabel } = model
  const { t: agents } = useTranslation('agents')
  const agentRows = useAgentRows()
  const [selection, select] = useState<string>()
  const [defaults, setDefaults] = useState(false)
  const { state, footer } = useAdminList()
  const items: AdminItem[] = []
  const frame = { title, publish, items }
  const section = useAccountSection(frame)
  if (!me) return null
  if (tabValues.length > 1) items.push({ id: 'tabs', kind: 'tabs', label: operations('adminPages.memberStatus'), selected: tab,
    choices: tabValues.map(id => ({ id, label: settingsT(id === 'active' ? 'members.title' : 'members.everyone'),
      run: () => setTab(id) })) })
  items.push({ id: 'inactive', kind: 'switchRow', label: settingsT('members.showInactive'), checked: list === 'deactivated',
    run: () => setList(list === 'active' ? 'deactivated' : 'active') })
  if (manageSections) items.push({ id: 'sections', kind: 'row', label: settingsT('sectionAccess.defaults'),
    run: () => setDefaults(true) })
  const pending = state(roster.query, operations('adminPages.peopleLoadFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (permissions) items.push(add.allowed
    ? { id: add.id, kind: 'button', label: add.label, run: () => setAdding(true), primary: true }
    : { id: add.id, kind: 'row', label: add.label, detail: add.refusal })
  if (!roster.items.length) items.push({ id: 'empty', kind: 'empty', label: emptyLabel })
  for (const person of roster.items) {
    const role = scope === 'team' && person.teamRole
      ? settingsT('people.roleInTeam', { role: roleWord(person.teamRole) }) : roleWord(person.orgRole)
    items.push({ id: 'person-' + person.userId, kind: 'row', label: person.displayName, avatar: true,
      detail: [person.email, role, scope === 'organization' && localTeamsLine(person)].filter(Boolean).join(' · '),
      meta: person.userId === me.user.id ? settingsT('people.you') : undefined,
      run: () => select(person.userId) })
  }
  if (scope === 'organization') {
    const count = tree.pausedPrivateAgentCount
    if (count) items.push({ id: 'paused', kind: 'row', label: agents('members.pausedPrivateAgents', { count }),
      detail: agents('members.pausedPrivateAgentsExplanation') })
    if (tree.teamOwned.length) items.push({ id: 'team-agents', kind: 'row', label: operations('adminPages.teamManagedAgents') },
      ...agentRows(tree.teamOwned))
  }
  items.push(...footer(roster, true))
  const person = roster.items.find(row => row.userId === selection)
  if (person) return <LocalPersonDetails key={person.userId} {...frame} person={person} model={model}
    close={() => select(undefined)} />
  if (defaults && manageSections) return <SectionAccess teamId={manageSections}
    {...section(settingsT('sectionAccess.defaults'), () => setDefaults(false))} />
  if (adding && add.allowed) {
    const close = () => setAdding(false)
    if (scope === 'organization') return <CreatePerson {...frame} close={close} />
    if (team) return <AddToTeam {...frame} team={team} close={close} />
  }
  return <AdminContent {...frame} />
}

function LocalPersonDetails({ person, model, close, ...frame }: AccountFrame & {
  person: LocalPerson; model: ReturnType<typeof useLocalPeopleRoster>; close: () => void
}) {
  const { settingsT: t, scope, isOrganizationAdmin, me, agentsByUserId, manageSections, permissions } = model
  const { t: agents } = useTranslation('agents')
  const section = useAccountSection(frame)
  const [panel, show] = useState<'sections' | 'supervision' | 'transfer' | 'access'>()
  const back = () => show(undefined)
  const role = useUpdateUserRole()
  const activation = useSetUserDeactivated()
  const agentRows = useAgentRows()
  const { userId, displayName: name } = person
  const other = userId !== me?.user.id
  const active = person.status !== 'DEACTIVATED'
  const manageable = scope === 'organization' && other && person.orgRole !== 'owner' && permissions?.changeRole === true
  const busy = role.isPending || activation.isPending
  const items: AdminItem[] = [{ id: 'email', kind: 'row', label: person.email,
    detail: scope === 'organization' ? localTeamsLine(person) : roleWord(person.teamRole ?? '') }]
  if (scope === 'organization') {
    items.push(manageable && active && !busy ? { id: 'role', kind: 'select', label: t('people.role'),
      selected: person.orgRole, choices: LOCAL_ROLE_OPTIONS.map(({ value }) => ({ id: value, label: roleWord(value),
        run: () => role.mutate({ userId, role: value }) })) }
      : { id: 'role', kind: 'row', label: t('people.role'), detail: roleWord(person.orgRole) })
    if (role.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('people.changeRoleFailed') })
    const owned = agentsByUserId.get(userId) ?? []
    if (owned.length) items.push(...agentRows(owned))
    else items.push({ id: 'agents', kind: 'row', label: agents('members.noAgents') })
  }
  if (!active) items.push({ id: 'inactive', kind: 'notice', label: t('people.deactivated') })
  if (manageSections && active) {
    if (panel === 'sections') return <SectionAccess teamId={manageSections} subject={userId}
      {...section(t('sectionAccess.personal'), back)} />
    items.push({ id: 'sections', kind: 'row', label: t('sectionAccess.personal'), run: () => show('sections') })
  }
  if (scope === 'team' && isOrganizationAdmin && other && active
    && !isAdminRole(person.orgRole) && !isAdminRole(person.teamRole)) {
    if (panel === 'supervision') return <Supervision {...section(name, back)} member={{ userId, name }} />
    items.push({ id: 'supervise', kind: 'row', label: t('supervision.title'), run: () => show('supervision') })
  }
  if (scope === 'organization' && other && active && permissions?.transferOwnership) {
    if (panel === 'transfer') return <TransferOwnership {...frame} memberId={userId} name={name}
      cancel={back} done={close} />
    items.push({ id: 'transfer', kind: 'button', label: t('ownership.action'), disabled: busy, run: () => show('transfer') })
  }
  if (manageable) {
    const label = t(active ? 'people.deactivate' : 'people.reactivate')
    if (panel === 'access') {
      const cancel = () => { if (!busy) back() }
      const confirm: AdminItem[] = [{ id: 'body', kind: 'notice',
        label: t(active ? 'members.details.deactivateBody' : 'members.details.reactivateBody') }]
      if (activation.isError) confirm.push({ id: 'failure', kind: 'notice', tone: 'danger',
        label: t('people.memberUpdateFailed') })
      confirm.push({ id: 'confirm', kind: 'button', label, danger: active, disabled: busy,
        run: () => activation.mutate({ userId, deactivated: active }, { onSuccess: close }) },
      { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: cancel })
      return <AdminContent {...frame} sheet={{ title: name, items: confirm, close: cancel }} />
    }
    items.push({ id: 'access', kind: 'button', label, danger: active, disabled: busy, run: () => show('access') })
  }
  return <AdminContent {...section(name, close)} items={items} />
}

function AddToTeam({ team, close, ...frame }: AccountFrame & {
  team: { id: string; name: string }; close: () => void
}) {
  const { t, people, addMember, userId, setUserId, error, candidates, chosen, add } =
    useLocalTeamAddition(team, true, close)
  const { state } = useAdminList()
  const items: AdminItem[] = [{ id: 'help', kind: 'notice', label: t('people.addToTeamDescription', { value: team.name }) }]
  const pending = state(people.query, t('people.peopleLoadFailed'))
  if (pending) items.push(...pending)
  else if (candidates.length) items.push({ id: 'person', kind: 'select', label: t('people.person'),
    selected: chosen ? userId : '', choices: [{ id: '', label: t('people.chooseSomebody'), run: () => setUserId('') },
      ...candidates.map(row => ({ id: row.userId, label: [row.displayName, row.email].join(' · '),
        run: () => setUserId(row.userId) }))] })
  else items.push({ id: 'none', kind: 'empty', label: t('people.everyoneAlreadyInTeam', { value: team.name }) })
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  const cancel = () => { if (!addMember.isPending) close() }
  items.push({ id: 'add', kind: 'button', label: t(addMember.isPending ? 'people.adding' : 'people.addToTeam'),
    primary: true, disabled: !chosen || !!pending || addMember.isPending, run: () => void add() },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: addMember.isPending, run: cancel })
  return <AdminContent {...frame} sheet={{ title: t('people.addToTeam'), items, close: cancel }} />
}

function CreatePerson({ close, ...frame }: AccountFrame & { close: () => void }) {
  const { t } = useTranslation('settings')
  const create = useCreateUser()
  const [role, setRole] = useState('member')
  const [errors, showErrors] = useState<Record<string, string>>({})
  const submit = ({ displayName = '', email = '', password = '' }: FormValues) => {
    const validation: Record<string, string> = {}
    if (!email.trim()) validation.email = t('people.emailRequired')
    else if (!z.string().email().safeParse(email.trim()).success) validation.email = t('people.emailInvalid')
    if (password.length < 8) validation.password = t('people.passwordLength')
    showErrors(validation)
    if (Object.keys(validation).length) return
    create.mutate({ displayName, email, password, role }, {
      onSuccess: close, onError: error => showErrors(toFormErrors(error).fieldErrors),
    })
  }
  const form = 'new-person'
  const cancel = () => { if (!create.isPending) close() }
  const items: AdminItem[] = [
    { id: 'help', kind: 'notice', label: t('people.localCredentials') },
    { id: 'displayName', form, kind: 'field', label: t('people.displayName'), value: '', error: errors.displayName },
    { id: 'email', form, kind: 'field', label: t('people.email'), value: '', required: true, error: errors.email },
    { id: 'password', form, kind: 'secret', required: true, label: t('people.password'),
      detail: t('people.passwordLength'), error: errors.password },
    { id: 'role', kind: 'select', label: t('people.role'), selected: role, choices: LOCAL_ROLE_OPTIONS.map(({ value }) =>
      ({ id: value, label: roleWord(value), run: () => setRole(value) })) },
  ]
  if (create.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('people.addMemberFailed') })
  items.push({ id: 'create', form, kind: 'submit', label: t(create.isPending ? 'people.adding' : 'people.addMember'),
    primary: true, disabled: create.isPending, run: submit },
  { id: 'cancel', kind: 'button', label: t('people.cancel'), disabled: create.isPending, run: cancel })
  return <AdminContent {...frame} sheet={{ title: t('people.addMember'), items, close: cancel }} />
}
