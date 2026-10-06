import type { WorkflowCanvasNode } from './types'
import { CANVAS_NODE_HEIGHT, CANVAS_NODE_WIDTH } from './constants'
import { getNodeHeight } from './geometry'

/**
 * The canvas viewport: where the world sits on the screen and how large it is
 * drawn. A node's `x`/`y` are world coordinates and never change when the
 * person pans or zooms; the viewport alone maps them onto the screen
 * (`screen = world × zoom + offset`). Every rule about moving around the
 * canvas is a pure function here so the hook that listens to the wheel, the
 * pointer and the keyboard only has to decide which one to call.
 */

export type WorkflowViewport = { x: number; y: number; zoom: number }

/** The pointer tool: the arrow selects and drags steps, the hand moves the canvas. */
export type CanvasTool = 'pan' | 'select'

export type CanvasSize = { height: number; width: number }

export type CanvasPoint = { x: number; y: number }

/**
 * The zoom range. Below two fifths a step is a sliver and its name is gone;
 * above twice three steps no longer fit a laptop window abreast. Both ends are
 * limits a person can feel, not a point the canvas would ever reach on its own.
 */
export const MIN_ZOOM = 0.4
export const MAX_ZOOM = 2

/** One press of the zoom controls, one notch of a mouse wheel. */
export const ZOOM_STEP = 1.25

/** Room left around the steps when the canvas fits them into view, in screen pixels. */
export const FIT_PADDING = 48

export const IDENTITY_VIEWPORT: WorkflowViewport = { x: 0, y: 0, zoom: 1 }

export const clampZoom = (zoom: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export const screenToWorld = (viewport: WorkflowViewport, point: CanvasPoint): CanvasPoint => ({
  x: (point.x - viewport.x) / viewport.zoom,
  y: (point.y - viewport.y) / viewport.zoom,
})

export const worldToScreen = (viewport: WorkflowViewport, point: CanvasPoint): CanvasPoint => ({
  x: point.x * viewport.zoom + viewport.x,
  y: point.y * viewport.zoom + viewport.y,
})

export const panViewport = (viewport: WorkflowViewport, dx: number, dy: number): WorkflowViewport => ({
  ...viewport,
  x: viewport.x + dx,
  y: viewport.y + dy,
})

/**
 * Zoom so that the world point under `pivot` (a screen point relative to the
 * canvas) stays under it — the way a pinch keeps what is between the fingers
 * where the fingers are, and a wheel zooms around the pointer.
 */
export const zoomViewportAt = (
  viewport: WorkflowViewport,
  nextZoom: number,
  pivot: CanvasPoint,
): WorkflowViewport => {
  const zoom = clampZoom(nextZoom)
  const world = screenToWorld(viewport, pivot)
  return {
    x: pivot.x - world.x * zoom,
    y: pivot.y - world.y * zoom,
    zoom,
  }
}

/**
 * A mouse wheel notch is about 100 units and zooms one step; a trackpad pinch
 * arrives as many small ctrl-wheel events and zooms smoothly by the same curve.
 */
export const wheelZoomFactor = (deltaY: number): number => ZOOM_STEP ** (-deltaY / 100)

export const canvasCenter = (size: CanvasSize): CanvasPoint => ({
  x: size.width / 2,
  y: size.height / 2,
})

export type NodesBounds = {
  height: number
  maxX: number
  maxY: number
  minX: number
  minY: number
  width: number
}

export const getNodesBounds = (nodes: WorkflowCanvasNode[]): NodesBounds | null => {
  if (nodes.length === 0) {
    return null
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + CANVAS_NODE_WIDTH)
    maxY = Math.max(maxY, node.y + getNodeHeight(node))
  }
  return { height: maxY - minY, maxX, maxY, minX, minY, width: maxX - minX }
}

/**
 * Show every step at once: the largest zoom at which they all fit with
 * `padding` around them, centred — but never larger than life, so a workflow
 * of two steps is not blown up to fill a wide screen. When even the floor
 * cannot show it all, the view starts at the beginning — the left end, where
 * the trigger is — so a person reads from the start and pans right.
 */
export const fitViewport = (
  nodes: WorkflowCanvasNode[],
  size: CanvasSize,
  padding = FIT_PADDING,
): WorkflowViewport => {
  const bounds = getNodesBounds(nodes)
  if (!bounds || size.width <= 0 || size.height <= 0) {
    return IDENTITY_VIEWPORT
  }
  const available = {
    height: Math.max(1, size.height - padding * 2),
    width: Math.max(1, size.width - padding * 2),
  }
  const needed = Math.min(available.width / bounds.width, available.height / bounds.height)
  const zoom = Math.min(1, clampZoom(needed))
  const fitsWidth = bounds.width * zoom <= available.width
  return {
    x: fitsWidth
      ? (size.width - bounds.width * zoom) / 2 - bounds.minX * zoom
      : padding - bounds.minX * zoom,
    y: (size.height - bounds.height * zoom) / 2 - bounds.minY * zoom,
    zoom,
  }
}

/** Back to 1:1 around the middle of the canvas, so what was in view stays near it. */
export const resetViewportZoom = (viewport: WorkflowViewport, size: CanvasSize): WorkflowViewport =>
  zoomViewportAt(viewport, 1, canvasCenter(size))

export const zoomViewportBy = (
  viewport: WorkflowViewport,
  factor: number,
  size: CanvasSize,
): WorkflowViewport => zoomViewportAt(viewport, viewport.zoom * factor, canvasCenter(size))

/**
 * Where a new step lands: the middle of what the person is looking at, in
 * world coordinates, with the node's own size taken off so it is centred.
 * `offset` steps successive additions apart so they never stack exactly.
 */
export const insertionPoint = (
  viewport: WorkflowViewport,
  size: CanvasSize,
  offset: number,
): CanvasPoint => {
  const center = screenToWorld(viewport, canvasCenter(size))
  return {
    x: Math.round(center.x - CANVAS_NODE_WIDTH / 2 + offset),
    y: Math.round(center.y - CANVAS_NODE_HEIGHT / 2 + offset),
  }
}

export const zoomPercent = (zoom: number): number => Math.round(zoom * 100)

/**
 * The smallest pan that brings a step inside the canvas with `padding` around
 * it, or the viewport unchanged when it already is — what selecting a step
 * does once its settings have taken part of the canvas.
 */
export const panToShowNode = (
  viewport: WorkflowViewport,
  node: WorkflowCanvasNode,
  size: CanvasSize,
  padding = FIT_PADDING / 2,
): WorkflowViewport => {
  const topLeft = worldToScreen(viewport, { x: node.x, y: node.y })
  const bottomRight = worldToScreen(viewport, {
    x: node.x + CANVAS_NODE_WIDTH,
    y: node.y + getNodeHeight(node),
  })
  let dx = 0
  let dy = 0
  if (topLeft.x < padding) dx = padding - topLeft.x
  else if (bottomRight.x > size.width - padding) dx = size.width - padding - bottomRight.x
  if (topLeft.y < padding) dy = padding - topLeft.y
  else if (bottomRight.y > size.height - padding) dy = size.height - padding - bottomRight.y
  return dx === 0 && dy === 0 ? viewport : panViewport(viewport, dx, dy)
}
