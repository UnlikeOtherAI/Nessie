/**
 * Facts about the dashboard grid that an author needs and the renderer fixes,
 * and how a message to a model names a widget.
 *
 * The size limits themselves stay in `@nessie/schemas`
 * (`DASHBOARD_WIDGET_SIZES`); this adds only what the row layout and the
 * design review share.
 */

import {
  WidgetDefinitionSchema,
  type DashboardWidgetKind,
  type WidgetDefinition,
} from '@nessie/schemas'

/** The renderer draws a grid row 32 px tall with a 12 px gap below it. */
const GRID_ROW_PX = 32
const GRID_GAP_PX = 12

/** A widget `rows` grid rows tall: 3 → 120, 4 → 164, 8 → 340. */
export const dashboardGridHeightPx = (rows: number): number =>
  rows * (GRID_ROW_PX + GRID_GAP_PX) - GRID_GAP_PX

/** The height a row takes when its author gives none. */
export const DASHBOARD_DEFAULT_WIDGET_HEIGHTS: Record<DashboardWidgetKind, number> = {
  stat: 4,
  status: 3,
  gauge: 5,
  timeseries: 8,
  bar: 8,
  donut: 8,
  scatter: 8,
  table: 10,
}

export type DashboardLayoutWidget = {
  id: string
  kind: DashboardWidgetKind
  title: string
}

export type DashboardDesignWidget = DashboardLayoutWidget & {
  /** Null when the stored spec no longer matches the widget contract. */
  definition: WidgetDefinition | null
}

/**
 * Reads stored widget rows into what the row layout and the design review
 * take. A row is untrusted: a spec that fails the contract keeps its place on
 * the grid under its kind, and the rules that read a definition skip it.
 */
export const readDashboardDesignWidgets = (
  stored: readonly { id: string; kind: string; spec: unknown }[],
): DashboardDesignWidget[] =>
  stored.map((widget) => {
    const parsed = WidgetDefinitionSchema.safeParse(widget.spec)
    const definition = parsed.success ? parsed.data : null
    const kind = definition?.kind ?? widget.kind as DashboardWidgetKind
    return { id: widget.id, kind, title: definition?.presentation.title ?? kind, definition }
  })

const TITLE_DISPLAY_LIMIT = 60

/** A title is data: it is always quoted, and shortened so a line stays short. */
export const quoteWidgetTitle = (title: string): string =>
  JSON.stringify(title.length > TITLE_DISPLAY_LIMIT ? `${title.slice(0, TITLE_DISPLAY_LIMIT - 1)}…` : title)

/** `"A"`, `"A" and "B"`, `"A", "B" and "C"`. */
export const listWidgetTitles = (widgets: readonly { title: string }[]): string => {
  const quoted = widgets.map((widget) => quoteWidgetTitle(widget.title))
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`
}
