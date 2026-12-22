import { AGENT_HOURS_DAYS, GUIDANCE_TEXT_MAX_LENGTH, SUPERVISION_AGE_BANDS } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useSupervisionPanel } from '../../../components/features/supervision/SupervisionPanel'
import { useAllowedAgentsPanel } from '../../../components/features/member-rules/AllowedAgentsPanel'
import { defaultHours, timeZones, useAgentHoursPanel } from '../../../components/features/member-rules/AgentHoursPanel'
import { useMemberGuidancePanel, type RulesMember } from '../../../components/features/member-rules/MemberGuidancePanel'
import { useGuidanceList } from '../../../components/features/member-rules/GuidanceList'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { clock } from './wall-clock'

export function useSaveStatus() {
  const { t } = useTranslation('common')
  return (id: string, save: { state: string; retry: () => void }, error: string | null): AdminItem[] => {
    if (save.state === 'failed') return [
      { id, kind: 'notice', tone: 'danger', label: error || t('autosave.failed') },
      { id: id + '-retry', kind: 'button', label: t('autosave.retry'), run: save.retry },
    ]
    if (save.state === 'saved' || save.state === 'saving') return [
      { id, kind: 'notice', label: t(save.state === 'saving' ? 'autosave.saving' : 'autosave.saved') },
    ]
    return []
  }
}

export function Supervision({ member, ...frame }: AccountFrame & { member: RulesMember }) {
  const { userId, name } = member
  const open = useOpenRoute()
  const status = useSaveStatus()
  const { state } = useAdminList()
  const { t: copy, ready, supervision, saveError, autosave, refusal, supervised, ageBand, disabled, save } =
    useSupervisionPanel(userId)
  const guidance = useGuidance(member)
  const hours = useHours(member)
  const allowed = useAllowed(member)
  if (!ready) return null
  const items: AdminItem[] = [{ id: 'supervised', kind: 'switchRow', label: copy('switch'), checked: supervised,
    detail: copy('description', { name }), run: disabled ? undefined : () => save({
      supervised: !supervised, ageBand: supervised ? null : ageBand,
    }) }]
  if (refusal) items.push({ id: 'refusal', kind: 'notice', label: copy('refusal.' + refusal, { name }) })
  else if (userId) {
    const feedback = state(supervision, copy('loadFailed'), 'supervision-')
    if (feedback) items.push(...feedback)
    else if (supervised) {
      items.push({ id: 'band', kind: 'select', selected: ageBand ?? '', label: copy('ageBand'),
        choices: [{ id: '', label: copy('ageBandNone'), run: () => save({ supervised, ageBand: null }) },
          ...SUPERVISION_AGE_BANDS.map(id => ({ id, label: copy('ageBands.' + id),
            run: () => save({ supervised, ageBand: id }) }))] },
      { id: 'hint', kind: 'notice', label: copy('ageBandHint') },
      { id: 'read', kind: 'row', label: copy('read'), run: () => void open('/admin/people/' + userId + '/conversations') })
    }
  }
  items.push(...status('supervision-status', autosave, saveError), ...guidance, ...hours, ...allowed)
  return <AdminContent {...frame} items={items} />
}

function useHours(member: RulesMember): AdminItem[] {
  const { copy, ready, query, saveError, autosave, dayNames, hours, refusal, disabled, save, toggleDay,
    setTime } = useAgentHoursPanel(member)
  const status = useSaveStatus()
  const { state } = useAdminList()
  if (!ready) return []
  const items: AdminItem[] = [{ id: 'hours', kind: 'switchRow', label: copy('hours.switch'), checked: !!hours,
    detail: copy('hours.description', { name: member.name }),
    run: disabled ? undefined : () => save(hours ? null : defaultHours()) }]
  if (refusal) items.push({ id: 'hours-denied', kind: 'notice', label: copy('refusal.' + refusal, { name: member.name }) })
  else if (!query.isSuccess) items.push(...state(query, copy('hours.loadFailed'), 'hours-') ?? [])
  else if (hours) {
    items.push({ id: 'days', kind: 'row', label: copy('hours.days') })
    for (const day of AGENT_HOURS_DAYS) {
      const on = hours.days.includes(day)
      items.push({ id: 'day-' + day, kind: 'switchRow', label: dayNames[day], checked: on,
        run: on && hours.days.length === 1 ? undefined : () => toggleDay(day) })
    }
    items.push(clock('from', copy('hours.from'), hours.start, value => setTime('start', value)),
      clock('to', copy('hours.to'), hours.end, value => setTime('end', value)),
      { id: 'zone', kind: 'select', label: copy('hours.timeZone'), selected: hours.timeZone,
        choices: timeZones(hours.timeZone).map(id => ({ id, label: id,
          run: () => save({ ...hours, timeZone: id }) })) })
    if (hours.start > hours.end) items.push({ id: 'overnight', kind: 'notice', label: copy('hours.overnight') })
  }
  return [...items, ...status('hours-status', autosave, saveError)]
}

function useAllowed(member: RulesMember): AdminItem[] {
  const { copy, ready, query, choices, isLoading, saveError, autosave, selected, toggle } =
    useAllowedAgentsPanel(member)
  const status = useSaveStatus()
  if (!ready || !query.isSuccess || !query.data.supervised || query.data.refusal) return []
  const items: AdminItem[] = [{ id: 'allowed', kind: 'row', label: copy('allowed.title'),
    detail: copy('allowed.description', { name: member.name }) }]
  if (!choices.length && !isLoading) items.push({ id: 'none', kind: 'notice', label: copy('allowed.empty') })
  for (const agent of choices) {
    const checked = selected.includes(agent.id)
    items.push({ id: 'allow-' + agent.id, kind: 'switchRow', label: agent.name, checked,
      run: () => toggle(agent.id, !checked) })
  }
  items.push({ id: 'count', kind: 'notice', label: selected.length
    ? copy('allowed.some', { count: selected.length }) : copy('allowed.all') })
  return [...items, ...status('allowed-status', autosave, saveError)]
}

function useGuidance(member: RulesMember): AdminItem[] {
  const model = useMemberGuidancePanel(member)
  const { copy, ready, supervised, refusal } = model
  const personal = useLines('person', model)
  const shared = useLines('shared', model)
  if (!ready) return []
  const items: AdminItem[] = [{ id: 'guidance', kind: 'row', label: copy('guidance.title'),
    detail: copy('guidance.description', { name: member.name }) }]
  if (refusal) return [...items, { id: 'guidance-error', kind: 'notice',
    label: copy('refusal.' + refusal, { name: member.name }) }]
  items.push(...personal)
  if (supervised) items.push({ id: 'shared', kind: 'row', label: copy('guidance.supervisedTitle'),
    detail: copy('guidance.supervisedDescription', { name: member.name }) }, ...shared)
  return items
}

function useLines(prefix: 'shared' | 'person', model: ReturnType<typeof useMemberGuidancePanel>): AdminItem[] {
  const { copy, choices, memberChanges, teamChanges, guidance, teamLines } = model
  const { state } = useAdminList()
  const query = prefix === 'shared' ? teamLines : guidance
  const { draft, setDraft, draftAgent, setDraftAgent, editing, setEditing, error, busy, agentName, add,
    save, remove } = useGuidanceList({ agents: choices, changes: prefix === 'shared' ? teamChanges : memberChanges,
    copy, disabled: !query.isSuccess })
  if (!query.isSuccess) return state(query, copy('guidance.loadFailed'), prefix + '-') ?? []
  const items: AdminItem[] = []
  if (error) items.push({ id: prefix + '-failure', kind: 'notice', tone: 'danger', label: error })
  for (const line of query.data.lines) {
    const id = prefix + '-' + line.id
    items.push({ id, kind: 'row', label: line.text,
      detail: copy('guidance.forWhom', { agent: agentName(line.agentId) }), choices: busy ? undefined : [
        { id: 'edit', label: copy('guidance.edit'),
          run: () => setEditing({ id: line.id, text: line.text, agentId: line.agentId ?? '' }) },
        { id: 'remove', label: copy('guidance.remove'), danger: true,
          run: () => { if (editing?.id === line.id) setEditing(null); void remove(line.id) } },
      ] })
  }
  if (!query.data.lines.length) items.push({ id: prefix + '-empty', kind: 'notice', label: copy('guidance.empty') })
  const form = prefix + '-' + (editing?.id ?? 'new')
  const value = editing?.text ?? draft
  const assign = (agentId: string) => editing ? setEditing({ ...editing, agentId }) : setDraftAgent(agentId)
  items.push({ id: form + '-text', form, kind: 'area', label: copy('guidance.textLabel'), value,
    disabled: busy, placeholder: copy('guidance.placeholder'), limit: GUIDANCE_TEXT_MAX_LENGTH,
    run: values => {
      const text = values[form + '-text'] ?? ''
      if (editing) setEditing({ ...editing, text })
      else setDraft(text)
    } },
  { id: form + '-agent', kind: 'select', label: copy('guidance.forLabel'), selected: editing?.agentId ?? draftAgent,
    choices: [{ id: '', label: copy('guidance.allAgents'), run: () => assign('') },
      ...choices.map(agent => ({ id: agent.id, label: agent.name, run: () => assign(agent.id) }))] },
  { id: form + '-submit', kind: 'button', label: copy(editing ? 'guidance.save' : 'guidance.add'),
    disabled: busy || !value.trim(), run: () => void (editing ? save() : add()) })
  if (editing) items.push({ id: prefix + '-cancel', kind: 'button', label: copy('guidance.cancel'),
    disabled: busy, run: () => setEditing(null) })
  return items
}
