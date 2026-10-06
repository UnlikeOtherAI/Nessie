import { WORKFLOW_CLASSIFY_STEP_TYPE } from '@nessie/schemas'

import { readClassifierKind } from './classifier'
import { WORKFLOW_TRIGGER_TYPE_LABELS } from './constants'
import i18n from '../../i18n/i18n'
import { isRecord } from './json'
import type { WorkflowCanvasNodeType } from './types'

// W13: trigger nodes are labelled entry markers — no cron/timezone/interval
// config is ever authored on the canvas (the Schedules and triggers page owns that), so
// the marker carries only its type.
export const getDefaultWorkflowTriggerConfig = (
  triggerType: keyof typeof WORKFLOW_TRIGGER_TYPE_LABELS,
): Record<string, unknown> => ({
  type: triggerType,
})

const RUNTIME_STEP_TYPES: Partial<Record<WorkflowCanvasNodeType, string>> = {
  agent: 'agent_task',
  classifier: WORKFLOW_CLASSIFY_STEP_TYPE,
  tool: 'tool_call',
}

export const getWorkflowRuntimeStepType = (nodeType: WorkflowCanvasNodeType): string =>
  RUNTIME_STEP_TYPES[nodeType] ?? nodeType

export const getWorkflowCanvasNodeType = (stepType: string): WorkflowCanvasNodeType | null => {
  if (stepType === 'agent' || stepType === 'agent_task') {
    return 'agent'
  }

  if (stepType === 'tool' || stepType === 'tool_call') {
    return 'tool'
  }

  // W17: the deterministic converter is its own canvas node type — not a
  // tool, so the tool allow-list mirror stays untouched.
  if (stepType === 'transform') {
    return 'transform'
  }

  if (stepType === WORKFLOW_CLASSIFY_STEP_TYPE) {
    return 'classifier'
  }

  if (stepType === 'trigger') {
    return 'trigger'
  }

  return null
}

export const getWorkflowNodeInitialConfig = (
  nodeType: WorkflowCanvasNodeType,
  source: unknown,
): Record<string, unknown> => {
  if (!isRecord(source)) {
    return {}
  }

  switch (nodeType) {
    case 'agent':
      return {
        agentId: typeof source.id === 'string' ? source.id : undefined,
      }
    case 'tool':
      return {
        toolName: typeof source.id === 'string' ? source.id : undefined,
      }
    case 'transform':
      return {
        expression: typeof source.expression === 'string' ? source.expression : undefined,
        source: typeof source.source === 'string' ? source.source : undefined,
      }
    case 'trigger':
      if (
        typeof source.type === 'string' &&
        source.type in WORKFLOW_TRIGGER_TYPE_LABELS &&
        !('createdAt' in source)
      ) {
        return getDefaultWorkflowTriggerConfig(
          source.type as keyof typeof WORKFLOW_TRIGGER_TYPE_LABELS,
        )
      }

      // Loaded markers: identity only — schedule config never round-trips.
      return {
        type: source.type,
      }
    default:
      return {}
  }
}

export const getWorkflowNodeMeta = (
  nodeType: WorkflowCanvasNodeType,
  source: unknown,
): string | undefined => {
  if (!isRecord(source)) {
    return undefined
  }

  switch (nodeType) {
    case 'agent':
      return typeof source.role === 'string' ? source.role : undefined
    case 'tool':
      return source.safe === false ? 'restricted' : 'safe'
    case 'trigger':
      if (
        typeof source.type === 'string' &&
        source.type in WORKFLOW_TRIGGER_TYPE_LABELS &&
        !('createdAt' in source)
      ) {
        return source.type
      }
      return typeof source.type === 'string' ? source.type : undefined
    default:
      return undefined
  }
}

/**
 * The one line under a step's name, only when it says something the name does
 * not: which agent or tool does the work (`sourceLabel`) when the step was
 * named for what it does rather than for its source, a tool that is
 * restricted, or a trigger's kind when the step was renamed. An agent's role
 * describes the agent, not the step, and is not shown here.
 */
export const getWorkflowNodeDetail = (
  node: { config?: Record<string, unknown>; label: string; meta?: string; type: WorkflowCanvasNodeType },
  sourceLabel?: string,
): string | undefined => {
  if (node.type === 'classifier') {
    return i18n.t(`classify.kind.${readClassifierKind(node.config ?? {})}`, { ns: 'workflows' })
  }
  const restricted = node.type === 'tool' && node.meta === 'restricted'
    ? i18n.t('restricted', { ns: 'workflows' })
    : undefined
  if (sourceLabel && sourceLabel !== node.label) {
    return restricted ? `${sourceLabel} · ${restricted}` : sourceLabel
  }
  if (restricted) {
    return restricted
  }
  if (node.type === 'trigger' && node.meta) {
    const kind = i18n.t(`triggerType.${node.meta}`, { defaultValue: node.meta, ns: 'workflows' })
    return kind === node.label ? undefined : kind
  }
  return undefined
}

export const getWorkflowNodeLabel = (
  nodeType: WorkflowCanvasNodeType,
  source: unknown,
): string => {
  if (!isRecord(source)) {
    return i18n.t(`untitled${nodeType === 'agent' ? 'Agent' : nodeType === 'tool' ? 'Tool' : 'Trigger'}`, { ns: 'workflows' })
  }

  switch (nodeType) {
    case 'agent':
      return typeof source.name === 'string' && source.name.trim()
        ? source.name
        : i18n.t('untitledAgent', { ns: 'workflows' })
    case 'tool':
      return typeof source.label === 'string' && source.label.trim()
        ? source.label
        : i18n.t('untitledTool', { ns: 'workflows' })
    case 'trigger':
      return typeof source.name === 'string' && source.name.trim()
        ? source.name
        : typeof source.type === 'string' && source.type.trim()
          ? source.type in WORKFLOW_TRIGGER_TYPE_LABELS
            ? i18n.t(`triggerType.${source.type}`, { ns: 'workflows' })
            : source.type
          : i18n.t('untitledTrigger', { ns: 'workflows' })
    default:
      return i18n.t('untitledNode', { ns: 'workflows' })
  }
}
