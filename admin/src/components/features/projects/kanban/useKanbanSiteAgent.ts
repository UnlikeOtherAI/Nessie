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
  columns: readonly { id: string; name: string; archived?: boolean }[]
  open: (task: { id: string }) => void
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
          const scroller = column.querySelector<HTMLElement>('[data-kanban-scroll]')
          return record ? [{ ref: refs.current.observe(column, 'data-kanban-column'), name: record.name, archived: Boolean(record.archived),
            canScrollUp: Boolean(scroller && scroller.scrollTop > 0),
            canScrollDown: Boolean(scroller && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1),
          }] : []
        })
      const tickets = [...element.querySelectorAll<HTMLElement>('[data-kanban-card]')]
        .filter((card) => siteAgentElementInView(element, card)).flatMap((card) => {
          const record = input.tasks.get(card.dataset.kanbanCard ?? '')
          return record ? [{ ref: refs.current.observe(card, 'data-kanban-card'),
            key: record.key ?? null, label: (record.title ?? record.purpose ?? '').slice(0, 200), nested: Boolean(record.parentTaskId) }] : []
        })
      const groups = [...element.querySelectorAll<HTMLElement>('[data-kanban-group]')]
        .filter((group) => siteAgentElementInView(element, group)).map((group) => ({
          ref: refs.current.observe(group, 'data-kanban-group'),
          label: group.querySelector('[data-kanban-group-open]')?.textContent?.trim().slice(0, 200) ?? '',
        }))
      return { status: 'observed', readOnly: input.readOnly, columns, tickets, groups }
    }, true),
    definition('kanban_open', 'Open an inspected ticket or epic group through its normal details entry point. Inspect again to operate its fields, '
      + 'assignment, comments, checklist and attachments through the visible controls.', schema({ ref }, ['ref']),
    (args, options) => {
      const id = refs.current.resolve(root.current, args.ref, 'data-kanban-card')
      const groupId = refs.current.resolve(root.current, args.ref, 'data-kanban-group')
      const groupOpen = groupId ? [...(root.current?.querySelectorAll<HTMLElement>('[data-kanban-group]') ?? [])]
        .find(group => group.dataset.kanbanGroup === groupId)?.querySelector<HTMLElement>('[data-kanban-group-open]') : null
      if ((!groupOpen && (!id || !input.tasks.has(id))) || options.signal.aborted) {
        return { status: 'failed', error: 'current_kanban_ticket_required' }
      }
      if (groupOpen) groupOpen.click()
      else input.open({ id: id! })
      refs.current.clear()
      return { status: 'dispatched' }
    }, true),
    definition('kanban_scroll', 'Scroll one inspected visible column to reach its other cards. Inspect again after '
      + 'scrolling; canScrollUp and canScrollDown indicate remaining cards. Use the board paging controls for other columns.',
    schema({ ref, direction: { enum: ['up', 'down'] }, amount: { type: 'integer', minimum: 1, maximum: 2000 } },
      ['ref', 'direction']), (args, options) => {
      const element = root.current
      const id = refs.current.resolve(element, args.ref, 'data-kanban-column')
      const column = element && [...element.querySelectorAll<HTMLElement>('[data-kanban-column]')]
        .find(candidate => candidate.dataset.kanbanColumn === id)
      const scroller = column?.querySelector<HTMLElement>('[data-kanban-scroll]')
      if (!element || !column || !scroller || !siteAgentElementInView(element, column) || options.signal.aborted) {
        return { status: 'failed', error: 'current_kanban_column_required' }
      }
      scroller.scrollBy({ top: (args.direction === 'up' ? -1 : 1) * Number(args.amount ?? 500), behavior: 'instant' })
      return { status: 'dispatched' }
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
      if (column && input.columns.find(candidate => candidate.id === column)?.archived) {
        return { status: 'failed', error: 'kanban_archived_destination_unavailable' }
      }
      if (column && args.placement === 'inside') return { status: 'failed', error: 'kanban_group_target_required' }
      refs.current.clear()
      return input.drop(source, args.placement === 'inside' ? { kind: 'group', id: target }
        : { kind: 'edge', id: target, after: args.placement === 'after' })
    })]),
  ])
}
