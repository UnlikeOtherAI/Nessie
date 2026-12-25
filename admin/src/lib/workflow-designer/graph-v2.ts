import {
  workflowOrder, type WorkflowGraphV2, type WorkflowNodeV2, type WorkflowTriggerV2,
} from '@nessie/schemas'
import type { WorkflowCanvasNode, WorkflowConnection, WorkflowConnectionLayout } from './types'
import { CANVAS_NODE_WIDTH } from './constants'
import { getNodeHeight, getWorkflowConnectionLayouts } from './geometry'

export const newTrigger = (kind: WorkflowTriggerV2['kind']): WorkflowTriggerV2 => {
  switch (kind) {
    case 'error_alert': return { kind, regressionOnNewSha: true }
    case 'board_column_entered': return { kind, columnId: '' }
    case 'schedule': return { kind, cron: '0 9 * * 1-5' }
    case 'pr_event': return { kind, action: 'opened' }
    default: return { kind }
  }
}

export const nodeKinds = ['trigger', 'agent', 'classify', 'gate', 't3_session', 'tool',
  'human_approval', 'board_action', 'notify', 'hold', 'subworkflow'] as const

export function newNode(type: WorkflowNodeV2['type'], title: string): WorkflowNodeV2 {
  const base = { id: 's' + crypto.randomUUID().replaceAll('-', ''), title }
  switch (type) {
    case 'trigger': return { ...base, type, trigger: { kind: 'manual' } }
    case 'gate': return { ...base, type, cases: [], defaultOutcome: 'default' }
    case 'classify': return { ...base, type, source: ['ticket.title'],
      config: { kind: 'choice', instructions: '', optionsFrom: 'board.columns', minimumConfidence: 75 } }
    case 't3_session': return { ...base, type, access: 'read_only', prompt: '' }
    case 'agent': return { ...base, type, prompt: '' }
    case 'board_action': return { ...base, type, action: 'move_to_column' }
    case 'notify': return { ...base, type, message: '', destination: 'project_chat_or_owner_dm' }
    case 'human_approval': return { ...base, type, question: title }
    case 'hold': return { ...base, type, reason: title }
    case 'subworkflow': return { ...base, type, revisionId: '' }
    case 'tool': return { ...base, type, tool: 'web_search', args: {} }
  }
}

type ColumnLabels = { selected: string; unsure: string }

function card(node: WorkflowNodeV2, labels: ColumnLabels): Pick<WorkflowCanvasNode, 'config' | 'type'> {
  switch (node.type) {
    case 'trigger': return { type: 'trigger', config: {} }
    case 'agent':
    case 't3_session': return { type: 'agent', config: {} }
    case 'classify': return { type: 'classifier', config: 'optionsFrom' in node.config
      ? { kind: 'choice', options: Object.entries(labels).map(([id, label]) => ({ id, label })) }
      : node.config }
    case 'gate':
    case 'human_approval': {
      const outcomes = node.type === 'gate' ? [...node.cases.map(c => c.outcome), node.defaultOutcome] : ['approved', 'changes']
      return { type: 'classifier', config: { kind: 'choice', options: [...new Set(outcomes)].map(id => ({ id, label: id })) } }
    }
    default: return { type: 'tool', config: {} }
  }
}

/** Canvas cards are a projection only. Editing patches the original graph by ID. */
export function workflowDiagram(graph: WorkflowGraphV2, labels: ColumnLabels = { selected: 'selected', unsure: 'unsure' }) {
  const ids = graph.nodes.map(n => n.id)
  const levels = new Map<string, number>()
  const rows = new Map<number, number>()
  const nodes: WorkflowCanvasNode[] = []
  const order = workflowOrder(ids, graph.edges)
  for (const id of order) {
    const node = graph.nodes.find(n => n.id === id)!
    const depth = Math.max(0, ...graph.edges.filter(e => e.to === id).map(e => 1 + (levels.get(e.from) ?? 0)))
    levels.set(id, depth)
    const row = rows.get(depth) ?? 0
    rows.set(depth, row + 1)
    nodes.push({ id, sourceId: id, label: node.title, meta: 'v2', ...card(node, labels),
      ...graph.layout?.[id] ?? { x: depth * 288, y: row * 180 } })
  }
  const connections: WorkflowConnection[] = graph.edges.map(e =>
    ({ id: e.id, fromNodeId: e.from, toNodeId: e.to, fromPort: e.outcome }))
  const watches = new Set<string>()
  graph.monitors.forEach((monitor, index) => {
    nodes.push({ id: monitor.id, sourceId: monitor.id, label: monitor.title, type: 'agent', config: {},
      ...graph.layout?.[monitor.id] ?? { x: index * 288, y: -144 } })
    for (const id of monitor.watches) {
      const key = monitor.id + ':' + id
      watches.add(key)
      connections.push({ id: key, fromNodeId: monitor.id, toNodeId: id })
    }
  })
  const layouts: WorkflowConnectionLayout[] = getWorkflowConnectionLayouts(nodes, connections)
    .map(l => ({ ...l, watches: watches.has(l.id) }))
  // Return paths have a visual handle but are never dependency inputs.
  const bottom = Math.max(0, ...nodes.map(n => n.y + getNodeHeight(n)))
  graph.loops.forEach((loop, index) => {
    const from = nodes.find(n => n.id === loop.returnFromNodeId)
    const to = nodes.find(n => n.id === loop.entryNodeId)
    if (!from || !to) return
    const a = from.x + CANVAS_NODE_WIDTH / 2
    const b = to.x + CANVAS_NODE_WIDTH / 2 + index * 8
    const y = bottom + 44 + index * 32
    const r = a > b ? 18 : -18
    layouts.push({ id: 'return:' + loop.loopId, loop: true, midpoint: { x: (a + b) / 2, y },
      path: `M ${a} ${from.y + getNodeHeight(from)} V ${y - 18} Q ${a} ${y} ${a - r} ${y} H ${b + r} Q ${b} ${y} ${b} ${y - 18} V ${to.y + getNodeHeight(to)}` })
  })
  return { nodes, connections, layouts }
}

export function removeWorkflowNode(graph: WorkflowGraphV2, id: string): WorkflowGraphV2 {
  const next = structuredClone(graph)
  const keep = (ref: string) => ref !== id
  next.nodes = next.nodes.filter(n => keep(n.id))
  next.edges = next.edges.filter(e => keep(e.from) && keep(e.to))
  next.loops = next.loops.filter(l => [l.entryNodeId, l.returnFromNodeId, l.exhaustedGateNodeId].every(keep))
  for (const loop of next.loops) loop.invalidateNodesOnReturn = loop.invalidateNodesOnReturn.filter(keep)
  for (const node of next.nodes) {
    if (node.type === 'board_action' && node.fromStepId === id) delete node.fromStepId
    if ((node.type === 'agent' || node.type === 't3_session') && node.modelPlan) {
      const policy = node.modelPlan.guardRails
      policy.crossFamilyAgainstStepIds = policy.crossFamilyAgainstStepIds.filter(keep)
    }
  }
  for (const m of next.monitors) m.watches = m.watches.filter(keep)
  next.monitors = next.monitors.filter(m => keep(m.id) && m.watches.length)
  if (next.layout) {
    const visible = new Set([...next.nodes, ...next.monitors].map(n => n.id))
    for (const key of Object.keys(next.layout)) if (!visible.has(key)) delete next.layout[key]
  }
  return next
}
