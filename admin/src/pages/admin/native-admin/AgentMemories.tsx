import { AGENT_MEMORY_SCOPES, type AgentMemoryItem, type AgentMemoryDetail } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memoryErrorText, memorySourceLabel, memoryStateLabel } from '../../../components/features/agents/memory-labels'
import { useAgentMemories, useAgentMemory, useAgentMemoryActions, useAgentMemorySettings, useUpdateAgentMemorySettings }
  from '../../../facades/memory/hooks'
import { usePagedListReset } from '../../../facades/pagination/usePagedList'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { textField } from './AdminFields'
import type { AgentView } from './AgentDetail'

type Notice = 'forgotten' | 'corrected' | 'saved'
type Selection = (revision: string | null, notice?: Notice) => void

export function AgentMemories(props: AgentView) {
  const [scope, setScope] = useTabParam('memoryScope', AGENT_MEMORY_SCOPES, 'personal')
  return <MemoryList {...props} key={scope} scope={scope} change={setScope} />
}

function MemoryList({ frame, agent, scope, change }: AgentView & {
  scope: 'personal' | 'shared'; change: (next: 'personal' | 'shared') => void
}) {
  const { t } = useTranslation('agents')
  const { state, footer } = useAdminList()
  const settings = useAgentMemorySettings(agent.id)
  const update = useUpdateAgentMemorySettings(agent.id)
  const [selected, select] = useState<string | null>(null)
  const [notice, report] = useState<Notice>()
  const [query, search] = useState('')
  const connection = settings.data?.connection
  const ready = !!connection?.configured && connection.identityReady
  const usable = settings.isSuccess && !settings.isPlaceholderData
  const personal = useAgentMemories(agent.id, scope, query, usable, 'local')
  const learned = useAgentMemories(agent.id, scope, query, usable && ready)
  const procedures = useAgentMemories(agent.id, scope, query, usable, 'learned')
  const savedPage = usePagedListReset('saved-')
  const learnedPage = usePagedListReset('learned-')
  const proceduresPage = usePagedListReset('procedures-')
  const reset = () => { savedPage(); learnedPage(); proceduresPage() }
  const detail = useAgentMemory(agent.id, usable ? selected : null)
  const show: Selection = (id, next) => { select(id); report(next) }
  const items: AdminItem[] = [...frame.items, { id: 'intro', kind: 'notice', label: t('memories.description') }]
  const panel = useAccountSection({ ...frame, items })
  const pending = state(settings, settings.isError ? memoryErrorText(settings.error, t) : undefined)
  if (!usable || !settings.data) return <AdminContent {...frame} items={[...items, ...pending ?? []]} />
  const { enabled, canChange, refusal } = settings.data
  items.push({ id: 'remember', kind: 'switchRow', label: t('memories.switchLabel'), checked: enabled,
    detail: canChange ? t('memories.switchDescription') : refusal ?? undefined,
    run: canChange && !update.isPending ? () => update.mutate(!enabled) : undefined },
  { id: 'local', kind: 'notice', label: t('memories.localAvailable') })
  if (update.isError) items.push({ id: 'error-setting', kind: 'notice', tone: 'danger', label: memoryErrorText(update.error, t) })
  if (connection?.configured && !ready) items.push({ id: 'connection', kind: 'notice', tone: 'warning',
    label: t('memories.identityRequired') })
  items.push({ id: 'memory-scope', kind: 'chips', label: t('memories.scope'), selected: scope,
    choices: AGENT_MEMORY_SCOPES.map(id => ({ id, label: t('memories.' + id), run: () => { reset(); change(id) } })) },
  { id: 'scope-hint', kind: 'notice', label: t(scope === 'personal' ? 'memories.personalDescription' : 'memories.sharedDescription') },
  { id: 'keywords', kind: 'field', form: 'memory', value: query, label: t('memories.search'), limit: 2000 },
  { id: 'search', kind: 'submit', form: 'memory', label: t('memories.searchButton'),
    run: values => { reset(); search(values.keywords?.trim() ?? '') } })
  if (query) items.push({ id: 'clear', kind: 'button', label: t('memories.clearSearch'), run: () => { reset(); search('') } })
  if (notice === 'forgotten') items.push({ id: 'forgotten', kind: 'notice', tone: 'success', label: t('memories.forgotten') })
  let count = 0
  const group = (id: string, label: string, rows: readonly AgentMemoryItem[]) => {
    if (!rows.length) return
    count += rows.length
    items.push({ id, kind: 'row', label })
    rows.forEach(row => items.push({ id: id + '-' + row.revisionId, kind: 'row', label: row.text, detail: [
      row.slot && t('memories.slots.' + row.slot), t('memories.roles.' + row.role), memoryStateLabel(row, t),
      row.otherAgent && t('memories.byAnotherAgent')].filter(Boolean).join(' · '), run: () => show(row.revisionId) }))
  }
  const list = (id: string, label: string, source: typeof personal, paginate = true) => {
    const result = source.query
    const busy = state(result, result.isError ? memoryErrorText(result.error, t) : undefined, id + '-')
    if (busy) items.push(...busy)
    else if (result.isPlaceholderData) items.push({ id: id + '-changing', kind: 'loading' })
    else {
      group(id, label, source.items)
      if (paginate) items.push(...footer(source).map(row => ({ ...row, id: id + '-' + row.id })))
    }
  }
  list('saved', t('memories.savedPreferences'), personal, scope === 'personal')
  list('procedures', t('memories.procedures'), procedures)
  if (ready) {
    const card = learned.query.isSuccess && !learned.query.isPlaceholderData && learned.query.data?.data.card
    if (card) {
      group('card', t('memories.card'), card.slots)
      group('entries', t('memories.cardEntries'), card.entries)
      if (card.omitted) items.push({ id: 'omitted', kind: 'notice', label: t('memories.cardOmitted') })
    }
    list('learned', t(scope === 'personal' ? 'memories.learned' : 'memories.keptForTeam'), learned)
  }
  if (!count && [personal, procedures, ...ready ? [learned] : []]
    .every(row => row.query.isSuccess && !row.query.isPlaceholderData)) {
    items.push({ id: 'none', kind: 'empty', label: t(query ? 'memories.emptySearch' : 'memories.empty') })
  }
  if (!selected) return <AdminContent {...frame} items={items} />
  const close = () => show(null)
  const sheet = panel(t('memories.scope'), close)
  const read = state(detail, detail.error ? memoryErrorText(detail.error, t) : undefined)
  const memory = detail.data
  if (read || !memory || memory.revisionId !== selected || detail.isPlaceholderData) {
    return <AdminContent {...sheet} items={read ?? [{ id: 'missing', kind: 'empty', label: t('memories.empty') }]} />
  }
  return <Memory key={selected} frame={{ ...frame, items }} memory={memory} agentId={agent.id}
      notice={notice} show={show} />
}

function Memory({ frame, memory, agentId, show, notice }: {
  frame: AccountFrame; memory: AgentMemoryDetail; agentId: string; show: Selection; notice?: Notice
}) {
  const { t } = useTranslation('agents')
  const open = useOpenRoute()
  const [mode, setMode] = useState<'edit' | 'forget'>()
  const [draft, setDraft] = useState(memory.markdown)
  const { edit, forget, reliable } = useAgentMemoryActions(agentId)
  const { revisionId, learning } = memory
  const busy = edit.isPending || forget.isPending || reliable.isPending
  const close = () => {
    if (busy) return
    if (!mode) return show(null)
    setDraft(memory.markdown)
    setMode(undefined)
    edit.reset()
    forget.reset()
  }
  const items: AdminItem[] = []
  const label = t('memories.roles.' + memory.role)
  let title = label
  if (mode === 'forget' && memory.canForget) {
    title = t('memories.forgetTitle')
    items.push({ id: 'warning', kind: 'notice', tone: 'warning', label: t('memories.forgetBody') },
      { id: 'confirm', kind: 'button', label: t('memories.forget'), danger: true, primary: true, disabled: busy,
        run: () => forget.mutate(revisionId, { onSuccess: () => show(null, 'forgotten') }) })
  } else if (mode === 'edit' && memory.canEdit) {
    const local = memory.store === 'local' && memory.correctionState === 'active'
    const candidate = memory.store === 'local' && revisionId.startsWith('learned.')
    title = t('memories.editTitle')
    items.push(textField('memory-' + revisionId, t('memories.editLabel'), draft, setDraft, { kind: 'area', limit: 100000,
      detail: t(candidate ? 'memories.localCandidateEditGuidance' : local ? 'memories.personalEditGuidance'
        : 'memories.editGuidance'), disabled: busy }),
    { id: 'save', kind: 'button', label: t(local ? 'memories.updatePreference' : 'memories.proposeCorrection'),
      disabled: busy || !draft.trim() || draft === memory.markdown, primary: true,
      run: () => edit.mutate({ revisionId, markdown: draft }, { onSuccess: result => {
        setMode(undefined)
        show(result.revisionId, result.state === 'active' ? 'corrected' : 'saved')
      } }) })
  } else {
    if (notice) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: t('memories.' + notice) })
    items.push({ id: 'role', kind: 'row', label: memory.slot ? t('memories.slots.' + memory.slot) : label,
      detail: memoryStateLabel(memory, t) + ' · ' + t('memories.' + memory.scope) })
    if (learning) {
      if (['candidate', 'provisional'].includes(memory.state)) items.push({ id: 'check', kind: 'notice', tone: 'warning',
        label: t('memories.unverifiedProcedure') })
      items.push({ id: 'evidence', kind: 'row', label: t('memories.evidence', learning), detail: t('memories.reliableHelp') })
      const href = learning.lastSuccessfulRunHref
      if (href) items.push({ id: 'run', kind: 'row', label: t('memories.lastSuccessfulRun'), run: () => void open(href) })
      if (learning.stateReason) items.push({ id: 'reason', kind: 'notice', label: t('memories.stateReasons.' + learning.stateReason) })
      items.push({ id: 'reliable', kind: 'switchRow', label: t('memories.reliable'), checked: memory.state === 'active',
        detail: learning.canSetReliable ? undefined : t('memories.reliableBlocked.' + (learning.reliableRefusal ?? 'write_denied')),
        run: learning.canSetReliable && !busy ? () => reliable.mutate({ revisionId, reliable: memory.state !== 'active' }) : undefined })
    }
    items.push({ id: 'body', kind: 'markdown', value: memory.markdown })
    memory.sources.forEach(({ href, ...rest }, index) => items.push({ id: 'source-' + index, kind: 'row',
      label: memorySourceLabel({ ...rest, href }, t), detail: t('memories.learnedIn'), run: href ? () => void open(href) : undefined }))
    if (memory.otherAgent) items.push({ id: 'other', kind: 'notice', label: t('memories.otherAgent') })
    if (memory.canEdit) items.push({ id: 'edit', kind: 'button', label: t('memories.edit'), disabled: busy, run: () => setMode('edit') })
    if (memory.canForget) items.push({ id: 'forget', kind: 'button', danger: true, label: t('memories.forget'),
      disabled: busy, run: () => setMode('forget') })
  }
  const error = edit.error ?? forget.error ?? reliable.error
  if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: memoryErrorText(error, t) })
  items.push({ id: 'close', kind: 'button', label: t('memories.cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} sheet={{ title, items, close }} />
}
