import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { TaskDependencyTicket } from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../../../lib/site-agent-element-refs'

const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})

/**
 * Page tools for an open ticket's dependencies: read them, add one by its key,
 * remove one. Each enters the handler behind the section's own controls, so a
 * refusal shows where a person's would.
 */
export const useTaskDependenciesSiteAgent = (root: RefObject<HTMLElement | null>, input: {
  canEdit: boolean
  dependencies: readonly TaskDependencyTicket[]
  blocking: readonly TaskDependencyTicket[]
  addByKey: (key: string) => Promise<string | null>
  remove: (dependsOnTaskId: string) => void
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  useLayoutEffect(() => { refs.current.clear() }, [input.dependencies, input.canEdit])
  const definition = (name: string, description: string, inputSchema: Record<string, unknown>,
    execute: SiteAgentCapabilityDefinition['execute'], readOnlyHint = false): SiteAgentCapabilityDefinition => ({
    name, description, inputSchema, execute,
    annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: true },
  })
  const facts = (ticket: TaskDependencyTicket) => ({
    key: ticket.key, title: ticket.title, status: ticket.status, column: ticket.columnName,
  })
  useSiteAgentCapabilities(root, [
    definition('ticket_dependencies_inspect', 'Inspect what the open ticket depends on and which tickets wait '
      + 'for it: each one’s key, title, status and column, and a temporary reference for each visible '
      + 'dependency. References expire when the dependencies change.', schema({}, []), () => {
      const element = root.current
      if (!element) return { status: 'failed', error: 'ticket_dependencies_unavailable' }
      const dependencies = [...element.querySelectorAll<HTMLElement>('[data-task-dependency]')]
        .filter((row) => siteAgentElementInView(element, row, true)).flatMap((row) => {
          const ticket = input.dependencies.find((entry) => entry.id === row.dataset.taskDependency)
          return ticket ? [{ ref: refs.current.observe(row, 'data-task-dependency'), ...facts(ticket) }] : []
        })
      return { status: 'observed', readOnly: !input.canEdit, dependencies, blocking: input.blocking.map(facts) }
    }, true),
    ...(input.canEdit ? [
      definition('ticket_dependency_add', 'Make the open ticket depend on another ticket, named by its key such '
        + 'as ERP-42. A dependency that would make a circle is refused.',
      schema({ key: { type: 'string', minLength: 1, maxLength: 40 } }, ['key']), async (args, options) => {
        if (typeof args.key !== 'string' || options.signal.aborted) {
          return { status: 'failed', error: 'ticket_key_required' }
        }
        const error = await input.addByKey(args.key)
        return error ? { status: 'failed', error } : { status: 'dispatched' }
      }),
      definition('ticket_dependency_remove', 'Remove one inspected dependency from the open ticket, as its '
        + 'Remove button does. Inspect again to confirm.',
      schema({ ref: { type: 'string', minLength: 1, maxLength: 80 } }, ['ref']), (args, options) => {
        const id = refs.current.resolve(root.current, args.ref, 'data-task-dependency')
        if (!id || !input.dependencies.some((entry) => entry.id === id) || options.signal.aborted) {
          return { status: 'failed', error: 'current_ticket_dependency_required' }
        }
        input.remove(id)
        return { status: 'dispatched' }
      }),
    ] : []),
  ])
}
