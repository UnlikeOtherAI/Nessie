import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { BoardCardDisplayRecord } from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../../../lib/site-agent-element-refs'
import type { DropIntent } from './useKanbanDrag'

const ref = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})

/** The semantic move enters exactly the same drop owner as mouse, touch and keyboard dragging. */
export const useKanbanSiteAgent = (root: RefObject<HTMLDivElement | null>, input: {
  readOnly: boolean; tasks: Map<string, BoardCardDisplayRecord>
  columns: readonly { id: string; name: string }[]
  drop: (id: string, destination: DropIntent) => Promise<{ status: 'failed' | 'dispatched'; error?: string }>
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  const columnVersion = JSON.stringify(input.columns)
  useLayoutEffect(() => { refs.current.clear() }, [input.tasks, input.readOnly, columnVersion])
  const definition = (name: string, description: string, inputSchema: Record<string, unknown>,
    execute: SiteAgentCapabilityDefinition['execute'], readOnlyHint = false): SiteAgentCapabilityDefinition => ({
    name, description, inputSchema, execute,
    annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: true },
  })
  useSiteAgentCapabilities(root, [
    definition('kanban_inspect', 'Inspect only currently visible board columns, ticket cards and epic groups. '
      + 'Returns temporary move references that expire when board data refreshes. Scroll or expand to inspect additional items.', schema({}, []), () => {
      const element = root.current
      if (!element) return { status: 'failed', error: 'kanban_unavailable' }
      const columns = [...element.querySelectorAll<HTMLElement>('[data-kanban-column]')]
        .filter((column) => siteAgentElementInView(element, column)).flatMap((column) => {
          const record = input.columns.find((candidate) => candidate.id === column.dataset.kanbanColumn)
          return record ? [{ ref: refs.current.observe(column, 'data-kanban-column'), name: record.name }] : []
        })
      const tickets = [...element.querySelectorAll<HTMLElement>('[data-kanban-card]')]
        .filter((card) => siteAgentElementInView(element, card)).flatMap((card) => {
          const record = input.tasks.get(card.dataset.kanbanCard ?? '')
          return record ? [{ ref: refs.current.observe(card, 'data-kanban-card'),
            label: (record.title ?? record.purpose ?? '').slice(0, 200), nested: Boolean(record.parentTaskId) }] : []
        })
      const groups = [...element.querySelectorAll<HTMLElement>('[data-kanban-group]')]
        .filter((group) => siteAgentElementInView(element, group)).map((group) => ({
          ref: refs.current.observe(group, 'data-kanban-group'),
          label: group.querySelector('[data-kanban-group-open]')?.textContent?.trim().slice(0, 200) ?? '',
        }))
      return { status: 'observed', readOnly: input.readOnly, columns, tickets, groups }
    }, true),
    ...(input.readOnly ? [] : [definition('kanban_move', 'Move an inspected visible ticket before or after an inspected '
      + 'ticket/group, or inside a visible ticket/group. For a column target, use after to append to that column; '
      + 'inside is only for ticket/group targets. An epic group source can only reorder within its current column; '
      + 'move the epic ticket across columns through ticket details or the ticket API. Uses existing board rules. '
      + 'Inspect again after the board refreshes; dispatch alone does not prove the final visible state.',
    schema({ ref, targetRef: ref, placement: { enum: ['before', 'after', 'inside'] } }, ['ref', 'targetRef', 'placement']),
    async (args, options) => {
      const source = refs.current.resolve(root.current, args.ref, 'data-kanban-card')
        ?? refs.current.resolve(root.current, args.ref, 'data-kanban-group')
      const column = refs.current.resolve(root.current, args.targetRef, 'data-kanban-column')
      const target = column ?? refs.current.resolve(root.current, args.targetRef, 'data-kanban-card')
        ?? refs.current.resolve(root.current, args.targetRef, 'data-kanban-group')
      if (!source || !target || input.readOnly || options.signal.aborted) {
        return { status: 'failed', error: 'current_kanban_target_required' }
      }
      if (column && args.placement === 'inside') return { status: 'failed', error: 'kanban_group_target_required' }
      refs.current.clear()
      return input.drop(source, args.placement === 'inside' ? { kind: 'group', id: target }
        : { kind: 'edge', id: target, after: args.placement === 'after' })
    })]),
  ])
}
