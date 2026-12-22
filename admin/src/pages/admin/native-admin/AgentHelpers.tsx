import type { AgentSpecialistGraph, AgentSpecialistEdge } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useSpecialistPage } from '../../../components/features/agents/page/AgentSubAgentsTab'
import { useSpecialistEditor } from '../../../components/features/agents/page/SpecialistRelationshipEditor'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAddSubAgentTemplate, useSubAgentTemplates } from '../../../facades/specialist-teams/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { specialistTeamDiagram } from '../../../lib/specialist-team-diagram'
import { agentStatusSentence, runStatusSentence } from '../../../lib/status-sentences'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { pick, textField } from './AdminFields'
import type { AgentView } from './AgentDetail'
import { HelperJob } from './AgentHelperJob'
import { workflowCanvas } from './WorkflowCanvas'

export function AgentHelpers({ frame, agent, selectView }: AgentView) {
  const jobOnly = agent.systemSlug === 'delivery-manager'
  const page = useSpecialistPage(agent.id, jobOnly)
  const { t, i18n, displayedQuery, graph, rootRunId, setRootRunId, selectedOutcome, outcomeJobId, outcomeQuery,
    firstTime, editing, setEditing, removing, setRemoving, remove } = page
  const { t: tiers } = useTranslation('modelTiers')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const diagram = useTeamDiagram()
  const templates = useTemplates(agent.id, !!graph?.canEdit && firstTime && !graph?.rootRunId)
  const items: AdminItem[] = [...frame.items, { id: 'specialists', kind: 'row', label: t('title'), detail: t('description') }]
  const loading = jobOnly && (!rootRunId || (outcomeQuery.isSuccess && !outcomeJobId))
    ? [{ id: 'job', kind: 'notice' as const, label: t(rootRunId ? 'unavailable' : 'outcome.jobOnlyHint') }]
    : state(jobOnly && !outcomeJobId ? outcomeQuery : displayedQuery, t('unavailable'))
  if (loading || !graph || displayedQuery.isPlaceholderData) return <AdminContent {...frame}
    items={[...items, ...loading ?? [{ id: 'loading', kind: 'loading' as const }]]} />
  if (graph.jobs.length) items.push(pick('job', t('show'), rootRunId, [{ value: '', label: t('savedStructure') },
    ...graph.jobs.map(job => ({ value: job.rootRunId, label: new Date(job.createdAt).toLocaleString(i18n.language)
      + ' · ' + (selectedOutcome && job.rootRunId === rootRunId ? t('outcome.status.' + selectedOutcome.status)
        : runStatusSentence(job.status).sentence) }))], setRootRunId))
  if (graph.edges.length || graph.rootRunId) items.push(diagram(graph))
  if (graph.truncated) items.push({ id: 'truncated', kind: 'notice', label: t('truncated') })
  if (firstTime) {
    items.push({ id: 'none', kind: 'notice', label: t('empty') })
    if (graph.canEdit && !graph.rootRunId) items.push(...templates)
  }
  const canAdd = graph.canEdit && (!firstTime || !graph.rootRunId)
  if (canAdd) items.push({ id: 'add', kind: 'button', label: t(firstTime ? 'useExisting' : 'addSpecialist'),
    run: () => setEditing('new') })
  const saved = graph.edges.filter(row => !row.temporary)
  const node = (id: string) => graph.nodes.find(row => row.agentId === id)
  const visit = (id: string) => void open('/admin/agents/' + id + '?tab=sub-agents')
  for (const edge of saved) {
    const source = node(edge.coordinatorAgentId)
    const target = node(edge.specialistAgentId)
    if (!source || !target) continue
    const status = !edge.enabled ? t('disabled') : graph.assignments.some(row => row.agentId === target.agentId)
      ? t('inSelectedJob') : target.status === 'idle' ? null : agentStatusSentence(target.status).sentence
    const model = target.modelTier ? t('level', { level: tiers('tiers.' + target.modelTier + '.name') })
      : target.model ?? t('deploymentModel')
    const choices = []
    if (source.agentId !== agent.id) choices.push({ id: 'coordinator', label: source.name, run: () => visit(source.agentId) })
    if (edge.canEdit) choices.push({ id: 'edit', label: t('edit'), run: () => setEditing(edge) })
    if (edge.canRemove) choices.push({ id: 'remove', label: t('remove'), danger: true,
      run: () => { remove.reset(); setRemoving(edge) } })
    items.push({ id: source.agentId + '-' + target.agentId, kind: 'row', choices,
      label: source.name + ' → ' + target.name, detail: [edge.purpose, model, status].filter(Boolean).join('\n'),
      run: () => visit(target.agentId) })
  }
  if (graph.jobs.length) items.push({ id: 'activity', kind: 'row', label: t('temporaryHistory'), run: () => selectView('activity') })
  const latest = (edge: AgentSpecialistEdge) => saved.find(row => row.coordinatorAgentId === edge.coordinatorAgentId
    && row.specialistAgentId === edge.specialistAgentId)
  const relation = removing && latest(removing)
  if (relation?.canRemove) {
    const close = () => { if (!remove.isPending) setRemoving(null) }
    const fields: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('removeDescription') }]
    if (remove.isError) fields.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(remove.error, t('removeFailed')) })
    fields.push({ id: 'remove', kind: 'button', danger: true, primary: true, disabled: remove.isPending,
      label: t('remove'), run: () => remove.mutate(relation, { onSuccess: () => setRemoving(null) }) },
    { id: 'cancel', kind: 'button', label: t('cancel'), disabled: remove.isPending, run: close })
    return <AdminContent {...frame} items={items} sheet={{ title: t('removeTitle'), close, items: fields }} />
  }
  const edge = editing && editing !== 'new' ? latest(editing) : undefined
  if ((editing === 'new' && canAdd) || edge?.canEdit) return <Relationship frame={{ ...frame, items }} edge={edge}
    name={edge && node(edge.specialistAgentId)?.name} coordinator={edge?.coordinatorAgentId ?? agent.id}
    close={() => setEditing(null)} />
  if (graph.rootRunId) return <HelperJob key={graph.rootRunId} graph={graph} outcome={outcomeJobId}
    frame={{ ...frame, items }} refresh={() => void displayedQuery.refetch()} />
  return <AdminContent {...frame} items={items} />
}

function useTeamDiagram() {
  const { t } = useTranslation('workflows')
  const { t: team } = useTranslation('specialistTeams')
  const open = useOpenRoute()
  return (graph: AgentSpecialistGraph) => {
    const { nodes, edges } = specialistTeamDiagram(graph, { temporary: team('temporary'), disabled: team('disabled') })
    const depths = new Map([[graph.rootAgentId, 0]])
    for (const [id, depth] of depths) {
      for (const edge of edges) if (edge.from === id && !depths.has(edge.to)) depths.set(edge.to, depth + 1)
    }
    const rows = new Map<number, number>()
    const skip = () => undefined
    return workflowCanvas({ t, disabled: true, panOnly: false,
      nodes: nodes.map(node => {
        const depth = depths.get(node.id) ?? 1
        const row = rows.get(depth) ?? 0
        rows.set(depth, row + 1)
        return { id: node.id, sourceId: node.id, type: 'agent', config: {}, label: node.label, meta: node.caption,
          x: depth * 340, y: row * 160 }
      }), connections: edges.map((edge, index) => ({ id: String(index), fromNodeId: edge.from, toNodeId: edge.to })),
      select: id => {
        const href = nodes.find(node => node.id === id)?.href
        if (href) void open(href)
      }, describe: node => node.meta ?? '', selectLink: skip, connect: skip, move: skip, center: skip })
  }
}

function useTemplates(coordinatorAgentId: string, enabled: boolean, onAdded?: () => void) {
  const { t } = useTranslation('specialistTeams')
  const query = useSubAgentTemplates(coordinatorAgentId, enabled)
  const add = useAddSubAgentTemplate()
  const open = useOpenRoute()
  const { state } = useAdminList()
  if (!enabled) return []
  const busy = state(query, t('templatesUnavailable'), 'templates-')
  if (busy) return busy
  const items: AdminItem[] = []
  if (!query.data?.canAdd) return items
  for (const template of query.data.templates) {
    const researcher = template.appCopy && template.key === 'researcher'
    const name = researcher ? t('templates.researcher.name') : template.name
    const description = researcher ? t('templates.researcher.description') : template.summary
    const key = template.key
    items.push({ id: 'template-' + key, kind: 'row', label: name, detail: [description,
      template.agentCount > 1 && t('readyMadeComesWith', { count: template.agentCount - 1 })].filter(Boolean).join('\n') },
    { id: 'add-' + key, kind: 'button', disabled: add.isPending, label: template.addedAgentId ? t('openAdded')
      : add.isPending && add.variables?.key === key ? t('adding') : t('addTemplate', { name }),
      run: () => template.addedAgentId ? void open('/admin/agents/' + template.addedAgentId)
        : add.mutate({ coordinatorAgentId, key }, { onSuccess: onAdded }) })
  }
  if (add.isError) items.push({ id: 'add-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(add.error, t('templateAddFailed')) })
  return items
}

function Relationship({ coordinator, frame, close, edge, name }: {
  frame: AccountFrame; coordinator: string; edge?: AgentSpecialistEdge; name?: string; close: () => void
}) {
  const { t, candidates, save, specialistAgentId, setSpecialistAgentId, purpose, setPurpose, enabled, setEnabled,
    error, attemptedCreate, autosave, create, write } = useSpecialistEditor(coordinator, edge, close)
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const items = useTemplates(coordinator, !edge, close)
  if (edge) items.push({ id: 'agent', kind: 'row', label: name ?? t('specialist') })
  else {
    const pending = state(candidates, t('candidatesUnavailable'))
    if (pending) items.push(...pending)
    else if (!candidates.data?.agents.length) items.push({ id: 'none', kind: 'empty', label: t('noCandidates') })
    else items.push(pick('candidate', t('specialist'), specialistAgentId, [{ value: '', label: t('chooseSpecialist') },
      ...candidates.data.agents.map(row => ({ value: row.agentId, label: [row.name, row.model].filter(Boolean).join(' · ') }))],
    setSpecialistAgentId))
    if (attemptedCreate && !specialistAgentId) items.push({ id: 'required', kind: 'notice', label: t('specialistRequired') })
  }
  items.push(textField('purpose', t('purpose'), purpose, next => {
    setPurpose(next)
    write({ purpose: next, enabled }, true)
  }, { kind: 'area', required: true, detail: t('purposeHint'), limit: 1000,
    error: (edge || attemptedCreate) && !purpose.trim() ? t(edge ? 'purposeRequired' : 'purposeMissing') : undefined }))
  const busy = !edge && save.isPending
  if (edge) {
    items.push({ id: 'enabled', kind: 'switchRow', label: t('enabled'), checked: enabled,
      run: purpose.trim() ? () => { setEnabled(!enabled); write({ enabled: !enabled, purpose }, false) } : undefined })
    if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error },
      { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
    else if (autosave.state !== 'idle') items.push({ id: 'status', kind: 'notice', label: common('autosave.' + autosave.state) })
  } else {
    if (save.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: formErrorMessage(save.error, t('saveFailed')) })
    items.push({ id: 'create', kind: 'button', label: t(busy ? 'adding' : 'addExisting'), primary: true, disabled: busy,
      run: () => create() })
  }
  const dismiss = () => { if (!busy) { autosave.flush(); close() } }
  items.push({ id: 'close', kind: 'button', disabled: busy, label: t(edge ? 'close' : 'cancel'), run: dismiss })
  return <AdminContent {...frame} sheet={{ title: t(edge ? 'editRelationship' : 'addSpecialist'), close: dismiss, items }} />
}
