import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { DeviceColour, Shot } from './content'
import { Desktop } from './device'
import { createScene, type SceneHandle } from './desktop3d-scene'
import { reportWebFault } from '../lib/error-reporting'

// The hero's desktop as a real 3D model (web/public/models/desktop.glb, CC BY 4.0
// — credited in the footer). three.js loads lazily so first paint never waits
// for it; until the model is ready, or where WebGL is unavailable, the SVG
// drawing shows instead. The model turns itself: tilted towards the copy in the
// hero, leaning after the pointer on hover, and flat in the full-screen view,
// where it can also be dragged round and a tap beside it dismisses the view.
// In the hero a fake cursor glides across the display and clicks to change the
// screenshot. The case takes the chosen colour, stands on a soft shadow, and its
// back carries the Nessie mark — a small Easter egg for whoever turns it round.

// A negative quarter turn about Y faces the screen to the viewer. Turning a
// little further leans its left edge away, towards the copy.
const flatAngle = -Math.PI / 2
const tiltedAngle = flatAngle - 0.42
const hoverAngle = flatAngle - 0.26
// Hover: how far the hero desktop leans after the pointer at the view's edge.
const wobbleYaw = 0.12
const wobblePitch = 0.06
// Dragging: radians per pixel, how far the model may tip, and how far a press
// may travel and still count as a tap.
const yawPerPixel = 0.01
const pitchPerPixel = 0.005
const maxPitch = 0.35
const tapSlop = 6
type Pose = 'tilted' | 'flat'

function angleFor(pose: Pose, hovered: boolean) {
  if (pose === 'flat') return flatAngle
  return hovered ? hoverAngle : tiltedAngle
}

type DeviceViewProps = {
  shot: Shot
  idPrefix: string
  pose: Pose
  colour: DeviceColour
  hovered?: boolean
  interactive?: boolean
  onDismiss?: () => void
}

type Drag = { x: number; y: number; yaw: number; pitch: number; onModel: boolean; moved: boolean }

export function DeviceView({
  shot,
  idPrefix,
  pose,
  colour,
  hovered = false,
  interactive = false,
  onDismiss,
}: DeviceViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const handle = useRef<SceneHandle | null>(null)
  const latest = useRef({ src: shot.src, angle: angleFor(pose, hovered), colour })
  const orientation = useRef({ yaw: angleFor(pose, hovered), pitch: 0 })
  const drag = useRef<Drag | null>(null)
  const [ready, setReady] = useState(false)

  latest.current = { src: shot.src, angle: angleFor(pose, hovered), colour }

  useEffect(() => {
    const element = host.current
    if (!element) return undefined
    let cancelled = false
    const showFallback = () => {
      handle.current?.dispose()
      handle.current = null
      if (!cancelled) setReady(false)
    }
    // Every view starts tilted, so the full-screen one visibly swings flat.
    void createScene(element, tiltedAngle, latest.current.colour, showFallback).then((scene) => {
      if (!scene) return
      if (cancelled) {
        scene.dispose()
        return
      }
      handle.current = scene
      scene.setShot(latest.current.src)
      scene.setAngle(latest.current.angle)
      scene.setColour(latest.current.colour)
      setReady(true)
    }).catch((error: unknown) => {
      if (cancelled) return
      reportWebFault(error, 'webgl', 'webgl_init')
      showFallback()
    })
    return () => {
      cancelled = true
      showFallback()
    }
  }, [])

  useEffect(() => {
    handle.current?.setShot(shot.src)
  }, [shot.src, ready])

  useEffect(() => {
    handle.current?.setColour(colour)
  }, [colour, ready])

  // The fake cursor belongs to the small hero display only.
  useEffect(() => {
    handle.current?.setCursorEnabled(!interactive)
  }, [interactive, ready])

  useEffect(() => {
    const yaw = angleFor(pose, hovered)
    orientation.current = { yaw, pitch: 0 }
    handle.current?.setAngle(yaw)
    handle.current?.setPitch(0)
  }, [pose, hovered, ready])

  // iPad Safari turns a touch into its own page pan or zoom — cancelling the
  // pointer stream — unless the touch is claimed with a non-passive listener.
  useEffect(() => {
    const element = host.current
    if (!interactive || !element) return undefined
    const claim = (event: TouchEvent) => event.preventDefault()
    element.addEventListener('touchstart', claim, { passive: false })
    element.addEventListener('touchmove', claim, { passive: false })
    return () => {
      element.removeEventListener('touchstart', claim)
      element.removeEventListener('touchmove', claim)
    }
  }, [interactive])

  // Hero hover: lean a little after the pointer.
  const onHoverMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hovered || !handle.current) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const y = ((event.clientY - rect.top) / rect.height) * 2 - 1
    handle.current.setAngle(angleFor(pose, true) + x * wobbleYaw)
    handle.current.setPitch(y * wobblePitch)
  }

  const onDragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!handle.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const onModel = handle.current.hitTest(event.clientX, event.clientY)
    drag.current = { x: event.clientX, y: event.clientY, ...orientation.current, onModel, moved: false }
    handle.current.setDragging(true)
  }

  const onDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start || !handle.current) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.hypot(dx, dy) > tapSlop) start.moved = true
    const yaw = start.yaw + dx * yawPerPixel
    const pitch = Math.max(-maxPitch, Math.min(maxPitch, start.pitch + dy * pitchPerPixel))
    orientation.current = { yaw, pitch }
    handle.current.setAngle(yaw)
    handle.current.setPitch(pitch)
  }

  // A tap that misses the model dismisses, wherever it lands in the view's box.
  const onDragEnd = () => {
    const ended = drag.current
    drag.current = null
    handle.current?.setDragging(false)
    if (ended && !ended.moved && !ended.onModel) onDismiss?.()
  }

  const onDragCancel = () => {
    drag.current = null
    handle.current?.setDragging(false)
  }

  const classes = ['n-device-view', ready && 'n-device-ready', interactive && 'n-device-draggable']
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      onPointerCancel={interactive ? onDragCancel : undefined}
      onPointerDown={interactive ? onDragStart : undefined}
      onPointerMove={interactive ? onDragMove : onHoverMove}
      onPointerUp={interactive ? onDragEnd : undefined}
      ref={host}
    >
      <Desktop idPrefix={idPrefix} shot={shot} tint={colour} />
    </div>
  )
}
