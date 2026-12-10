import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { TaskEvalRecord } from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../../../lib/site-agent-element-refs'

const ref = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})

/**
 * Page tools for an open ticket's Evals: read them, tick or untick one, add
 * one. Each enters the same handler as the tick box and the Add button, so it
 * saves through the section's one queue; references are temporary and expire
 * when the evals change.
 */
export const useTaskEvalsSiteAgent = (root: RefObject<HTMLElement | null>, input: {
  canEdit: boolean
  evals: readonly TaskEvalRecord[]
  check: (evalId: string, checked: boolean) => void
  add: (title: string) => void
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  useLayoutEffect(() => { refs.current.clear() }, [input.evals, input.canEdit])
  const definition = (name: string, description: string, inputSchema: Record<string, unknown>,
    execute: SiteAgentCapabilityDefinition['execute'], readOnlyHint = false): SiteAgentCapabilityDefinition => ({
    name, description, inputSchema, execute,
    annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: true },
  })
  useSiteAgentCapabilities(root, [
    definition('ticket_evals_inspect', 'Inspect the open ticket’s evals: how it is judged done. Returns each '
      + 'visible eval’s temporary reference, title, whether it is ticked, its description and links, and the '
      + 'progress. References expire when the evals change.', schema({}, []), () => {
      const element = root.current
      if (!element) return { status: 'failed', error: 'ticket_evals_unavailable' }
      const evals = [...element.querySelectorAll<HTMLElement>('[data-task-eval]')]
        .filter((row) => siteAgentElementInView(element, row, true)).flatMap((row) => {
          const record = input.evals.find((entry) => entry.id === row.dataset.taskEval)
          return record ? [{ ref: refs.current.observe(row, 'data-task-eval'), title: record.title,
            checked: record.checked, description: record.description.slice(0, 2_000), links: record.links }] : []
        })
      const checked = input.evals.filter((entry) => entry.checked).length
      return { status: 'observed', readOnly: !input.canEdit, evals,
        progress: { total: input.evals.length, checked } }
    }, true),
    ...(input.canEdit ? [
      definition('ticket_eval_set_checked', 'Tick or untick one inspected eval, as its tick box does. Ticking '
        + 'never moves the ticket. Inspect again to confirm the saved state.',
      schema({ ref, checked: { type: 'boolean' } }, ['ref', 'checked']), (args, options) => {
        const id = refs.current.resolve(root.current, args.ref, 'data-task-eval')
        if (!id || !input.evals.some((entry) => entry.id === id) || options.signal.aborted) {
          return { status: 'failed', error: 'current_ticket_eval_required' }
        }
        input.check(id, args.checked === true)
        return { status: 'dispatched' }
      }),
      definition('ticket_eval_add', 'Add an eval to the open ticket with this title, as the Add eval button '
        + 'does. Describe it and add links through its Edit controls. Inspect again to confirm it saved.',
      schema({ title: { type: 'string', minLength: 1, maxLength: 500 } }, ['title']), (args, options) => {
        const title = typeof args.title === 'string' ? args.title.trim() : ''
        if (!title || options.signal.aborted) return { status: 'failed', error: 'ticket_eval_title_required' }
        input.add(title)
        return { status: 'dispatched' }
      }),
    ] : []),
  ])
}
