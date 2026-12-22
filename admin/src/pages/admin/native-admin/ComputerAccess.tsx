import { useState } from 'react'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useStandingAccess } from '../../../components/features/executors/ExecutorStandingAccessPanel'
import { STANDING_ACCESS_STATE, standingAccessHolderLine, standingAccessStateLine,
  standingAccessTicketsLine } from '../../../components/features/executors/executor-standing-access-presentation'
import { useComputerWords } from '../../../components/features/executors/home/computer-presentation'
import { AdminContent, useAdminList } from './AdminContent'
import type { ComputerProps } from './Computer'

export function ComputerPeople({ frame, computer, model }: ComputerProps) {
  const { t, teamName, pending, actions, users } = model
  const [role, setRole] = useState<'admin' | 'use'>('use')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState<string[]>([])
  const [project, setProject] = useState('')
  const sharing = computer.sharing
  const items: AdminItem[] = [...frame.items, { id: 'people', kind: 'row', label: t('people.title'),
    detail: t(sharing ? 'people.description' : 'people.adminsOnly') }]
  if (!sharing) return <AdminContent {...frame} items={items} />
  const share = actions.onShare
  const roles = (id: string, label: string, selected: 'admin' | 'use', choose: (next: 'admin' | 'use') => void): AdminItem =>
    pending ? { id, kind: 'row', label, detail: t(selected === 'admin' ? 'people.admin' : 'people.canUse') }
      : { id, kind: 'select', label, selected, choices: (['use', 'admin'] as const).map(key => ({
        id: key, label: t(key === 'admin' ? 'people.admin' : 'people.canUse'), run: () => choose(key),
      })) }
  items.push({ id: 'everyone', kind: 'switchRow', label: t('people.everyone', { team: teamName }),
    detail: t('people.everyoneHint'), checked: sharing.everyoneInTeam,
    run: pending ? undefined : () => share({ kind: 'team', enabled: !sharing.everyoneInTeam }) },
  { id: 'owner', kind: 'row', label: sharing.owner, detail: t('people.owner') })
  for (const person of sharing.people) {
    items.push(roles('person-' + person.id, person.name, person.role, next =>
      share({ kind: 'person', userId: person.id, role: next })),
    { id: 'remove-' + person.id, kind: 'button', label: t('people.remove'), danger: true, disabled: pending,
      run: () => share({ kind: 'person', userId: person.id, role: null }) })
  }
  const candidates = new Set(sharing.candidates.people.map(person => person.id))
  const available = (users.data ?? []).filter(user => candidates.has(user.id))
  const selected = available.filter(person => adding.includes(person.id))
  if (available.length) {
    items.push({ id: 'search', kind: 'field', form: 'people', label: t('people.add'), value: search,
      placeholder: t('people.search'), run: fields => setSearch(fields.search!) })
    for (const user of available) {
      const label = [user.displayName, user.email].filter(Boolean).join(' · ')
      const checked = adding.includes(user.id)
      if (!checked && !label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) continue
      items.push({ id: 'add-' + user.id, kind: 'switchRow', label, checked, run: pending ? undefined : () =>
        setAdding(checked ? adding.filter(id => id !== user.id) : [...adding, user.id]) })
    }
    items.push(roles('role', t('people.access'), role, setRole),
      { id: 'add', kind: 'button', label: t('people.addCount', { count: selected.length }), primary: true,
        disabled: pending || !selected.length, run: () => {
          for (const person of selected) share({ kind: 'person', userId: person.id, role })
          setAdding([])
          setSearch('')
          setRole('use')
        } })
  }
  items.push({ id: 'projects', kind: 'row', label: t('projects.title'), detail: t('projects.description') })
  if (!sharing.projects.length) items.push({ id: 'no-projects', kind: 'notice', label: t('projects.none') })
  for (const entry of sharing.projects) items.push({ id: 'project-' + entry.id, kind: 'row', label: entry.name,
    choices: pending ? undefined : [{ id: 'remove', label: t('people.remove'), danger: true,
      run: () => share({ kind: 'project', enabled: false, projectId: entry.id }) }] })
  if (sharing.candidates.projects.length) {
    const availableProject = sharing.candidates.projects.find(entry => entry.id === project)
    items.push({ id: 'project', kind: 'select', label: t('projects.choose'), selected: availableProject?.id ?? '',
      choices: [{ id: '', label: t('projects.placeholder'), run: () => setProject('') },
        ...sharing.candidates.projects.map(entry => ({ id: entry.id, label: entry.name,
          run: () => setProject(entry.id) }))] },
    { id: 'add-project', kind: 'button', label: t('projects.add'), disabled: pending || !availableProject, run: () => {
      if (availableProject) share({ kind: 'project', enabled: true, projectId: availableProject.id })
      setProject('')
    } })
  }
  return <AdminContent {...frame} items={items} />
}

export function ComputerActivity({ computer, model, frame }: ComputerProps) {
  const { t, navigate, actions, pending } = model
  const words = useComputerWords()
  const items: AdminItem[] = [...frame.items, { id: 'drafts', kind: 'row',
    label: t('drafts.title'), detail: t('drafts.description') }]
  if (!computer.drafts.length) items.push({ id: 'none', kind: 'notice', label: t('drafts.none') })
  for (const draft of computer.drafts) items.push({ id: 'draft-' + draft.id, kind: 'row',
    label: t('drafts.files', { count: draft.files }), detail: t('drafts.edited', { ago: words.ago(draft.reviewedAt, Date.now()) }),
    meta: t('drafts.review'), run: pending ? undefined : () => actions.onReviewDraft(draft.id) })
  if (computer.history) {
    items.push({ id: 'history', kind: 'row', label: t('history.title'),
      detail: computer.history.length ? undefined : t('history.none') })
    for (const entry of computer.history) items.push({ id: 'history-' + entry.id, kind: 'row',
      label: t('history.line', { state: t(`history.state.${entry.state}`), work: t(`history.work.${entry.work}`) }),
      detail: words.ago(entry.at, Date.now()), meta: entry.channelId ? t('history.conversation') : undefined,
      run: entry.channelId ? () => void navigate('/channels/' + entry.channelId) : undefined })
  }
  if (computer.canManage && model.data.record?.scope.kind === 'private') {
    return <StandingAccess computer={computer} model={model} frame={{ ...frame, items }} />
  }
  return <AdminContent {...frame} items={items} />
}

function StandingAccess({ computer, model, frame }: ComputerProps) {
  const { t, commonT, query, end, ending, confirming, setConfirming, endError, policies, askToEnd, confirmEnd, copy } =
    useStandingAccess(computer.id)
  const { state } = useAdminList()
  const items: AdminItem[] = [...frame.items, { id: 'standing', kind: 'row',
    label: t('standing.title'), detail: t('standing.description') }]
  const pending = state(query, t('standing.loadError'), 'policy-')
  if (pending) items.push(...pending)
  else if (!policies.length) items.push({ id: 'no-policy', kind: 'notice', label: t('standing.empty') })
  if (endError) items.push({ id: 'end-error', kind: 'notice', tone: 'danger', label: endError })
  for (const row of pending ? [] : policies) {
    const trigger = row.trigger
    const holder = row.holdingTicket
    const label = trigger?.name ?? t('standing.trigger.deleted')
    items.push({ id: row.id, kind: 'row', label, run: trigger ? () => void model.navigate(triggerUrl(trigger.id)) : undefined,
      detail: [row.agentName ?? t('standing.agentMissing'),
        t('standing.setUpBy', { author: row.authorName ?? commonT('unknownUser') }), t(STANDING_ACCESS_STATE[row.status].key),
        standingAccessStateLine(row, t), !holder && standingAccessTicketsLine(row.activeTickets, t)].filter(Boolean).join('\n') })
    if (holder) items.push({ id: 'ticket-' + row.id, kind: 'row', label: holder.title ?? t('standing.unreadableHolder'),
      detail: standingAccessHolderLine(holder, t), run: holder.title
        ? () => void model.navigate(`/projects/${holder.projectId}/board?task=${encodeURIComponent(holder.taskId)}`)
        : undefined })
    if (row.viewerCanEnd && row.status !== 'ended') items.push({ id: 'end-' + row.id, kind: 'button', danger: true,
      disabled: end.isPending, label: t('standing.end.aria', { trigger: label }), run: () => askToEnd(row) })
  }
  const close = () => { if (!end.isPending) setConfirming(false) }
  const current = policies.find(row => row.id === ending?.id)
  if (confirming && copy && current?.viewerCanEnd && current.status !== 'ended') {
    return <AdminContent {...frame} items={items} sheet={{ title: copy.title, close, items: [
      { id: 'body', kind: 'notice', label: copy.body, tone: 'warning' },
      { id: 'end', kind: 'button', danger: true, label: copy.confirmLabel, disabled: end.isPending, run: confirmEnd },
      { id: 'cancel', kind: 'button', label: commonT('cancel'), disabled: end.isPending, run: close },
    ] }} />
  }
  return <AdminContent {...frame} items={items} />
}
