export type WorkflowPoint = { x: number; y: number }
export type WorkflowCamera = { zoom: number; offset: WorkflowPoint }
export type WorkflowBox = WorkflowPoint & { width: number; height: number }

export const origin = { x: 0, y: 0 }
export const defaultCamera: WorkflowCamera = { offset: origin, zoom: 1 }

export function contains(box: WorkflowBox, point: WorkflowPoint) {
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height
}

export function acceptsDrop(box: WorkflowBox, inlet: WorkflowPoint, point: WorkflowPoint, target: number) {
  return contains(box, point) || Math.hypot(point.x - inlet.x, point.y - inlet.y) <= target / 2
}

export function screen(camera: WorkflowCamera, point: WorkflowPoint): WorkflowPoint {
  return { x: camera.offset.x + point.x * camera.zoom, y: camera.offset.y + point.y * camera.zoom }
}

export function world(camera: WorkflowCamera, point: WorkflowPoint): WorkflowPoint {
  return { x: (point.x - camera.offset.x) / camera.zoom, y: (point.y - camera.offset.y) / camera.zoom }
}

export function scaled(camera: WorkflowCamera, value: number, pivot: WorkflowPoint): WorkflowCamera {
  const zoom = Math.max(0.2, Math.min(2, value))
  const focus = world(camera, pivot)
  return { zoom, offset: { x: pivot.x - focus.x * zoom, y: pivot.y - focus.y * zoom } }
}

export function fit(boxes: readonly WorkflowBox[], width: number, height: number, padding: number): WorkflowCamera {
  if (!boxes.length || width <= 0 || height <= 0) return defaultCamera
  const left = Math.min(...boxes.map(box => box.x))
  const right = Math.max(...boxes.map(box => box.x + box.width))
  const top = Math.min(...boxes.map(box => box.y))
  const bottom = Math.max(...boxes.map(box => box.y + box.height))
  const zoom = Math.max(0.2, Math.min(1, (width - padding * 2) / (right - left),
    (height - padding * 2) / (bottom - top)))
  return { zoom, offset: { x: (width - (left + right) * zoom) / 2, y: (height - (top + bottom) * zoom) / 2 } }
}
