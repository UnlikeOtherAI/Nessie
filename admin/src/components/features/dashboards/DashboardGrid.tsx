/**
 * The canvas: drag, drop, resize, reflow.
 *
 * This is the ONLY file that imports react-grid-layout. Confining it here keeps
 * the dependency swappable and stops grid concepts leaking into the renderers,
 * which know nothing about layout beyond filling the box they are given.
 *
 * Snapping is always on and every rect is validated server-side against the
 * same size limits, so a drag and an agent's move tool produce layouts from the
 * identical rule set — an agent cannot express a layout a person could not.
 *
 * v2 notes: `WidthProvider` is gone — width comes from the `useContainerWidth`
 * hook and is passed explicitly. The multi-breakpoint map is
 * `ResponsiveLayouts` rather than `Layouts`, compaction is a `compactor`
 * function instead of a `compactType` string, and drag/resize options moved
 * into `dragConfig`/`resizeConfig`.
 */

import { useMemo, useRef } from 'react'
import {
  Responsive,
  verticalCompactor,
  type Layout,
  type LayoutItem,
  type ResponsiveLayouts,
} from 'react-grid-layout'
import { useContainerWidth } from 'react-grid-layout/react'
import {
  DASHBOARD_GRID_COLUMNS,
  DASHBOARD_WIDGET_SIZES,
  DashboardLayoutSchema,
  type DashboardBreakpoint,
  type DashboardLayout,
  type DashboardWidgetKind,
} from '@nessie/schemas'
import 'react-grid-layout/css/styles.css'
import { useDashboardSiteAgent } from './useDashboardSiteAgent'

export const ROW_HEIGHT = 32
export const GRID_MARGIN: [number, number] = [12, 12]

/**
 * The twelve-column arrangement is the one an author composes, so it is the
 * one a laptop shows: with the navigation open a 1280px window leaves the
 * canvas about 920px, and at the old 1200px threshold nearly every desktop
 * reader got the eight-column fallback instead. Eight columns is for a
 * dashboard sharing its window with a conversation, and a tablet; the old
 * 768px threshold dropped that 740px canvas to the single phone column.
 */
const BREAKPOINT_PX: Record<DashboardBreakpoint, number> = { lg: 900, md: 600, sm: 0 }
/** The page owns the edge: the grid adds none, so widgets line up with the notes above them. */
const GRID_EDGE: [number, number] = [0, 0]

type DashboardGridProps = {
  layout: DashboardLayout
  widgetKinds: Map<string, DashboardWidgetKind>
  editable: boolean
  onLayoutChange?: (layout: DashboardLayout) => void
  /**
   * The layout a person's drag or resize ended on. `onLayoutChange` also
   * reports the grid's own compaction on mount, which nobody chose, so a save
   * listens here instead.
   */
  onLayoutCommit?: (layout: DashboardLayout) => void
  children: React.ReactNode
}

const toGridLayouts = (
  layout: DashboardLayout,
  widgetKinds: Map<string, DashboardWidgetKind>,
): ResponsiveLayouts<DashboardBreakpoint> => {
  const build = (breakpoint: DashboardBreakpoint): Layout =>
    layout[breakpoint].map((rect): LayoutItem => {
      const kind = widgetKinds.get(rect.widgetId)
      const size = kind ? DASHBOARD_WIDGET_SIZES[kind] : undefined
      return {
        i: rect.widgetId,
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        ...(size
          ? { minW: size.minW, minH: size.minH, maxW: size.maxW, maxH: size.maxH }
          : {}),
      }
    })
  return { lg: build('lg'), md: build('md'), sm: build('sm') }
}

const fromGridLayouts = (layouts: ResponsiveLayouts<DashboardBreakpoint>): DashboardLayout => {
  const read = (breakpoint: DashboardBreakpoint) =>
    (layouts[breakpoint] ?? []).map((item) => ({
      widgetId: item.i,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
    }))
  return { lg: read('lg'), md: read('md'), sm: read('sm') }
}

export const DashboardGrid = ({
  layout,
  widgetKinds,
  editable,
  onLayoutChange,
  onLayoutCommit,
  children,
}: DashboardGridProps) => {
  const layouts = useMemo(() => toGridLayouts(layout, widgetKinds), [layout, widgetKinds])
  const { width, containerRef } = useContainerWidth()
  const breakpoint: DashboardBreakpoint = width >= BREAKPOINT_PX.lg ? 'lg' : width >= BREAKPOINT_PX.md ? 'md' : 'sm'
  useDashboardSiteAgent(containerRef, { layout, widgetKinds, editable, breakpoint, commit: (rect) => {
    const next = toGridLayouts({ ...layout,
      [breakpoint]: layout[breakpoint].map((current) => current.widgetId === rect.widgetId ? rect : current),
    }, widgetKinds)
    next[breakpoint] = verticalCompactor.compact(next[breakpoint] ?? [], DASHBOARD_GRID_COLUMNS[breakpoint])
    const committed = DashboardLayoutSchema.parse(fromGridLayouts(next))
    // Calling change first would make the autosave owner see an unchanged commit and skip its write.
    if (onLayoutCommit) onLayoutCommit(committed)
    else onLayoutChange?.(committed)
  } })
  // A drag or resize reports its final layout synchronously from its stop
  // handler, so the flag is cleared only after that report has been read.
  const interacting = useRef(false)
  const startInteraction = () => { interacting.current = true }
  const endInteraction = () => { window.setTimeout(() => { interacting.current = false }, 0) }

  return (
    <div ref={containerRef}>
    <Responsive<DashboardBreakpoint>
      breakpoints={BREAKPOINT_PX}
      className="dashboard-canvas"
      cols={DASHBOARD_GRID_COLUMNS}
      // v2 takes a compactor function rather than a compactType string.
      compactor={verticalCompactor}
      containerPadding={GRID_EDGE}
      dragConfig={{
        enabled: editable,
        // Dragging is confined to an explicit handle so a click inside a table
        // or a chart tooltip cannot start a drag.
        handle: '.dashboard-widget-handle',
      }}
      layouts={layouts}
      margin={GRID_MARGIN}
      onDragStart={startInteraction}
      onDragStop={endInteraction}
      onLayoutChange={(_current, all) => {
        if (!editable) return
        const next = fromGridLayouts(all)
        if (interacting.current && onLayoutCommit) onLayoutCommit(next)
        else onLayoutChange?.(next)
      }}
      onResizeStart={startInteraction}
      onResizeStop={endInteraction}
      resizeConfig={{ enabled: editable, handles: ['se', 'e', 's'] }}
      rowHeight={ROW_HEIGHT}
      width={width}
    >
      {children}
    </Responsive>
    </div>
  )
}
