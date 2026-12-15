import { AGENT_CARD_OWN_ANSWER_MAX_CHARS } from '@nessie/schemas'
import type { AgentCardGraph, CardNode, Picker } from './agent-card-surface'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Resolve the source against the current viewer's graph at dispatch. The event
 * identifies a declared operation. It cannot supply its destination or options. */
export function readCardAction(graph: AgentCardGraph, event: unknown) {
  if (!record(event) || event.version !== '1.0' || !record(event.action)) return
  const { surfaceId, sourceComponentId, context, name, timestamp } = event.action
  if (surfaceId !== graph.surface.createSurface.surfaceId || typeof sourceComponentId !== 'string'
    || !record(context) || Object.keys(context).length !== 1 || typeof timestamp !== 'string'
    || !Number.isFinite(Date.parse(timestamp))) return
  const node = graph.nodes.get(sourceComponentId)
  if (!node || node['@metadata']?.extensions.nessie_appearance.disabled) return
  const action = node.component === 'Button' ? node.action : node['@metadata']?.extensions.nessie_appearance.choice?.quickAnswer
  if (action && name === action.event.name && context.key === action.event.context.key) return action.event
}

export function cardActionEvent(graph: AgentCardGraph, node: CardNode) {
  const action = node.component === 'Button' ? node.action : node['@metadata']?.extensions.nessie_appearance.choice?.quickAnswer
  if (!action) return
  return { version: '1.0', action: { ...action.event, timestamp: new Date().toISOString(),
    sourceComponentId: node.id, surfaceId: graph.surface.createSurface.surfaceId } }
}

/** Accept writes to this control's own, declared non-secret binding only.
 * The native picker uses lists, even when the stored respondent value is scalar. */
export function readCardBinding(graph: AgentCardGraph, sourceId: string, path: string, value: unknown) {
  const node = graph.nodes.get(sourceId)
  if (!node || !('value' in node) || path !== node.value['@path']
    || node['@metadata']?.extensions.nessie_appearance.disabled) return
  if (node.component === 'ChoicePicker') {
    if (!Array.isArray(value) || value.length > node.options.length
      || (node.variant === 'mutuallyExclusive' && value.length > 1)) return
    const selected = node.options.filter(option => value.includes(option.value)).map(option => option.value)
    if (selected.length === value.length) return node['@metadata']?.extensions.nessie_appearance.choice ? selected : selected[0] ?? ''
    return
  }
  if (node.component === 'CheckBox') return typeof value === 'boolean' ? value : undefined
  if (typeof value !== 'string') return
  if (node.component === 'DateTimeInput') {
    if (value === '') return ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    const date = new Date(value + 'T00:00:00Z')
    return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value + 'T') ? value : undefined
  }
  if (node.variant === 'number') {
    if (value === '') return ''
    if (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return
    return Number.isFinite(Number(value)) ? Number(value) : undefined
  }
  return value.length <= (node['@metadata']?.extensions.nessie_appearance.maxLength ?? 500) ? value : undefined
}

export function readChoiceChange(graph: AgentCardGraph, node: CardNode & Picker, input: unknown) {
  const choice = node['@metadata']?.extensions.nessie_appearance.choice
  if (graph.nodes.get(node.id) !== node || !choice || !record(input) || typeof input.ownAnswer !== 'string'
    || input.ownAnswer.length > AGENT_CARD_OWN_ANSWER_MAX_CHARS
    || (input.ownAnswer && !choice.ownAnswer)) return
  const values = readCardBinding(graph, node.id, node.value['@path'], input.values)
  if (!Array.isArray(values) || (node.variant === 'mutuallyExclusive' && values.length > 0 && input.ownAnswer)) return
  return { values, ownAnswer: input.ownAnswer }
}
