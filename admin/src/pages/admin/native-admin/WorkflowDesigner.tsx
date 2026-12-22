import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useWorkflowStepSamples } from '../../../facades/workflows/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useWorkflowGraphEdits } from '../../workflow-designer/useWorkflowCanvasInteractions'
import { useWorkflowGraphIo } from '../../workflow-designer/useWorkflowGraphIO'
import { useWorkflowDesignerState } from '../../workflow-designer/useWorkflowDesignerState'
import { useWorkflowTestRun } from '../../../components/features/workflow-designer/useWorkflowTestRun'
import { classifierOutcomeLabel, readClassifierKind } from '../../../lib/workflow-designer/classifier'
import { CANVAS_NODE_WIDTH, CANVAS_NODE_GAP_X } from '../../../lib/workflow-designer/constants'
import { getNodeOutputAnchor, isInvalidWorkflowConnection } from '../../../lib/workflow-designer/geometry'
import type { WorkflowCanvasNode } from '../../../lib/workflow-designer/types'
import type { AdminPublisher, AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'
import { useAccountSection } from './AccountSection'
import { textField } from './AdminFields'
import { workflowCanvas, workflowInsertionPoint } from './WorkflowCanvas'
import WorkflowV2 from './WorkflowV2'
import { WorkflowInspector } from './WorkflowInspector'

type Source = { id: string; port?: string }
type Panel = { kind: 'add'; after?: Source } | { kind: 'connect'; after: Source } | { kind: 'link'; id: string }

export default function WorkflowDesigner({ publish }: AdminPublisher) {
  const location = useLocation()
  const [created, remember] = useState<{ id: string; key: string }>()
  const params = new URLSearchParams(location.search)
  const templateId = location.pathname.split('/')[5]
  const author = useIsOrganizationAdmin()
  const { t } = useTranslation('workflows')
  const { t: common } = useTranslation('common')
  if (params.get('schema') === '2') {
    return <WorkflowV2 key={[params.get('ticket'), params.get('run')].join('/')} publish={publish} />
  }
  if (!author) return <AdminContent publish={publish} title={t('designer')}
    items={[{ kind: 'empty', id: 'denied', label: common('adminAccessRequired') }]} />
  const key = !templateId ? location.key : created?.id === templateId ? created.key : templateId
  return <Sequential key={key} publish={publish} onCreated={id => remember({ id, key })} />
}

function Sequential({ publish, onCreated }: AdminPublisher & { onCreated: (id: string) => void }) {
  const location = useLocation()
  const open = useOpenRoute()
  const { t } = useTranslation('workflows')
  const { t: common } = useTranslation('common')
  const nextInsertOffsetRef = useRef(0)
  const center = useRef({ x: 0, y: 0 })
  const state = useWorkflowDesignerState({ nextInsertOffsetRef, returnTo: location.pathname + location.search,
    getInsertionPoint: (_, nodes, kind) => workflowInsertionPoint(center.current, nodes, kind) })
  const graph = useWorkflowGraphIo({ ...state, templateId: location.pathname.split('/')[5],
    onCreated, nextInsertOffsetRef,
    isDraggingNode: false })
  const edit = useWorkflowGraphEdits(state)
  const test = useWorkflowTestRun(graph)
  const samples = useWorkflowStepSamples(graph.workflowTemplateId)
  const [panel, show] = useState<Panel>()
  const { state: status } = useAdminList()
  const items: AdminItem[] = []
  const title = t('designer')
  const section = useAccountSection({ title, publish, items })
  if (!graph.restored || graph.reloading) return <AdminContent title={title} publish={publish}
    items={status(graph.template, t('loadWorkflowsError')) ?? [{ id: 'loading', kind: 'loading', label: t('loadingWorkflow') }]} />
  const { nodes, connections, selectedNode, setSelectedNodeId } = state
  function select(id: string | null) { show(undefined); setSelectedNodeId(id) }
  const close = () => select(null)
  const selectLink = (id: string) => show({ kind: 'link', id })
  function connect(id: string, port?: string, target?: string) {
    const existing = connections.find(entry => entry.fromNodeId === id && entry.fromPort === port)
    if (existing) selectLink(existing.id)
    else if (target && edit.connectNodes({ fromNodeId: id, fromPort: port, toNodeId: target })) close()
    else show({ kind: 'connect', after: { id, port } })
  }
  const describe = (node: WorkflowCanvasNode) => {
    const source = state.sourceLabels.get(node.id)
    const step = test.stepRunsByNodeId.get(node.id)
    const type = source && source !== node.label ? source : t(node.type)
    return [type !== node.label && type, step && t('stepStatus.' + step.status)]
      .filter(Boolean).join(' · ')
  }
  items.push(textField('name-' + graph.reload, t('workflowName'), state.workflowName, state.setWorkflowName),
    workflowCanvas({ nodes, connections, t, describe, selectedNode: selectedNode?.id,
      selectedLink: panel?.kind === 'link' ? panel.id : undefined, panOnly: false, disabled: false,
      select, selectLink, center: point => { center.current = point }, connect,
      move: (id, point) => edit.moveNode(id, point.x, point.y) }))
  if (!nodes.length) items.push({ id: 'empty', kind: 'empty', label: t('emptyTitle'), detail: t('emptyHelp') })
  items.push({ id: 'add', kind: 'button', label: t('addStep'), primary: true, run: () => show({ kind: 'add' }) })
  const error = graph.saveError ?? test.error
  if (error) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
  if (graph.versionConflict) {
    items.push({ id: 'stale', kind: 'notice', tone: 'warning', label: t('staleWorkflow') },
      { id: 'theirs', kind: 'button', label: t('takeTheirs'), run: () => void graph.takeTheirWorkflow() },
      { id: 'mine', kind: 'button', label: t('keepMine'), run: () => void graph.keepMyWorkflow() })
  } else {
    if (graph.isSavingWorkflow) items.push({ id: 'saving', kind: 'loading', label: t('saving') })
    else if (graph.saveMessage && !error) items.push({ id: 'saved', kind: 'notice', label: graph.saveMessage })
    const disabled = !graph.hasWorkflowToSave || graph.isSavingWorkflow
    if (!graph.workflowTemplateId) items.push({ id: 'create', kind: 'button', label: t('createWorkflow'), disabled,
      run: () => void graph.persistWorkflow('manual').catch(() => undefined) })
    const running = test.state === 'starting' || test.state === 'running'
    items.push({ id: 'test', kind: 'button', label: t(running ? test.state : 'testRun'), disabled: disabled || running,
      run: () => void test.startTestRun() })
    if (test.run) items.push({ id: 'result', kind: 'row', label: t('lastTestRun'),
      detail: t('runStatus.' + test.run.status) })
  }
  for (const node of nodes) items.push({ id: 'step-' + node.id, kind: 'row', label: node.label,
    detail: describe(node), run: () => select(node.id) })

  let sheet: AdminSheet | undefined
  if (panel?.kind === 'link') {
    const edge = connections.find(entry => entry.id === panel.id)
    if (edge) {
      const from = nodes.find(entry => entry.id === edge.fromNodeId)
      const to = nodes.find(entry => entry.id === edge.toNodeId)
      sheet = { title: t('removeConnection'), close, items: [
        { id: 'edge', kind: 'row', label: [from?.label, to?.label].join(' → ') },
        { id: 'disconnect', kind: 'button', danger: true, label: t('removeConnection'),
          run: () => { state.setConnections(current => current.filter(item => item.id !== edge.id)); close() } },
      ] }
    }
  } else if (panel?.kind === 'connect') {
    const { id, port } = panel.after
    const source = nodes.find(node => node.id === id)
    if (source) {
      sheet = { title: t('connectFrom', { node: source.label }), close, items: [] }
      for (const target of nodes) {
        const candidate = { fromNodeId: source.id, fromPort: port, toNodeId: target.id }
        if (target.type === 'trigger' || isInvalidWorkflowConnection(candidate, connections)) continue
        sheet.items.push({ id: 'to-' + target.id, kind: 'row', label: target.label, detail: describe(target),
          run: () => connect(id, port, target.id) })
      }
      sheet.items.push({ id: 'after', kind: 'button', label: t('addStepAfter', { node: source.label }),
        run: () => show({ kind: 'add', after: panel.after }) })
    }
  } else if (panel?.kind === 'add') {
    const after = nodes.find(node => node.id === panel.after?.id)
    const port = panel.after?.port
    sheet = { title: t('addStep'), close, items: [] }
    for (const group of state.stepMenuGroups) {
      if (after && group.key === 'trigger') continue
      sheet.items.push({ id: 'group-' + group.key, kind: 'row', label: group.label,
        detail: group.items.length ? undefined : group.emptyLabel })
      for (const entry of group.items) sheet.items.push({
        id: group.key + '-' + entry.key, kind: 'row', label: entry.label,
        detail: entry.detail === entry.label ? undefined : entry.detail,
        run: () => {
          show(undefined)
          if (!after) { state.addNodeFromItem(entry); return }
          const anchor = getNodeOutputAnchor(after, port)
          const preferred = { x: anchor.x + CANVAS_NODE_GAP_X + CANVAS_NODE_WIDTH / 2, y: anchor.y }
          state.addNodeFromItem(entry, { afterNodeId: after.id, afterPort: port,
            ...workflowInsertionPoint(preferred, nodes, entry.nodeType) })
        },
      })
      const create = group.createItem
      const to = create?.to
      if (create && to) sheet.items.push({ id: create.key, kind: 'button', label: create.label,
        run: () => void open(to, { state: create.state }) })
    }
  } else if (selectedNode) {
    const { id, config } = selectedNode
    const ports = selectedNode.type === 'classifier' ? listWorkflowClassifierOutcomes(config)
      .filter(entry => !entry.stops).map(entry =>
        ({ port: entry.id, name: classifierOutcomeLabel(entry, readClassifierKind(config)) }))
      : [{ port: undefined, name: selectedNode.label }]
    const outputs = ports.map(({ port, name }): AdminItem => {
      const link = connections.find(edge => edge.fromNodeId === id && edge.fromPort === port)
      const target = nodes.find(node => node.id === link?.toNodeId)
      return { id: 'link-' + (port ?? 'out'), kind: 'row', label: t('connectFrom', { node: name }),
        detail: target ? target.label + ' · ' + t('removeConnection') : undefined, run: () => connect(id, port) }
    })
    return <WorkflowInspector frame={section(t('stepSettings'), close)} node={selectedNode} key={id}
      outputs={outputs} state={state} samples={samples.data} step={test.stepRunsByNodeId.get(id)} />
  }
  sheet?.items.push({ id: 'close', kind: 'button', label: common('cancel'), run: close })
  return <AdminContent title={title} publish={publish} items={items} sheet={sheet} />
}
