import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { classifierOutcomeLabel, readClassifierKind } from '../../../lib/workflow-designer/classifier'
import type { WorkflowCanvasNode, WorkflowConnection } from '../../../lib/workflow-designer/types'
import type { AdminItem } from '../../../lib/native-admin-presentation'

type Point = { x: number; y: number }
type Options = {
  t: TFunction<'workflows'>
  nodes: readonly WorkflowCanvasNode[]
  connections: readonly WorkflowConnection[]
  selectedNode?: string | null
  selectedLink?: string | null
  disabled: boolean
  panOnly: boolean
  monitors?: ReadonlySet<string>
  describe: (node: WorkflowCanvasNode) => string
  select: (id: string | null) => void
  selectLink: (id: string) => void
  move: (id: string, point: Point) => void
  center: (point: Point) => void
  connect: (source: string, port?: string, target?: string) => void
}

const styles = {
  trigger: { icon: 'play', tone: 'warning' }, tool: { icon: 'apps', tone: 'info' },
  agent: { icon: 'bot', tone: 'accent' }, classifier: { icon: 'sparkles', tone: 'accent' },
  transform: { icon: 'arrowRightLeft', tone: 'success' },
}

function coordinates(value: Record<string, unknown>): Point | null {
  const { x, y } = value
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
    || Math.abs(x) > 10_000_000 || Math.abs(y) > 10_000_000) return null
  return { x, y }
}

/** Send visible labels and positions only. Config, raw inputs, classifier IDs and edit authority stay here. */
export function workflowCanvas(options: Options): AdminItem {
  const { t, disabled, panOnly } = options
  const nodes = options.nodes.map(node => {
    const kind = readClassifierKind(node.config)
    const outcomes = node.type === 'classifier' ? listWorkflowClassifierOutcomes(node.config)
      .filter(outcome => !outcome.stops) : []
    const monitor = options.monitors?.has(node.id)
    return {
      id: node.id, title: node.label, detail: options.describe(node), x: node.x, y: node.y, ...styles[node.type],
      input: !monitor && node.type !== 'trigger', output: !monitor && (node.type !== 'classifier' || !!outcomes.length),
      selected: node.id === options.selectedNode, ports: outcomes.map(outcome => classifierOutcomeLabel(outcome, kind)),
      outcomes: outcomes.map(outcome => outcome.id),
    }
  })
  const byId = new Map(nodes.map(node => [node.id, node]))
  const links = options.connections.flatMap(edge => {
    const from = byId.get(edge.fromNodeId)
    const to = byId.get(edge.toNodeId)
    if (!from || !to) return []
    const port = edge.fromPort ? Math.max(0, from.outcomes.indexOf(edge.fromPort)) : 0
    return [{ id: edge.id, source: from.id, target: to.id, port, selected: edge.id === options.selectedLink,
      label: [from.title, from.ports[port], to.title].filter(Boolean).join(' → ') }]
  })
  return {
    id: 'canvas', kind: 'workflowCanvas', disabled, checked: panOnly,
    words: { zoomIn: t('zoomIn'), zoomOut: t('zoomOut'), reset: t('mobile.reset'), fit: t('fitView'),
      connect: t('mobile.connect') },
    diagram: { nodes: nodes.map(({ outcomes: _outcomes, ...node }) => node), links },
    run: input => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return
      const event = input as Record<string, unknown>
      const { action, id, port, target } = event
      if (action === 'center') {
        const point = coordinates(event)
        if (point) options.center(point)
        return
      }
      if (action === 'clear') { options.select(null); return }
      if (typeof id !== 'string') return
      if (action === 'link' && links.some(link => link.id === id)) { options.selectLink(id); return }
      const node = byId.get(id)
      if (!node) return
      if (action === 'select') { options.select(id); return }
      if (disabled || panOnly) return
      if (action === 'move') {
        const point = coordinates(event)
        if (point) options.move(id, point)
      } else if (action === 'connect' && node.output && typeof port === 'number' && Number.isInteger(port)
        && port >= 0 && port < Math.max(node.outcomes.length, 1)) {
        if (target === undefined) options.connect(id, node.outcomes[port])
        else if (typeof target === 'string' && byId.get(target)?.input) options.connect(id, node.outcomes[port], target)
      }
    },
  }
}
