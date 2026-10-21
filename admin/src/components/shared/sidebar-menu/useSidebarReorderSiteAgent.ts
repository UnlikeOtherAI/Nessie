import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import type { SidebarMenuReorder } from './model'

/** Reorders only the current movable list through the same callback as the pointer/keyboard owner. */
export const useSidebarReorderSiteAgent = (root: RefObject<HTMLDivElement | null>, input: {
  reorder: SidebarMenuReorder; labels: Map<string, string>; disabledIds: string[]
  move: (from: string, to: string) => boolean
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  const location = useLocation()
  const version = JSON.stringify([input.reorder.ids, [...input.labels], input.disabledIds])
  useLayoutEffect(() => { refs.current.clear() }, [version, location.key])
  const annotations = (readOnlyHint: boolean) => ({ readOnlyHint,
    consequentialHint: !readOnlyHint, untrustedContentHint: true })
  useSiteAgentCapabilities(root, [{
    name: 'sidebar_order_inspect', description: 'Inspect currently visible movable sidebar rows. '
      + 'References stay within this list and expire when its data/order or the current page changes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: annotations(true),
    execute: () => {
      const element = root.current
      if (!element) return { status: 'failed', error: 'current_sidebar_list_required' }
      const rows = [...element.querySelectorAll<HTMLElement>('[data-sidebar-reorder-id]')]
        .filter((row) => input.reorder.ids.includes(row.dataset.sidebarReorderId ?? '')
          && row.dataset.sidebarReorderDisabled !== 'true' && siteAgentElementInView(element, row))
        .slice(0, 100).map((row) => ({ ref: refs.current.observe(row, 'data-sidebar-reorder-id'),
          label: (input.labels.get(row.dataset.sidebarReorderId!) ?? '').slice(0, 200) }))
      return { status: 'observed', rows }
    },
  }, {
    name: 'sidebar_order_move', description: 'Move an inspected movable row to the position of another inspected row '
      + 'in this same list. Uses the existing sidebar preference callback; inspect again after a change.',
    inputSchema: { type: 'object', properties: {
      ref: { type: 'string', minLength: 1, maxLength: 80 },
      toRef: { type: 'string', minLength: 1, maxLength: 80 },
    }, required: ['ref', 'toRef'], additionalProperties: false }, annotations: annotations(false),
    execute: (args) => {
      const from = refs.current.resolve(root.current, args.ref, 'data-sidebar-reorder-id')
      const to = refs.current.resolve(root.current, args.toRef, 'data-sidebar-reorder-id')
      if (!from || !to || !input.move(from, to)) return { status: 'failed', error: 'current_sidebar_rows_required' }
      refs.current.clear()
      return { status: 'dispatched' }
    },
  }])
}
