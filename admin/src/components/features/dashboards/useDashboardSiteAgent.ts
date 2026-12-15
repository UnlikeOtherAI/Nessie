import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { DASHBOARD_GRID_COLUMNS, DASHBOARD_WIDGET_SIZES, type DashboardBreakpoint,
  type DashboardLayout, type DashboardWidgetKind, type WidgetRect } from '@nessie/schemas'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../../lib/site-agent-element-refs'

const ref = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const failed = () => ({ status: 'failed', error: 'current_dashboard_target_required' })

/** The actual grid remains the sole layout/compaction owner on full pages and conversation surfaces. */
export const useDashboardSiteAgent = (root: RefObject<HTMLDivElement | null>, input: {
  layout: DashboardLayout; breakpoint: DashboardBreakpoint; editable: boolean
  widgetKinds: Map<string, DashboardWidgetKind>
  commit: (rect: WidgetRect) => void
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  const kindVersion = JSON.stringify([...input.widgetKinds])
  useLayoutEffect(() => { refs.current.clear() }, [input.layout, input.editable, kindVersion])
  const definition = (name: string, description: string, inputSchema: Record<string, unknown>,
    execute: SiteAgentCapabilityDefinition['execute'], readOnlyHint = false): SiteAgentCapabilityDefinition => ({
    name, description, inputSchema, execute,
    annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: true },
  })
  const change = (args: Record<string, unknown>, resize: boolean) => {
    const id = refs.current.resolve(root.current, args.ref)
    const current = input.layout[input.breakpoint].find((rect) => rect.widgetId === id)
    const kind = id ? input.widgetKinds.get(id) : null
    if (!input.editable || !id || !current || !kind) return failed()
    const next = { ...current, ...(resize ? { w: Number(args.w), h: Number(args.h) }
      : { x: Number(args.x), y: Number(args.y) }) }
    const limits = DASHBOARD_WIDGET_SIZES[kind]
    if (next.w < limits.minW || next.w > limits.maxW || next.h < limits.minH || next.h > limits.maxH
      || next.x + next.w > DASHBOARD_GRID_COLUMNS[input.breakpoint]) {
      return { status: 'failed', error: 'dashboard_layout_constraints' }
    }
    input.commit(next)
    refs.current.clear()
    return { status: 'dispatched' }
  }
  useSiteAgentCapabilities(root, [
    definition('dashboard_inspect', 'Inspect currently visible dashboard widgets and their current grid positions '
      + 'and size constraints. References are temporary; inspect again after editing.', schema({}, []), () => {
      const element = root.current
      if (!element) return failed()
      const widgets = [...element.querySelectorAll<HTMLElement>('[data-dashboard-widget-id]')]
        .filter((widget) => siteAgentElementInView(element, widget)).flatMap((widget) => {
          const id = widget.dataset.dashboardWidgetId
          const rect = input.layout[input.breakpoint].find((candidate) => candidate.widgetId === id)
          const kind = id ? input.widgetKinds.get(id) : null
          if (!rect || !kind) return []
          return [{ ref: refs.current.observe(widget, 'data-dashboard-widget-id'),
            label: widget.querySelector('[data-dashboard-widget-title]')?.textContent?.trim().slice(0, 200) ?? '',
            kind, x: rect.x, y: rect.y, w: rect.w, h: rect.h, limits: { ...DASHBOARD_WIDGET_SIZES[kind],
              maxW: Math.min(DASHBOARD_WIDGET_SIZES[kind].maxW, DASHBOARD_GRID_COLUMNS[input.breakpoint]) } }]
        })
      return { status: 'observed', editable: input.editable, columns: DASHBOARD_GRID_COLUMNS[input.breakpoint], widgets }
    }, true),
    ...(input.editable ? [
      definition('dashboard_move', 'Move an inspected visible widget in the current grid. Uses the same compaction '
        + 'and layout save as dragging. Dispatch does not prove server persistence.', schema({ ref,
        x: { type: 'integer', minimum: 0, maximum: 11 }, y: { type: 'integer', minimum: 0, maximum: 500 },
      }, ['ref', 'x', 'y']), (args) => change(args, false)),
      definition('dashboard_resize', 'Resize an inspected visible widget in the current grid within its displayed '
        + 'kind and column limits. Uses the existing resize/save owner.', schema({ ref,
        w: { type: 'integer', minimum: 1, maximum: 12 }, h: { type: 'integer', minimum: 1, maximum: 40 },
      }, ['ref', 'w', 'h']), (args) => change(args, true)),
    ] : []),
  ])
}
