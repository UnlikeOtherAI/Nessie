import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react'
import { useViewport } from '../../hooks/useViewport'
import {
  fitViewport,
  IDENTITY_VIEWPORT,
  insertionPoint,
  panToShowNode,
  panViewport,
  resetViewportZoom,
  screenToWorld,
  wheelZoomFactor,
  ZOOM_STEP,
  zoomViewportAt,
  zoomViewportBy,
} from '../../lib/workflow-designer/viewport'
import type {
  CanvasPoint,
  CanvasSize,
  CanvasTool,
  WorkflowViewport,
} from '../../lib/workflow-designer/viewport'
import type { WorkflowCanvasNode } from '../../lib/workflow-designer/types'

/**
 * Moving around the canvas (docs/standards/workflow-designer.md → "The canvas
 * moves, the steps do not"). The wheel pans and, with Ctrl or ⌘, zooms around
 * the pointer; a trackpad pinch arrives the same way (and as Safari's gesture
 * events); two fingers on the canvas pinch. The pointer's press is decided by
 * the **tool**: with the arrow (Select, the default) a press on a step is the
 * step's — it selects and drags it — and a press on the background does
 * nothing but, released without moving, clear the selection; with the hand
 * (Move around) a press anywhere pans and no step is grabbed. Space held is
 * the hand for as long as it is held, the middle button always pans, and a
 * finger on the background pans in either tool, since a phone has no wheel.
 * `V` and `H` pick the tools; `+`, `-`, `0` (back to 1:1) and `1` (fit) work
 * while the canvas has focus. The first time steps appear the canvas fits
 * them into view.
 *
 * The wheel listener is attached natively: React registers `onWheel` as
 * passive, so its `preventDefault` could not stop the page zooming.
 */

type UseWorkflowViewportInput = {
  canvasRef: RefObject<HTMLDivElement | null>
  nodes: WorkflowCanvasNode[]
  /** A background press that did not become a pan — the canvas was clicked. */
  onBackgroundClick: () => void
  onStepTap?: (id: string) => void
}

type PressState = {
  step?: string
  moved: boolean
  originX: number
  originY: number
  /** Whether this press moves the canvas; a Select press only watches for a click. */
  pans: boolean
  pointerId: number
  startX: number
  startY: number
}

type PinchState = { center: CanvasPoint; distance: number }

const PAN_THRESHOLD = 3

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))

/** A step's name is its keyboard button, but still part of the card for dragging and panning. */
const isPressable = (target: EventTarget | null): boolean =>
  target instanceof Element
  && !target.closest('[data-workflow-connection], [data-connection-delete-id], [data-workflow-canvas-control], '
    + 'button:not([data-workflow-step-name]), a')

const isStep = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-workflow-node-id]') !== null

const pointerPair = (pointers: Map<number, CanvasPoint>): PinchState | null => {
  const [first, second] = [...pointers.values()]
  if (!first || !second) return null
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
  }
}

export const useWorkflowViewport = ({
  canvasRef,
  nodes,
  onBackgroundClick,
  onStepTap,
}: UseWorkflowViewportInput) => {
  const [viewport, setViewport] = useState<WorkflowViewport>(IDENTITY_VIEWPORT)
  const [isPanning, setIsPanning] = useState(false)
  const { capabilities: { coarsePointer } } = useViewport()
  const [tool, setTool] = useState<CanvasTool>(coarsePointer ? 'pan' : 'select')
  const [spaceHeld, setSpaceHeld] = useState(false)
  const viewportRef = useRef(viewport)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  // The tool a press is decided by: the hand, or the arrow with Space held.
  const effectiveTool: CanvasTool = tool === 'pan' || spaceHeld ? 'pan' : 'select'
  const effectiveToolRef = useRef<CanvasTool>(effectiveTool)
  effectiveToolRef.current = effectiveTool
  const fittedRef = useRef(false)
  const pointersRef = useRef(new Map<number, CanvasPoint>())
  const pressRef = useRef<PressState | null>(null)
  const pinchRef = useRef<PinchState | null>(null)

  const update = useCallback(
    (next: WorkflowViewport | ((current: WorkflowViewport) => WorkflowViewport)) => {
      const value = typeof next === 'function' ? next(viewportRef.current) : next
      viewportRef.current = value
      setViewport(value)
    },
    [],
  )

  const canvasSize = useCallback((): CanvasSize => {
    const element = canvasRef.current
    return element
      ? { height: element.clientHeight, width: element.clientWidth }
      : { height: 0, width: 0 }
  }, [canvasRef])

  const canvasPoint = useCallback(
    (clientX: number, clientY: number): CanvasPoint => {
      const bounds = canvasRef.current?.getBoundingClientRect()
      return bounds
        ? { x: clientX - bounds.left, y: clientY - bounds.top }
        : { x: clientX, y: clientY }
    },
    [canvasRef],
  )

  // The first steps to appear — a loaded workflow, a restored draft — are
  // fitted into view once. A canvas that starts empty keeps 1:1.
  useEffect(() => {
    if (fittedRef.current || nodes.length === 0) return
    const size = canvasSize()
    if (size.width === 0) return
    fittedRef.current = true
    update(fitViewport(nodes, size))
  }, [canvasSize, nodes, update])

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return undefined

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = element.getBoundingClientRect()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1
      const deltaX = event.deltaX * unit
      const deltaY = event.deltaY * unit
      if (event.ctrlKey || event.metaKey) {
        const pivot = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
        update((current) =>
          zoomViewportAt(current, current.zoom * wheelZoomFactor(deltaY), pivot),
        )
        return
      }
      if (event.shiftKey && deltaX === 0) {
        update((current) => panViewport(current, -deltaY, 0))
        return
      }
      update((current) => panViewport(current, -deltaX, -deltaY))
    }

    // Safari reports a trackpad pinch as gesture events with a running scale.
    let gestureStartZoom = 1
    const handleGestureStart = (event: Event) => {
      event.preventDefault()
      gestureStartZoom = viewportRef.current.zoom
    }
    const handleGestureChange = (event: Event) => {
      event.preventDefault()
      const gesture = event as Event & { clientX: number; clientY: number; scale: number }
      const bounds = element.getBoundingClientRect()
      const pivot = { x: gesture.clientX - bounds.left, y: gesture.clientY - bounds.top }
      update((current) => zoomViewportAt(current, gestureStartZoom * gesture.scale, pivot))
    }

    element.addEventListener('wheel', handleWheel, { passive: false })
    element.addEventListener('gesturestart', handleGestureStart)
    element.addEventListener('gesturechange', handleGestureChange)
    return () => {
      element.removeEventListener('wheel', handleWheel)
      element.removeEventListener('gesturestart', handleGestureStart)
      element.removeEventListener('gesturechange', handleGestureChange)
    }
  }, [canvasRef, update])

  // The tool keys work anywhere a person is not typing: V and H pick a tool,
  // Space is the hand while it is held.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditable(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === ' ') {
        // Space activates a focused connector. After fitting or zooming the
        // canvas, holding Space must still pan from the last toolbar control.
        if (event.target instanceof Element && event.target.closest('[data-workflow-handle-kind]')) return
        if (!event.repeat) setSpaceHeld(true)
        event.preventDefault()
        return
      }
      if (event.key === 'v' || event.key === 'V') setTool('select')
      if (event.key === 'h' || event.key === 'H') setTool('pan')
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') setSpaceHeld(false)
    }
    const handleBlur = () => setSpaceHeld(false)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
    }
  }, [])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isPressable(event.target)) return
    if (event.button !== 0 && event.button !== 1) return
    const onStep = isStep(event.target)
    const hand = effectiveToolRef.current === 'pan'
    // A press that moves the canvas: the hand anywhere, the middle button, a
    // finger on the background. Any other press on a step is the step's own.
    const pans = hand || event.button === 1 || (event.pointerType === 'touch' && !onStep)
    if (onStep && !pans) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // A synthetic pointer has no capture to take.
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointersRef.current.size >= 2) {
      pressRef.current = null
      setIsPanning(false)
      pinchRef.current = pointerPair(pointersRef.current)
      return
    }
    pressRef.current = {
      step: event.target instanceof Element ? event.target.closest<HTMLElement>('[data-workflow-node-id]')?.dataset.workflowNodeId : undefined,
      moved: false,
      originX: viewportRef.current.x,
      originY: viewportRef.current.y,
      pans,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })

    const pinch = pinchRef.current
    if (pinch) {
      const next = pointerPair(pointers)
      if (!next) return
      const pivot = canvasPoint(next.center.x, next.center.y)
      update((current) =>
        panViewport(
          zoomViewportAt(current, current.zoom * (next.distance / pinch.distance), pivot),
          next.center.x - pinch.center.x,
          next.center.y - pinch.center.y,
        ),
      )
      pinchRef.current = next
      return
    }

    const press = pressRef.current
    if (!press || press.pointerId !== event.pointerId) return
    const dx = event.clientX - press.startX
    const dy = event.clientY - press.startY
    if (!press.moved) {
      if (Math.hypot(dx, dy) < PAN_THRESHOLD) return
      press.moved = true
      if (press.pans) setIsPanning(true)
    }
    if (press.pans) update((current) => ({ ...current, x: press.originX + dx, y: press.originY + dy }))
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    if (!pointers.has(event.pointerId)) return
    pointers.delete(event.pointerId)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (pinchRef.current) {
      // Lifting one finger ends the pinch; the other finger does not start a pan.
      if (pointers.size < 2) pinchRef.current = null
      return
    }
    const press = pressRef.current
    if (!press || press.pointerId !== event.pointerId) return
    pressRef.current = null
    setIsPanning(false)
    // A click on the background — with either tool — clears the selection.
    if (!press.moved && event.type === 'pointerup' && event.button === 0) {
      if (press.step) onStepTap?.(press.step)
      else onBackgroundClick()
    }
  }

  const zoomIn = useCallback(
    () => update((current) => zoomViewportBy(current, ZOOM_STEP, canvasSize())),
    [canvasSize, update],
  )
  const zoomOut = useCallback(
    () => update((current) => zoomViewportBy(current, 1 / ZOOM_STEP, canvasSize())),
    [canvasSize, update],
  )
  const resetZoom = useCallback(
    () => update((current) => resetViewportZoom(current, canvasSize())),
    [canvasSize, update],
  )
  const fit = useCallback(
    () => update(fitViewport(nodesRef.current, canvasSize())),
    [canvasSize, update],
  )

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isEditable(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
    switch (event.key) {
      case '+':
      case '=':
        zoomIn()
        break
      case '-':
        zoomOut()
        break
      case '0':
        resetZoom()
        break
      case '1':
        fit()
        break
      default:
        return
    }
    event.preventDefault()
  }

  /** The least pan that brings a step into view — what selecting one does. */
  const ensureNodeVisible = useCallback(
    (node: WorkflowCanvasNode) => update((current) => panToShowNode(current, node, canvasSize())),
    [canvasSize, update],
  )

  /** Where a new step lands: the middle of the view, in world coordinates. */
  const getInsertionPoint = useCallback(
    (offset: number) => insertionPoint(viewportRef.current, canvasSize(), offset),
    [canvasSize],
  )

  /** A pointer position as a world coordinate. */
  const toWorld = useCallback(
    (clientX: number, clientY: number): CanvasPoint =>
      screenToWorld(viewportRef.current, canvasPoint(clientX, clientY)),
    [canvasPoint],
  )

  return {
    canvasProps: {
      onKeyDown: handleKeyDown,
      onPointerCancel: handlePointerEnd,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerEnd,
      tabIndex: 0,
    },
    /** The tool a press is decided by right now: the hand, or the arrow with Space held. */
    effectiveTool,
    effectiveToolRef,
    ensureNodeVisible,
    fit,
    getInsertionPoint,
    isPanning,
    resetZoom,
    setTool,
    tool,
    toWorld,
    viewport,
    viewportRef,
    zoomIn,
    zoomOut,
  }
}
