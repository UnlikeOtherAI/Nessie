import { useRef, useState } from 'react'
import { WorkflowCanvas } from '../../src/components/features/workflow-designer/WorkflowCanvas'
import { useWorkflowCanvasInteractions } from '../../src/pages/workflow-designer/useWorkflowCanvasInteractions'
import { useWorkflowSiteAgent } from '../../src/pages/workflow-designer/useWorkflowSiteAgent'
import { buildClassifierPreset } from '../../src/lib/workflow-designer/classifier'
import type { WorkflowCanvasNode, WorkflowConnection } from '../../src/lib/workflow-designer/types'

/** Real renderer and gesture owner; only persistence is outside this focused graph fixture. */
export const WorkflowPortsFixture = () => {
  const root = useRef<HTMLDivElement | null>(null)
  const [nodes, setNodes] = useState<WorkflowCanvasNode[]>([
    { id: 'classifier-a', type: 'classifier', sourceId: 'classifier', label: 'First classifier',
      config: buildClassifierPreset('choice'), x: 50, y: 100 },
    { id: 'classifier-b', type: 'classifier', sourceId: 'classifier', label: 'Second classifier',
      config: buildClassifierPreset('choice'), x: 400, y: 100 },
    { id: 'target', type: 'transform', sourceId: 'transform', label: 'Visible target', config: {}, x: 750, y: 100 },
  ])
  const [connections, setConnections] = useState<WorkflowConnection[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const viewportRef = useRef({ x: 0, y: 0, zoom: 1 })
  const effectiveToolRef = useRef<'select' | 'pan'>('select')
  const canvas = useWorkflowCanvasInteractions({ nodes, setNodes, connections, setConnections,
    setSelectedNodeId, effectiveToolRef, viewportRef, toWorld: (x, y) => ({ x, y }) })
  const calls = useRef<unknown[]>([])
  useWorkflowSiteAgent(root, { enabled: true, nodes, connections, selectedNodeId,
    select: canvas.selectNode, move: canvas.moveNode, connect: canvas.connectNodes,
    remove: () => undefined, removeConnection: canvas.handleConnectionDelete,
    add: (afterNodeId, port) => { calls.current.push({ afterNodeId, port }) },
  })
  Object.assign(window, { __graphFixture: { nodes, connections, calls: calls.current } })
  return <div className="flex h-screen"><WorkflowCanvas canvasRef={root} nodes={nodes} connections={connections}
    connectionLayouts={canvas.connectionLayouts} draftConnection={canvas.draftConnection}
    hoveredHandle={canvas.hoveredHandle} hoveredConnectionId={canvas.hoveredConnectionId}
    setHoveredConnectionId={canvas.setHoveredConnectionId} invalidDraftTarget={canvas.invalidDraftTarget}
    selectedNodeId={selectedNodeId} stepRunsByNodeId={new Map()} dragStateRef={canvas.dragStateRef}
    onNodePointerDown={canvas.handleNodePointerDown} onConnectionStart={canvas.handleConnectionStart}
    onConnectionDelete={canvas.handleConnectionDelete} /></div>
}
