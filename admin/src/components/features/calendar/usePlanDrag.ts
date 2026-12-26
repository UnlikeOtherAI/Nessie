import { useCallback, useState } from 'react'
import {
  MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors,
  type DndContextProps, type DragMoveEvent,
} from '@dnd-kit/core'

import { dayKey } from '../team-calendar/days'
import type { PlanEntry } from './plan-entries'
import { atMinute, DAY_MINUTES, movedTo, SNAP_MINUTES, snapMinutes, stretchedBy } from './plan-layout'

/** How tall an hour is drawn. */
export const HOUR_PX = 48
const PX_PER_MINUTE = HOUR_PX / 60

export type DraggedTicket = { id: string; title: string; projectId: string | null }
/** What is being dragged. */
export type PlanDragged =
  | { type: 'entry'; entry: PlanEntry }
  | { type: 'stretch'; entry: PlanEntry }
  | { type: 'ticket'; ticket: DraggedTicket; minutes: number }
/** What it can be dropped on: a day with hours, or a day alone. */
export type PlanDropzone = { type: 'hours' | 'day'; day: Date }
/** Where it would land if it were let go now. */
export type PlanLanding = { day: string; start: Date; end: Date; hours: boolean }

const landingOf = ({ active, over, delta }: Pick<DragMoveEvent, 'active' | 'over' | 'delta'>): PlanLanding | null => {
  const dragged = active.data.current as PlanDragged | undefined
  const zone = over?.data.current as PlanDropzone | undefined
  if (!dragged) return null
  if (dragged.type === 'stretch') {
    // An end is dragged down its own day, wherever the pointer wanders.
    const span = stretchedBy(dragged.entry, delta.y / PX_PER_MINUTE)
    return { day: dayKey(span.start), ...span, hours: true }
  }
  if (!zone) return null
  const day = dayKey(zone.day)
  if (dragged.type === 'entry') {
    const minutes = zone.type === 'hours' && !dragged.entry.allDay ? delta.y / PX_PER_MINUTE : 0
    return { day, ...movedTo(dragged.entry, zone.day, Math.abs(minutes) < SNAP_MINUTES / 2 ? 0 : minutes), hours: zone.type === 'hours' }
  }
  const top = active.rect.current.translated?.top
  const at = zone.type === 'hours' && top !== undefined && over
    ? Math.min(Math.max(snapMinutes((top - over.rect.top) / PX_PER_MINUTE), 0), DAY_MINUTES - SNAP_MINUTES) : 9 * 60
  const start = atMinute(zone.day, at)
  return { day, start, end: new Date(start.getTime() + dragged.minutes * 60_000), hours: zone.type === 'hours' }
}

/**
 * Dragging on the calendar: an entry to another time or day, its end up or
 * down, and a ticket onto a free hour. A mouse drags at once; a finger holds
 * first, so a swipe still scrolls. Everything a drag does is in the event's
 * own dialog too.
 */
export const usePlanDrag = ({ onMove, onPlan }: {
  onMove: (entry: PlanEntry, span: { start: Date; end: Date }) => void
  onPlan: (ticket: DraggedTicket, span: { start: Date; end: Date }) => void
}) => {
  const [dragged, setDragged] = useState<PlanDragged | null>(null)
  const [landing, setLanding] = useState<PlanLanding | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )
  const end = useCallback(() => { setDragged(null); setLanding(null) }, [])
  const context: DndContextProps = {
    sensors, collisionDetection: pointerWithin, autoScroll: { threshold: { x: 0, y: 0.15 } },
    onDragStart: ({ active }) => setDragged((active.data.current as PlanDragged | undefined) ?? null),
    onDragMove: (event) => setLanding((current) => {
      const next = landingOf(event)
      return current && next && current.day === next.day && current.start.getTime() === next.start.getTime()
        && current.end.getTime() === next.end.getTime() ? current : next
    }),
    onDragCancel: end,
    onDragEnd: (event) => {
      const target = landingOf(event)
      const subject = event.active.data.current as PlanDragged | undefined
      end()
      if (!target || !subject) return
      if (subject.type === 'ticket') onPlan(subject.ticket, target)
      else if (target.start.getTime() !== subject.entry.start.getTime()
        || target.end.getTime() !== subject.entry.end.getTime()) {
        onMove(subject.entry, target)
      }
    },
  }
  return { context, dragged, landing }
}
export type PlanDrag = Pick<ReturnType<typeof usePlanDrag>, 'dragged' | 'landing'>
