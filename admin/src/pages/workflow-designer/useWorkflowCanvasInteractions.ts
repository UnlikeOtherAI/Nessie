import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type {
  Dispatch,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  SetStateAction,
} from 'react'
import { nodeThemes } from '../../lib/workflow-designer/constants'
import {
  getWorkflowConnectionLayouts,
  getDraftConnectionCandidate,
  getNodeInputAnchor,
  getNodeOutputAnchor,
  isInvalidWorkflowConnection,
} from '../../lib/workflow-designer/geometry'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowConnectionCandidate,
  WorkflowConnectionLayout,
  WorkflowDraftConnection,
  WorkflowHoveredHandle,
} from '../../lib/workflow-designer/types'
import type { CanvasPoint, WorkflowViewport } from '../../lib/workflow-designer/viewport'

/**
 * Dragging steps and drawing connections. Both happen in world coordinates:
 * a pointer's movement is divided by the zoom before it moves a step, and a
 * connection being drawn follows the pointer's world position, so the canvas
 * behaves the same at every zoom.
 */

type UseWorkflowCanvasInteractionsInput = {
  connections: WorkflowConnection[]
  setConnections: Dispatch<SetStateAction<WorkflowConnection[]>>
  nodes: WorkflowCanvasNode[]
  setNodes: Dispatch<SetStateAction<WorkflowCanvasNode[]>>
  setSelectedNodeId: Dispatch<SetStateAction<string | null>>
  /** The hand tool pans from anywhere, so a press on a step is not a drag then. */
  effectiveToolRef: MutableRefObject<'pan' | 'select'>
  /** The pointer's world position, read from the live viewport. */
  toWorld: (clientX: number, clientY: number) => CanvasPoint
  viewportRef: MutableRefObject<WorkflowViewport>
}

export type WorkflowNodeDragState = {
  moved: boolean
  nodeId: string
  originX: number
  originY: number
  pointerId: number
  startClientX: number
  startClientY: number
}

const DRAG_THRESHOLD = 3

export function useWorkflowGraphEdits({ nodes, connections, setNodes, setConnections }:
  Pick<UseWorkflowCanvasInteractionsInput, 'nodes' | 'connections' | 'setNodes' | 'setConnections'>) {
  const moveNode = useCallback((nodeId: string, x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    setNodes((current) => current.map((node) => node.id === nodeId
      ? { ...node, x: Math.round(x), y: Math.round(y) } : node))
  }, [setNodes])
  const connectNodes = useCallback((candidate: WorkflowConnectionCandidate) => {
    const source = nodes.find((node) => node.id === candidate.fromNodeId)
    const target = nodes.find((node) => node.id === candidate.toNodeId)
    if (!source || !target || target.type === 'trigger'
      || (source.type === 'classifier' ? !listWorkflowClassifierOutcomes(source.config)
        .some((outcome) => !outcome.stops && outcome.id === candidate.fromPort) : Boolean(candidate.fromPort))
      || isInvalidWorkflowConnection(candidate, connections)) return false
    setConnections((current) => isInvalidWorkflowConnection(candidate, current) ? current
      : [...current, { ...candidate, id: crypto.randomUUID() }])
    return true
  }, [connections, nodes, setConnections])

  return { moveNode, connectNodes }
}

export const useWorkflowCanvasInteractions = ({
  connections,
  setConnections,
  nodes,
  setNodes,
  setSelectedNodeId,
  effectiveToolRef,
  toWorld,
  viewportRef,
}: UseWorkflowCanvasInteractionsInput) => {
  const dragStateRef = useRef<WorkflowNodeDragState | null>(null)

  const [draftConnection, setDraftConnection] = useState<WorkflowDraftConnection | null>(null)
  const [hoveredHandle, setHoveredHandle] = useState<WorkflowHoveredHandle | null>(null)
  const [hoveredConnectionId, setHoveredConnectionId] = useState<string | null>(null)
  const [isDraggingNode, setIsDraggingNode] = useState(false)
  const selectNode = (nodeId: string) => {
    if (!nodes.some((node) => node.id === nodeId)) return false
    setSelectedNodeId(nodeId)
    return true
  }
  const { moveNode, connectNodes } = useWorkflowGraphEdits({ nodes, connections, setNodes, setConnections })

  const connectionLayouts = useMemo<WorkflowConnectionLayout[]>(
    () => getWorkflowConnectionLayouts(nodes, connections),
    [connections, nodes],
  )

  const invalidDraftTarget = useMemo(() => {
    if (!draftConnection || !hoveredHandle) {
      return null
    }

    if (hoveredHandle.kind === draftConnection.startHandleKind) {
      return hoveredHandle
    }

    const candidateConnection = getDraftConnectionCandidate(
      draftConnection,
      hoveredHandle,
    )
    if (!candidateConnection) {
      return null
    }

    if (isInvalidWorkflowConnection(candidateConnection, connections)) {
      return hoveredHandle
    }

    return null
  }, [connections, draftConnection, hoveredHandle])

  const finishDraftConnection = useCallback(
    (
      currentDraftConnection: WorkflowDraftConnection | null,
      currentHoveredHandle: WorkflowHoveredHandle | null,
    ) => {
      if (!currentDraftConnection) {
        return
      }

      const candidateConnection = getDraftConnectionCandidate(
        currentDraftConnection,
        currentHoveredHandle,
      )

      if (candidateConnection) connectNodes(candidateConnection)

      setDraftConnection(null)
      setHoveredHandle(null)
    },
    [connectNodes],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDraftConnection(null)
        setHoveredHandle(null)
        setHoveredConnectionId(null)
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  useEffect(() => {
    const handleDocumentClick = () => {
      if (!draftConnection) {
        return
      }

      finishDraftConnection(draftConnection, hoveredHandle)
    }

    const handleWindowBlur = () => {
      if (!draftConnection) {
        return
      }

      finishDraftConnection(draftConnection, hoveredHandle)
    }

    document.addEventListener('click', handleDocumentClick, true)
    window.addEventListener('blur', handleWindowBlur)

    return () => {
      document.removeEventListener('click', handleDocumentClick, true)
      window.removeEventListener('blur', handleWindowBlur)
    }
  }, [draftConnection, finishDraftConnection, hoveredHandle])

  useEffect(() => {
    const stopNodeDrag = (pointerId?: number) => {
      const dragState = dragStateRef.current
      if (!dragState) {
        return
      }

      if (typeof pointerId === 'number' && dragState.pointerId !== pointerId) {
        return
      }

      dragStateRef.current = null
      setIsDraggingNode(false)
    }

    const handlePointerMove = (event: PointerEvent) => {
      const dragState = dragStateRef.current

      if (dragState && dragState.pointerId === event.pointerId) {
        const dx = event.clientX - dragState.startClientX
        const dy = event.clientY - dragState.startClientY
        if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
          dragState.moved = true
        }
        if (dragState.moved) {
          const zoom = viewportRef.current.zoom
          moveNode(dragState.nodeId, dragState.originX + dx / zoom, dragState.originY + dy / zoom)
        }
      }

      if (draftConnection) {
        const hoveredHandleElement = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest('[data-workflow-node-id][data-workflow-handle-kind]')
        const nextHoveredHandle =
          hoveredHandleElement instanceof HTMLElement
            ? {
                kind: hoveredHandleElement.dataset.workflowHandleKind as
                  | 'input'
                  | 'output',
                nodeId: hoveredHandleElement.dataset.workflowNodeId ?? '',
                ...(hoveredHandleElement.dataset.workflowPort
                  ? { port: hoveredHandleElement.dataset.workflowPort }
                  : {}),
              }
            : null

        setHoveredHandle(
          nextHoveredHandle?.nodeId ? nextHoveredHandle : null,
        )

        const point = toWorld(event.clientX, event.clientY)
        setDraftConnection((currentDraft) =>
          currentDraft ? { ...currentDraft, x: point.x, y: point.y } : currentDraft,
        )
      }
    }

    const handlePointerUp = (event: PointerEvent) => {
      stopNodeDrag(event.pointerId)

      const target = event.target
      const releasedOverHandle =
        target instanceof Element &&
        target.closest('[data-workflow-handle-kind]')

      if (releasedOverHandle || hoveredHandle) {
        finishDraftConnection(draftConnection, hoveredHandle)
        return
      }

      setDraftConnection(null)
      setHoveredHandle(null)
    }

    const handlePointerCancel = (event: PointerEvent) => {
      stopNodeDrag(event.pointerId)
    }

    const handleWindowBlur = () => {
      stopNodeDrag()
    }

    document.addEventListener('pointermove', handlePointerMove)
    document.addEventListener('pointerup', handlePointerUp)
    document.addEventListener('pointercancel', handlePointerCancel)
    window.addEventListener('blur', handleWindowBlur)

    return () => {
      document.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerup', handlePointerUp)
      document.removeEventListener('pointercancel', handlePointerCancel)
      window.removeEventListener('blur', handleWindowBlur)
    }
  }, [draftConnection, hoveredHandle, finishDraftConnection, moveNode, toWorld, viewportRef])

  const handleNodePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => {
    if (event.button !== 0) {
      return
    }
    // Under the hand the press is the canvas's: it pans from the step.
    if (effectiveToolRef.current === 'pan') {
      return
    }

    const node = nodes.find((candidate) => candidate.id === nodeId)
    if (!node) {
      return
    }

    // The press bubbles on to the canvas: with the arrow its pan ignores
    // steps, and its long-press is how a step's own menu opens under a finger.
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // A synthetic pointer has no capture to take.
    }

    selectNode(nodeId)
    setIsDraggingNode(true)

    dragStateRef.current = {
      moved: false,
      nodeId,
      originX: node.x,
      originY: node.y,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
    }
  }

  const handleConnectionStart = (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => {
    event.preventDefault()
    event.stopPropagation()

    const node = nodes.find((candidate) => candidate.id === nodeId)
    if (!node) {
      return
    }

    const startAnchor =
      startHandleKind === 'input'
        ? getNodeInputAnchor(node)
        : getNodeOutputAnchor(node, port)
    const point = toWorld(event.clientX, event.clientY)

    setHoveredConnectionId(null)
    setHoveredHandle(null)
    setDraftConnection({
      color: nodeThemes[node.type].border,
      startHandleKind,
      startNodeId: nodeId,
      ...(port ? { startPort: port } : {}),
      startX: startAnchor.x,
      startY: startAnchor.y,
      x: point.x,
      y: point.y,
    })
  }

  const handleConnectionDelete = (connectionId: string) => {
    setConnections((currentConnections) =>
      currentConnections.filter((connection) => connection.id !== connectionId),
    )
    setHoveredConnectionId((currentHoveredConnectionId) =>
      currentHoveredConnectionId === connectionId ? null : currentHoveredConnectionId,
    )
  }

  return {
    dragStateRef,
    draftConnection,
    hoveredHandle,
    hoveredConnectionId,
    setHoveredConnectionId,
    isDraggingNode,
    connectionLayouts,
    invalidDraftTarget,
    handleNodePointerDown,
    handleConnectionStart,
    handleConnectionDelete,
    selectNode, moveNode, connectNodes,
  }
}
