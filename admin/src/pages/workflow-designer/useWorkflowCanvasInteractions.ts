import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  WorkflowConnectionLayout,
  WorkflowDraftConnection,
  WorkflowHoveredHandle,
} from '../../lib/workflow-designer/types'
import type { CanvasPoint, WorkflowViewport } from '../../lib/workflow-designer/viewport'

/**
 * Dragging steps and drawing connections. Both happen in world coordinates:
 * a pointer's movement is divided by the zoom before it moves a step, and a
 * connection being drawn follows the pointer's world position, so the canvas
 * behaves the same at every zoom. A press on a step that never moved is a
 * tap, which the page uses to open the step's settings on a phone.
 */

type UseWorkflowCanvasInteractionsInput = {
  connections: WorkflowConnection[]
  setConnections: Dispatch<SetStateAction<WorkflowConnection[]>>
  nodes: WorkflowCanvasNode[]
  setNodes: Dispatch<SetStateAction<WorkflowCanvasNode[]>>
  setSelectedNodeId: Dispatch<SetStateAction<string | null>>
  onNodeTap?: (nodeId: string) => void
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

export const useWorkflowCanvasInteractions = ({
  connections,
  setConnections,
  nodes,
  setNodes,
  setSelectedNodeId,
  onNodeTap,
  toWorld,
  viewportRef,
}: UseWorkflowCanvasInteractionsInput) => {
  const dragStateRef = useRef<WorkflowNodeDragState | null>(null)

  const [draftConnection, setDraftConnection] = useState<WorkflowDraftConnection | null>(null)
  const [hoveredHandle, setHoveredHandle] = useState<WorkflowHoveredHandle | null>(null)
  const [hoveredConnectionId, setHoveredConnectionId] = useState<string | null>(null)
  const [isDraggingNode, setIsDraggingNode] = useState(false)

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

      if (
        candidateConnection &&
        !isInvalidWorkflowConnection(candidateConnection, connections)
      ) {
        setConnections((currentConnections) => {
          if (isInvalidWorkflowConnection(candidateConnection, currentConnections)) {
            return currentConnections
          }

          return [
            ...currentConnections,
            {
              fromNodeId: candidateConnection.fromNodeId,
              ...(candidateConnection.fromPort ? { fromPort: candidateConnection.fromPort } : {}),
              id: crypto.randomUUID(),
              toNodeId: candidateConnection.toNodeId,
            },
          ]
        })
      }

      setDraftConnection(null)
      setHoveredHandle(null)
    },
    [connections, setConnections],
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
    const stopNodeDrag = (pointerId?: number): WorkflowNodeDragState | null => {
      const dragState = dragStateRef.current
      if (!dragState) {
        return null
      }

      if (typeof pointerId === 'number' && dragState.pointerId !== pointerId) {
        return null
      }

      dragStateRef.current = null
      setIsDraggingNode(false)
      return dragState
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
          setNodes((currentNodes) =>
            currentNodes.map((node) =>
              node.id === dragState.nodeId
                ? {
                    ...node,
                    x: Math.round(dragState.originX + dx / zoom),
                    y: Math.round(dragState.originY + dy / zoom),
                  }
                : node,
            ),
          )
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
      const ended = stopNodeDrag(event.pointerId)
      if (ended && !ended.moved) {
        onNodeTap?.(ended.nodeId)
      }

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
  }, [draftConnection, hoveredHandle, finishDraftConnection, onNodeTap, setNodes, toWorld, viewportRef])

  const handleNodePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => {
    if (event.button !== 0) {
      return
    }

    const node = nodes.find((candidate) => candidate.id === nodeId)
    if (!node) {
      return
    }

    // The press bubbles on to the canvas: its pan ignores steps, and its
    // long-press is how a step's own menu opens under a finger.
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // A synthetic pointer has no capture to take.
    }

    setSelectedNodeId(nodeId)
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
  }
}
