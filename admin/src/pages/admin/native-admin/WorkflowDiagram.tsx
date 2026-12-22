import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useWorkflowDiagram } from '../../workflow-designer/WorkflowDiagramEditor'
import { classifierOutcomeLabel, readClassifierKind } from '../../../lib/workflow-designer/classifier'
import { nodeKinds } from '../../../lib/workflow-designer/graph-v2'
import { CANVAS_NODE_HEIGHT, CANVAS_NODE_WIDTH } from '../../../lib/workflow-designer/constants'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import { workflowCanvas } from './WorkflowCanvas'
import { WorkflowV2Inspector } from './WorkflowV2Inspector'
import type { WorkflowEditor } from './WorkflowV2'

type Diagram = ReturnType<typeof useWorkflowDiagram>
const states = ['completed', 'approved', 'merged', 'deployed'] as const

function monitorFields(state: WorkflowEditor, monitor: NonNullable<Diagram['monitor']>): AdminItem[] {
  const { t, diagram: graph, changeDiagram } = state
  const patch = (values: Partial<typeof monitor>) => changeDiagram({ ...graph,
    monitors: graph.monitors.map(entry => entry.id === monitor.id ? { ...entry, ...values } : entry) })
  const items: AdminItem[] = []
  for (const [key, min, max] of [['intervalSeconds', 60, 86400], ['tailMessages', 3, 5],
    ['maxCharsPerMessage', 50, 1000], ['afterPosition', 0, Number.MAX_SAFE_INTEGER]] as const) {
    items.push(textField(key, t('v2.' + key), String(monitor[key] ?? ''), value =>
      patch({ [key]: value === '' ? undefined : Number(value) }), { detail: min + ' – ' + max }))
  }
  items.push({ id: 'watches', kind: 'row', label: t('v2.watches') })
  const { watches } = monitor
  for (const { id, title } of graph.nodes) items.push({ id: 'watch-' + id, kind: 'switchRow',
    label: title, checked: watches.includes(id), run: () =>
      patch({ watches: watches.includes(id) ? watches.filter(key => key !== id) : [...watches, id] }) })
  return items
}

function unitFields(state: WorkflowEditor, id: string): AdminItem[] {
  const { units, t } = state
  const unit = units?.plan.workUnits.find(entry => entry.id === id)
  if (!units || !unit) return []
  const { plan, change } = units
  const items: AdminItem[] = (['repository', 'branch', 'workspace'] as const).map(field =>
    textField('unit-' + field, t('v2.' + field), unit[field], value => change({ ...plan,
      workUnits: plan.workUnits.map(row => row === unit ? { ...row, [field]: value } : row) })))
  for (const edge of plan.dependencies.filter(row => row.to === id)) {
    const label = plan.workUnits.find(row => row.id === edge.from)?.branch || edge.from
    items.push(pick('state-' + edge.from, label + ' · ' + t('v2.requiredState'), edge.requiredState,
      states.map(value => ({ value, label: t('v2.state_' + value) })),
      requiredState => change({ ...plan, dependencies: plan.dependencies.map(row =>
        row === edge ? { ...row, requiredState } : row) })),
    { id: 'remove-' + edge.from, kind: 'button', label: t('v2.remove') + ' · ' + label,
      run: () => change({ ...plan, dependencies: plan.dependencies.filter(row => row !== edge) }) })
  }
  return items
}

export function WorkflowDiagram({ editor, frame, tail }: {
  editor: WorkflowEditor; frame: AccountFrame; tail: AdminItem[]
}) {
  const { t, diagram: graph, diagramDisabled: disabled, changeDiagram: change, units } = editor
  const { t: common } = useTranslation('common')
  const diagram = useWorkflowDiagram({ graph, disabled, units, change })
  const { current, monitor, origin, setOrigin, nodes, add, connect, disconnect, error, select, selected } = diagram
  const [link, setLink] = useState('')
  const [adding, setAdding] = useState(false)
  const [required, requireState] = useState<typeof states[number]>('completed')
  const center = useRef({ x: 0, y: 0 })
  const point = () => ({ x: center.current.x - CANVAS_NODE_WIDTH / 2, y: center.current.y - CANVAS_NODE_HEIGHT / 2 })
  const close = () => { select(null); setAdding(false); setLink(''); setOrigin(undefined); requireState('completed') }
  const monitors = new Set(graph.monitors.map(entry => entry.id))
  const connections = [...diagram.connections, ...graph.loops.map(loop => ({
    id: 'return:' + loop.loopId, fromNodeId: loop.returnFromNodeId, toNodeId: loop.entryNodeId, fromPort: undefined,
  }))]
  const titles = new Map(nodes.map(node => [node.id, node.label]))
  const details = new Map(graph.nodes.map(node => [node.id, t(units ? 'v2.workUnit' : 'v2.' + node.type)]))
  const showLink = (id: string) => { close(); setLink(id) }
  function start(id: string, outcome?: string, target?: string) {
    if (target) connect(id, target, 'completed', outcome)
    else setOrigin({ id, outcome })
  }
  const items = [...frame.items, workflowCanvas({ nodes, connections, t, disabled, panOnly: false,
    monitors, describe: node => details.get(node.id) ?? t('v2.monitor_progress'), selectedNode: selected,
    selectedLink: link, select, selectLink: showLink, center: value => { center.current = value },
    move: (id, position) => change({ ...graph, layout: { ...graph.layout, [id]: position } }), connect: start,
  })]
  const section = useAccountSection({ ...frame, items })
  if (error) items.push({ id: 'cycle', kind: 'notice', tone: 'danger', label: error })
  if (!disabled) items.push({ id: 'add', kind: 'button', label: units ? '+ ' + t('v2.workUnit') : t('addStep'),
    disabled: !!units && graph.nodes.length >= 64, run: () => units ? add('t3_session', point()) : setAdding(true) })
  for (const node of nodes) items.push({ id: 'step-' + node.id, kind: 'row', label: node.label,
    detail: details.get(node.id) ?? t('v2.monitor_progress'), run: () => select(node.id) })
  const edges = connections.map(edge => ({ id: edge.id,
    label: [titles.get(edge.fromNodeId), edge.fromPort, titles.get(edge.toNodeId)].filter(Boolean).join(' → '),
    detail: edge.id.startsWith('return:') ? t('mobile.loop') : monitors.has(edge.fromNodeId)
      ? t('v2.watches') : t('v2.state_' + (graph.edges.find(entry => entry.id === edge.id)?.requiredState ?? 'completed')),
  }))
  for (const edge of edges) items.push({ ...edge, id: 'edge-' + edge.id, kind: 'row', run: () => showLink(edge.id) })
  items.push(...tail)
  let sheet: AdminSheet | undefined
  const edge = edges.find(row => row.id === link)
  if (edge) {
    sheet = { title: t('v2.waits'), close, items: [{ ...edge, kind: 'row' }] }
    if (!disabled) sheet.items.push({ id: 'disconnect', kind: 'button', label: t('removeConnection'), danger: true,
      run: () => { disconnect(link); close() } })
  } else if (adding && !disabled) {
    sheet = { title: t('addStep'), close, items: nodeKinds.map(kind => ({ id: kind, kind: 'row',
      label: t('v2.' + kind), run: () => { setAdding(false); add(kind, point()) } })) }
  } else if (origin && !disabled) {
    sheet = { title: t('connectFrom', { node: titles.get(origin.id) }), close, items: [] }
    if (error) sheet.items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
    for (const node of graph.nodes) {
      if (node.type === 'trigger' || node.id === origin.id ||
        units && graph.edges.some(row => row.from === origin.id && row.to === node.id)) continue
      sheet.items.push({ id: node.id, kind: 'row', label: node.title,
        run: () => { if (connect(origin.id, node.id, 'completed', origin.outcome)) close() } })
    }
  } else if (selected && (current || monitor)) {
    const name = titles.get(selected) || t('stepSettings')
    if (disabled) {
      sheet = { title: name, close, items: connections.filter(row => [row.fromNodeId, row.toNodeId].includes(selected))
        .flatMap(row => edges.filter(item => item.id === row.id).map(item => ({ ...item, kind: 'row' as const }))) }
    } else {
      const controls: AdminItem[] = []
      if (error) controls.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
      if (current) {
        if (!units) controls.push({ id: 'monitor', kind: 'button', label: '+ ' + t('v2.monitor_progress'), run: diagram.watch })
        if (current.type !== 'trigger') {
          if (!units) controls.push(pick('required', t('v2.requiredState'), required, states.map(value =>
            ({ value, label: t('v2.state_' + value) })), requireState))
          const eligible = graph.nodes.filter(node => node.id !== selected &&
            (!units || !graph.edges.some(row => row.from === node.id && row.to === selected)))
          if (eligible.length) controls.push(pick('waits', t('v2.waits'), '', [
            { value: '', label: t('v2.waits') }, ...eligible.map(node => ({ value: node.id, label: node.title })),
          ], id => { if (id) connect(id, selected, units ? 'completed' : required) }))
        }
        const source = nodes.find(node => node.id === selected)
        const ports = source?.type === 'classifier' ? listWorkflowClassifierOutcomes(source.config)
          .filter(outcome => !outcome.stops).map(outcome => ({ id: outcome.id,
            name: classifierOutcomeLabel(outcome, readClassifierKind(source.config)) })) : [{ id: undefined, name }]
        for (const port of ports) controls.push({ id: 'port-' + (port.id ?? 'out'), kind: 'button',
          label: t('connectFrom', { node: port.name }), run: () => start(selected, port.id) })
      }
      controls.push({ id: 'remove', kind: 'button', label: t(monitor || units ? 'v2.remove' : 'removeStep'),
        danger: true, run: diagram.remove })
      const panel = section(name, close)
      if (current && !units) return <WorkflowV2Inspector key={current.id} frame={panel}
        node={current} state={editor} tail={controls} />
      const fields = monitor ? monitorFields(editor, monitor) : unitFields(editor, selected)
      return <AdminContent {...panel} items={[...fields, ...controls]} />
    }
  }
  sheet?.items.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
