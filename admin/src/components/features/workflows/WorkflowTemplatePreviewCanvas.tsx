import { useTranslation } from 'react-i18next'
import { useMemo, useRef } from 'react'

import type { WorkflowTemplateRecord } from '../../../lib/api-client'
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
} from '../../../lib/workflow-designer/constants'
import { getWorkflowConnectionLayouts } from '../../../lib/workflow-designer/geometry'
import {
  deriveWorkflowTreeConnections,
  hasWorkflowClassifier,
  parseWorkflowTemplate,
} from '../../../lib/workflow-designer/template-parsing'
import { layoutWorkflowTree } from '../../../lib/workflow-designer/tree-layout'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
} from '../../../lib/workflow-designer/types'
import { WorkflowCanvas } from '../workflow-designer/WorkflowCanvas'

const PREVIEW_GAP_X = 42
const PREVIEW_GAP_Y = 36
const PREVIEW_PADDING = 28
const PREVIEW_COLUMNS = 3
// The compact card's own height (`h-44`): a tree must fit it as well as the width.
const COMPACT_HEIGHT = 176

export const buildWorkflowPreviewGraph = (
  template: WorkflowTemplateRecord,
  stepTypeLabel: (type: string) => string = (type) => type.replace(/_/g, ' '),
): {
  connections: WorkflowConnection[]
  height: number
  nodes: WorkflowCanvasNode[]
  width: number
} => {
  const parsed = parseWorkflowTemplate(template.graph, template.triggers)
  const parsedById = new Map(parsed.nodes.map((node) => [node.id, node]))
  // The editable v1 canvas intentionally preserves executors it cannot edit
  // (for example message_send). A preview must still show every executable
  // step, especially a graph an agent has just authored.
  const graphNodes = template.graph.steps.map((step) =>
    parsedById.get(step.id) ?? {
      config: step.input ?? {},
      id: step.id,
      label: step.title?.trim() || stepTypeLabel(step.type),
      meta: step.type,
      sourceId: step.type,
      type: step.type === 'agent_task' ? 'agent' : step.type === 'transform' ? 'transform' : 'tool',
      x: 0,
      y: 0,
    } satisfies WorkflowCanvasNode,
  )
  // Triggers lead: the picture starts where the workflow does.
  const triggerNodes = parsed.nodes.filter((node) => node.type === 'trigger')
  // A workflow with a classifier is a tree, and is drawn as one: its paths
  // come from the steps themselves and each outcome gets its own row.
  if (hasWorkflowClassifier(template.graph.steps)) {
    const triggerIds = new Set(triggerNodes.map((node) => node.id))
    const connections = [
      ...parsed.connections.filter((connection) => triggerIds.has(connection.fromNodeId)),
      ...deriveWorkflowTreeConnections(
        template.graph.steps,
        new Set(template.graph.steps.map((step) => step.id)),
      ),
    ]
    const tree = layoutWorkflowTree([...triggerNodes, ...graphNodes], connections)
    return {
      connections,
      height: tree.height + PREVIEW_PADDING * 2,
      nodes: tree.nodes.map((node) => ({ ...node, x: node.x + PREVIEW_PADDING, y: node.y + PREVIEW_PADDING })),
      width: tree.width + PREVIEW_PADDING * 2,
    }
  }
  const nodes = [...triggerNodes, ...graphNodes].map((node, index) => ({
    ...node,
    x: PREVIEW_PADDING + (index % PREVIEW_COLUMNS) * (CANVAS_NODE_WIDTH + PREVIEW_GAP_X),
    y: PREVIEW_PADDING + Math.floor(index / PREVIEW_COLUMNS) * (CANVAS_NODE_HEIGHT + PREVIEW_GAP_Y),
  }))
  // The runner executes a graph as the saved sequence. Designer-authored
  // edges carry their layout; agent-authored graphs have no canvas-only edge
  // metadata, so the preview supplies that single executable chain.
  const graphNodeIds = new Set(nodes.map((node) => node.id))
  const designerConnections = template.graph.steps.flatMap((step) => {
    const input = step.input?.['workflowDesigner']
    const outgoing = input && typeof input === 'object' && !Array.isArray(input)
      ? (input as { outgoingNodeIds?: unknown }).outgoingNodeIds
      : undefined
    return Array.isArray(outgoing)
      ? outgoing.flatMap((toNodeId) =>
          typeof toNodeId === 'string' && graphNodeIds.has(toNodeId)
            ? [{ fromNodeId: step.id, id: `preview-${step.id}-${toNodeId}`, toNodeId }]
            : [])
      : []
  })
  const connections = designerConnections.length > 0
    ? designerConnections
    : nodes.slice(1).map((node, index) => ({
        fromNodeId: nodes[index]!.id,
        id: `preview-${nodes[index]!.id}-${node.id}`,
        toNodeId: node.id,
      }))
  const rows = Math.max(1, Math.ceil(nodes.length / PREVIEW_COLUMNS))
  return {
    connections,
    height: PREVIEW_PADDING * 2 + rows * CANVAS_NODE_HEIGHT + (rows - 1) * PREVIEW_GAP_Y,
    nodes,
    width: PREVIEW_PADDING * 2
      + Math.min(Math.max(nodes.length, 1), PREVIEW_COLUMNS) * CANVAS_NODE_WIDTH
      + Math.max(0, Math.min(nodes.length, PREVIEW_COLUMNS) - 1) * PREVIEW_GAP_X,
  }
}

/** The same canvas used by the editor, rendered without draggable controls. */
export const WorkflowTemplatePreviewCanvas = ({
  compact = false,
  template,
}: {
  compact?: boolean
  template: WorkflowTemplateRecord
}) => {
  const { t } = useTranslation('workflows')
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const graph = useMemo(
    () => buildWorkflowPreviewGraph(template, (type) =>
      t(`stepType.${type}`, { defaultValue: type.replace(/_/g, ' ') })),
    [t, template],
  )
  const connectionLayouts = useMemo(
    () => getWorkflowConnectionLayouts(graph.nodes, graph.connections),
    [graph],
  )
  const scale = compact ? Math.min(0.56, 480 / graph.width, COMPACT_HEIGHT / graph.height) : 1
  const dragStateRef = useRef<null>(null)

  return (
    <div
      aria-label={t('workflowDiagram', { name: template.name })}
      className={compact ? 'h-44 overflow-hidden rounded-[var(--radius-md)]' : 'overflow-auto'}
    >
      <div
        style={{
          height: graph.height * scale,
          width: graph.width * scale,
        }}
      >
        <WorkflowCanvas
          canvasRef={canvasRef}
          className={compact ? 'origin-top-left' : undefined}
          connections={graph.connections}
          connectionLayouts={connectionLayouts}
          dragStateRef={dragStateRef}
          draftConnection={null}
          hoveredConnectionId={null}
          hoveredHandle={null}
          invalidDraftTarget={null}
          nodes={graph.nodes}
          readOnly
          selectedNodeId={null}
          setHoveredConnectionId={() => undefined}
          stepRunsByNodeId={new Map()}
          style={{
            height: graph.height,
            transform: compact ? `scale(${scale})` : undefined,
            width: graph.width,
          }}
          onConnectionDelete={() => undefined}
          onConnectionStart={() => undefined}
          onNodePointerDown={() => undefined}
        />
      </div>
    </div>
  )
}
