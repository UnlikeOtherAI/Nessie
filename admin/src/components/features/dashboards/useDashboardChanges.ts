import { useEffect, useRef, useState } from 'react'
import type { DashboardDetailRecord } from '../../../facades/dashboards/hooks'
import { useReducedMotion } from '../../../navigation/reduced-motion'

export const changedDashboardWidgets = (
  previous: DashboardDetailRecord,
  current: DashboardDetailRecord,
): string[] => {
  if (previous.id !== current.id || previous.revision === current.revision) return []
  const signature = (dashboard: DashboardDetailRecord, id: string) => JSON.stringify({
    widget: dashboard.widgets.find((widget) => widget.id === id),
    layout: Object.values(dashboard.layout).map((rects) => rects.find((rect) => rect.widgetId === id)),
  })
  return current.widgets.filter((widget) => signature(previous, widget.id) !== signature(current, widget.id))
    .map((widget) => widget.id)
}

/** Follow committed revisions only; loading, reconnect replay and local drafts cannot move the reader. */
export const useDashboardChanges = (dashboard: DashboardDetailRecord | undefined, follow: boolean) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const previous = useRef<DashboardDetailRecord | undefined>(undefined)
  const [changedWidgetIds, setChangedWidgetIds] = useState<ReadonlySet<string>>(new Set())
  const reducedMotion = useReducedMotion()
  useEffect(() => {
    if (!changedWidgetIds.size) return undefined
    const timer = window.setTimeout(() => setChangedWidgetIds(new Set()), 2400)
    return () => window.clearTimeout(timer)
  }, [changedWidgetIds])
  useEffect(() => {
    if (!dashboard) return undefined
    const changed = previous.current ? changedDashboardWidgets(previous.current, dashboard) : []
    previous.current = dashboard
    if (!changed.length) return undefined
    setChangedWidgetIds(new Set(changed))
    const frame = requestAnimationFrame(() => {
      if (!follow) return
      const container = containerRef.current
      const target = container?.querySelector<HTMLElement>(`[data-dashboard-widget-id="${changed[0]}"]`)
      if (!container || !target) return
      const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
      container.scrollTo({ top: Math.max(0, top - 24), behavior: reducedMotion ? 'instant' : 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [dashboard, follow, reducedMotion])
  return { containerRef, changedWidgetIds }
}
