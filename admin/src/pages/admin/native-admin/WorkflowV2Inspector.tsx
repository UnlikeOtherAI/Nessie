import { useState } from 'react'
import {
  measureWorkflowSource, workflowProjectionFields, workflowSourceLimit, workflowTriggerKinds,
  type WorkflowNodeV2,
} from '@nessie/schemas'
import { useProjects } from '../../../facades/projects/hooks'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useAgents } from '../../../facades/agents/queries'
import { useTeamMembers } from '../../../facades/users/team-members'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { buildClassifierPreset } from '../../../lib/workflow-designer/classifier'
import { newTrigger } from '../../../lib/workflow-designer/graph-v2'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import { classifierFields } from './WorkflowClassifier'
import { modelPlanFields } from './WorkflowModels'
import { useOrganizeFields } from './WorkflowOrganize'
import type { WorkflowEditor } from './WorkflowV2'

type Item = { id: string; name: string }
type Change = (patch: Record<string, unknown>) => void

function useEntityFields(state: WorkflowEditor, node: WorkflowNodeV2, patch: Change) {
  const { t } = state
  const [project, setProject] = useState('')
  const [board, setBoard] = useState('')
  const trigger = node.type === 'trigger' ? node.trigger : undefined
  const assigned = trigger?.kind === 'ticket_assigned'
  const column = trigger?.kind === 'board_column_entered'
  const create = node.type === 'board_action' && node.action === 'create_ticket'
  const { data: projects = [] } = useProjects(column || create)
  const { data: boards = [] } = useProjectBoards(column || create ? project : undefined)
  const { data: agents = [] } = useAgents({ enabled: assigned || create || node.type === 'agent' })
  const { data: people = [] } = useTeamMembers(assigned)
  const items: AdminItem[] = []
  function entity(key: string, label: string, options: Item[], value: string | undefined,
    change: (id: string) => void) {
    const choices = [{ value: '', label }, ...options.map(item => ({ value: item.id, label: item.name }))]
    if (value && !choices.some(entry => entry.value === value)) {
      choices.push({ value, label: t('editorV2.currentChoice') })
    }
    items.push(pick('entity-' + key, label, value ?? '', choices, change))
  }
  const updateTrigger = (key: string, value: string) => patch({ trigger: { ...trigger, [key]: value || undefined } })
  if (node.type === 'agent' || create || assigned) {
    const key = create ? 'assigneeAgentId' : 'agentId'
    const value = assigned ? trigger.agentId : node.type === 'agent' ? node.agentId
      : node.type === 'board_action' && create ? node.assigneeAgentId : undefined
    entity('agent', t('agent'), agents, value, id => assigned ? updateTrigger(key, id) : patch({ [key]: id || undefined }))
  }
  if (assigned) entity('person', t('v2.userId'), people.flatMap(person =>
    person.userId ? [{ id: person.userId, name: person.displayName || person.email || person.uoaSub }] : []),
  trigger.userId, id => updateTrigger('userId', id))
  if (column || create) {
    entity('project', t('editorV2.project'), projects, project, value => {
      setProject(value)
      setBoard('')
      if (column) updateTrigger('columnId', '')
      else patch({ boardId: undefined })
    })
    entity('board', t('editorV2.board'), boards, column ? board : node.type === 'board_action' ? node.boardId : '',
      value => {
        if (column) { setBoard(value); updateTrigger('columnId', '') }
        else patch({ boardId: value || undefined })
      })
    const columns = state.preview?.ticket?.columns as Item[] | undefined
    if (column) entity('column', t('editorV2.column'), boards.find(row => row.id === board)?.columns ?? columns ?? [],
      trigger.columnId, value => updateTrigger('columnId', value))
  }
  if (node.type === 'subworkflow') entity('revision', t('v2.revisionId'), state.revisions, node.revisionId,
    revisionId => patch({ revisionId }))
  return items
}

export function WorkflowV2Inspector({ frame, state, node, tail }: {
  frame: AccountFrame; state: WorkflowEditor; node: WorkflowNodeV2; tail: AdminItem[]
}) {
  const { t, diagram: graph, changeDiagram } = state
  const [insertions, insert] = useState(0)
  const patch: Change = change => changeDiagram({ ...graph, nodes: graph.nodes.map(entry =>
    entry.id === node.id ? { ...entry, ...change } as WorkflowNodeV2 : entry) })
  const entities = useEntityFields(state, node, patch)
  const organize = useOrganizeFields(node.type === 'tool' ? node.tool : '', node.type === 'tool' ? node.args : {},
    args => patch({ args }))
  const field = (key: string, label = t('v2.' + key), area = false) =>
    textField('node-' + key + '-' + (['prompt', 'message', 'detail', 'waitUntil'].includes(key) ? insertions : 0),
      label, String((node as Record<string, unknown>)[key] ?? ''), value => patch({ [key]: value || undefined }),
      { kind: area ? 'area' : 'field' })
  const options = (keys: readonly string[], prefix = 'v2.') => keys.map(value => ({ value, label: t(prefix + value) }))
  const items: AdminItem[] = [field('title', t('stepName'))]
  if (node.type === 'trigger') {
    const { trigger } = node
    items.push(pick('trigger', t('trigger'), trigger.kind, workflowTriggerKinds.map(value =>
      ({ value, label: t('v2.' + value) })), kind => patch({ trigger: newTrigger(kind) })))
    const key = trigger.kind === 'ticket_assigned' ? 'role' : trigger.kind === 'schedule'
      ? 'cron' : trigger.kind === 'error_alert' ? 'provider' : undefined
    if (key) items.push(textField(key, t('v2.' + key), String((trigger as Record<string, unknown>)[key] ?? ''),
      value => patch({ trigger: { ...trigger, [key]: value || undefined } })))
    if (trigger.kind === 'pr_event') items.push(pick('pr-event', t('v2.pr_event'), trigger.action,
      options(['opened', 'synchronized', 'checks_completed', 'review_requested']),
      action => patch({ trigger: { ...trigger, action } })))
  }
  if (node.type === 'gate') {
    node.cases.forEach((entry, index) => {
      for (const key of ['match', 'outcome'] as const) items.push(textField(key + node.cases.length + '-' + index,
        t('v2.' + key), entry[key], value => patch({
          cases: node.cases.map((row, i) => i === index ? { ...row, [key]: value } : row),
        })))
      items.push({ id: 'case-' + index, kind: 'button', label: t('v2.remove'), danger: true,
        run: () => patch({ cases: node.cases.filter((_, i) => i !== index) }) })
    })
    items.push({ id: 'add-case', kind: 'button', label: '+ ' + t('editorV2.jmes'),
      run: () => patch({ cases: [...node.cases, { match: '', outcome: '' }] }) }, field('defaultOutcome'))
  }
  if (node.type === 'classify') {
    const { config, source } = node
    const columns = 'optionsFrom' in config
    items.push({ id: 'columns', kind: 'switchRow', label: t('v2.columns'), checked: columns,
      run: () => patch({ config: { ...(columns ? buildClassifierPreset('choice')
        : { kind: 'choice', optionsFrom: 'board.columns', minimumConfidence: 75 }), instructions: config.instructions } }) })
    if (columns) {
      const choices = state.preview?.ticket?.columns as Item[] | undefined
      items.push(textField('question', t('classify.question'), config.instructions,
        instructions => patch({ config: { ...config, instructions } }), { kind: 'area' }),
      pick('confidence', t('classify.minimumConfidence'), String(config.minimumConfidence),
        Array.from({ length: 100 }, (_, i) => ({ value: String(i + 1), label: (i + 1) + '%' })),
        value => patch({ config: { ...config, minimumConfidence: Number(value) } })),
      { id: 'available', kind: 'row', label: t('classify.outcomes'),
        detail: [...(choices ?? []).map(row => row.name), t('v2.unsure')].join(' · ') })
    } else items.push(...classifierFields(t, config,
      values => patch({ config: { ...config, ...values, source: undefined } }), true))
    for (const path of source) items.push({ id: 'source-' + path, kind: 'button', label: path + ' ×',
      run: () => patch({ source: source.filter(key => key !== path) }) })
    const values = source.map(path => {
      const [root, key] = path.split('.')
      return [path, state.preview?.[root!]?.[key!]] as const
    })
    const size = values.every(([, value]) => value !== undefined) ? measureWorkflowSource(Object.fromEntries(values)) : '—'
    items.push({ id: 'size', kind: 'row', label: t('input'), meta: size + ' / ' + workflowSourceLimit + ' B' })
  }
  if (node.type === 'board_action') {
    items.push(pick('action', t('v2.board_action'), node.action, [
      { value: 'move_to_column', label: t('v2.move') }, { value: 'create_ticket', label: t('v2.create') },
    ], action => patch({ action })))
    if (node.action === 'move_to_column') {
      items.push({ id: 'override', kind: 'switchRow', label: t('v2.override'), checked: !!node.overruleUncheckedEvals,
        run: () => patch({ overruleUncheckedEvals: !node.overruleUncheckedEvals }) })
      if (node.overruleUncheckedEvals) items.push(field('overruleReason', t('v2.reason')))
      items.push(pick('from-step', t('input'), node.fromStepId ?? '', [
        { value: '', label: t('input') }, ...graph.nodes.filter(n => n.type === 'classify' && 'optionsFrom' in n.config)
          .map(n => ({ value: n.id, label: n.title })),
      ], fromStepId => patch({ fromStepId })))
    } else items.push(field('titleTemplate'), field('detail'))
  }
  items.push(...entities)
  if (node.type === 'tool') items.push(pick('tool', t('tool'), node.tool,
    options(['web_search', 'web_fetch', 'dev_thread_publish', 'dev_thread_organize', 'dev_thread_group'], 'v2.tool_'),
    tool => patch({ tool, args: {} })), ...organize)
  if (node.type === 't3_session') items.push(pick('access', t('v2.t3_session'), node.access,
    options(['read_only', 'writer']), access => patch({ access })))
  if ('prompt' in node) items.push(field('prompt', t('input'), true))
  if ('message' in node) items.push(field('message', t('v2.notify'), true))
  if (node.type === 'human_approval') items.push(field('question', t('classify.question')))
  if (node.type === 'hold') items.push(field('reason', t('v2.hold')))
  items.push(pick('insert', t('v2.insert'), '', [{ value: '', label: t('v2.insert') },
    ...workflowProjectionFields.map(value => ({ value, label: '{{' + value + '}}' }))], path => {
    if (!path) return
    if (node.type === 'classify') { patch({ source: [...new Set([...node.source, path])] }); return }
    const key = 'prompt' in node ? 'prompt' : 'message' in node ? 'message' : 'detail' in node ? 'detail' : 'waitUntil'
    const old = (node as Record<string, unknown>)[key] ?? ''
    insert(value => value + 1)
    patch({ [key]: String(old) + (key === 'waitUntil' ? path : '{{' + path + '}}') })
  }))
  if ('prompt' in node) items.push(...modelPlanFields(t, graph.nodes.filter(n => 'prompt' in n && n.id !== node.id),
    node.modelPlan, modelPlan => patch({ modelPlan })))
  if (node.type !== 'trigger') {
    items.push(pick('join', t('v2.joinMode'), node.joinMode ?? 'all_active',
      options(['all_active', 'all', 'any', 'quorum', 'settled']), joinMode => patch({ joinMode })))
    if (node.joinMode === 'quorum') items.push(textField('quorum', t('v2.quorum'), String(node.quorum ?? ''),
      value => patch({ quorum: Number(value) })))
    items.push(field('when'), field('waitUntil'), field('assert'))
  }
  return <AdminContent {...frame} items={[...items, ...tail]} />
}
