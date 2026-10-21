import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { useSiteAgentCapabilities } from '../../hooks/useSiteAgentCapabilities'
import { createSiteAgentElementRefs, siteAgentElementInView } from '../../lib/site-agent-element-refs'
import type { WorkflowCanvasNode, WorkflowConnection, WorkflowConnectionCandidate } from '../../lib/workflow-designer/types'

const ref = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const failed = () => ({ status: 'failed', error: 'current_workflow_target_required' })

/** Semantic graph gestures use the designer's own state, validation, palette and confirmation owners. */
export const useWorkflowSiteAgent = (root: RefObject<HTMLDivElement | null>, input: {
  enabled: boolean; nodes: WorkflowCanvasNode[]; connections: WorkflowConnection[]; selectedNodeId: string | null
  select: (id: string) => boolean
  move: (id: string, x: number, y: number) => void
  connect: (connection: WorkflowConnectionCandidate) => boolean
  remove: (id: string) => void
  removeConnection: (id: string) => void
  add: (afterNodeId?: string, port?: string) => void
}) => {
  const refs = useRef(createSiteAgentElementRefs())
  useLayoutEffect(() => { refs.current.clear() }, [input.nodes, input.connections])
  const resolve = (value: unknown, attribute = 'data-workflow-node-id') => refs.current.resolve(root.current, value, attribute)
  const definition = (name: string, description: string, inputSchema: Record<string, unknown>,
    execute: SiteAgentCapabilityDefinition['execute'], readOnlyHint = false): SiteAgentCapabilityDefinition => ({
    name, description, inputSchema, execute,
    annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: true },
  })
  const definitions = input.enabled ? [
    definition('workflow_inspect', 'Inspect only currently visible workflow steps, output ports and connections. '
      + 'Returns temporary references; inspect again after a change.', schema({}, []), () => {
      const element = root.current
      if (!element) return failed()
      const nodeRefs = new Map<string, string>()
      const nodes = [...element.querySelectorAll<HTMLElement>('[data-workflow-node-id]:not([data-workflow-handle-kind])')]
        .filter((node) => siteAgentElementInView(element, node)).flatMap((node) => {
          const record = input.nodes.find((candidate) => candidate.id === node.dataset.workflowNodeId)
          if (!record) return []
          const ports = [...node.querySelectorAll<HTMLElement>('[data-workflow-port][data-workflow-handle-kind="output"]')]
            .filter((port) => siteAgentElementInView(element, port)).map((port) => ({
              ref: refs.current.observe(port, 'data-workflow-port'),
              name: port.parentElement?.textContent?.trim().slice(0, 200) ?? '',
            }))
          const nodeRef = refs.current.observe(node, 'data-workflow-node-id')
          nodeRefs.set(record.id, nodeRef)
          return [{ ref: nodeRef, label: record.label.slice(0, 200),
            kind: record.type, x: record.x, y: record.y, selected: record.id === input.selectedNodeId, ports }]
        })
      const connections = [...element.querySelectorAll('[data-workflow-connection]')]
        .filter((connection) => siteAgentElementInView(element, connection))
        .flatMap((connection) => {
          const record = input.connections.find((candidate) => candidate.id === connection.getAttribute('data-workflow-connection'))
          const fromRef = record ? nodeRefs.get(record.fromNodeId) : null
          const toRef = record ? nodeRefs.get(record.toNodeId) : null
          return fromRef && toRef ? [{ ref: refs.current.observe(connection, 'data-workflow-connection'), fromRef, toRef }] : []
        })
      return { status: 'observed', nodes, connections }
    }, true),
    definition('workflow_select', 'Select an inspected visible step and show its existing settings.',
      schema({ ref }, ['ref']), (args) => {
        const id = resolve(args.ref)
        if (!id || !input.select(id)) return failed()
        refs.current.clear()
        return { status: 'dispatched' }
      }),
    definition('workflow_move', 'Move an inspected visible step in canvas world coordinates. '
      + 'The existing draft/autosave owner handles persistence.', schema({ ref,
      x: { type: 'integer', minimum: -1_000_000, maximum: 1_000_000 },
      y: { type: 'integer', minimum: -1_000_000, maximum: 1_000_000 },
    }, ['ref', 'x', 'y']), (args) => {
      const id = resolve(args.ref)
      if (!id || !input.nodes.some((node) => node.id === id)) return failed()
      input.move(id, Number(args.x), Number(args.y))
      refs.current.clear()
      return { status: 'dispatched' }
    }),
    definition('workflow_connect', 'Connect two inspected visible steps using the same graph validity rules '
      + 'as drawing a connection. A classifier requires an inspected output port.',
    schema({ fromRef: ref, toRef: ref, portRef: ref }, ['fromRef', 'toRef']), (args) => {
      const fromNodeId = resolve(args.fromRef), toNodeId = resolve(args.toRef)
      const fromPort = args.portRef && fromNodeId ? refs.current.resolve(root.current, args.portRef,
        'data-workflow-port', { attribute: 'data-workflow-node-id', id: fromNodeId }) : null
      if (!fromNodeId || !toNodeId || (args.portRef && !fromPort)) return failed()
      if (!input.connect({ fromNodeId, toNodeId, ...(fromPort ? { fromPort } : {}) })) {
        return { status: 'failed', error: 'invalid_workflow_connection' }
      }
      refs.current.clear()
      return { status: 'dispatched' }
    }),
    definition('workflow_remove', 'Request removal of an inspected visible step. Opens the existing confirmation; '
      + 'the step remains until that confirmation is accepted.', schema({ ref }, ['ref']), (args) => {
      const id = resolve(args.ref)
      if (!id || !input.nodes.some((node) => node.id === id)) return failed()
      input.remove(id)
      refs.current.clear()
      return { status: 'dispatched', confirmationRequired: true }
    }),
    definition('workflow_remove_connection', 'Remove an inspected visible connection through the existing canvas action.',
      schema({ ref }, ['ref']), (args) => {
        const id = resolve(args.ref, 'data-workflow-connection')
        if (!id || !input.connections.some((connection) => connection.id === id)) return failed()
        input.removeConnection(id)
        refs.current.clear()
        return { status: 'dispatched' }
      }),
    definition('workflow_add', 'Open the existing Add step menu in this canvas. Optionally start from an inspected '
      + 'step and output port. Choose the step from the rendered menu to add it.',
    schema({ afterRef: ref, portRef: ref }, []), (args) => {
      const after = args.afterRef ? resolve(args.afterRef) : undefined
      const port = args.portRef && after ? refs.current.resolve(root.current, args.portRef,
        'data-workflow-port', { attribute: 'data-workflow-node-id', id: after }) : undefined
      if ((args.afterRef && !after) || (args.portRef && (!after || !port))) return failed()
      input.add(after ?? undefined, port ?? undefined)
      refs.current.clear()
      return { status: 'dispatched', choiceRequired: true }
    }),
  ] : []
  useSiteAgentCapabilities(root, definitions)
}
