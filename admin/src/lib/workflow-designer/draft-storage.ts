import { readTeamContentContext, scopedContentStorageKey } from '../team-content-context'
import i18n from '../../i18n/i18n'
import {
  CANVAS_PADDING,
  DEFAULT_WORKFLOW_NAME,
  WORKFLOW_DESIGNER_DRAFT_STORAGE_KEY,
} from './constants'
import { isRecord } from './json'
import type {
  WorkflowCanvasNode,
  WorkflowCanvasNodeType,
  WorkflowConnection,
  WorkflowDesignerDraft,
} from './types'

// Unowned legacy drafts stay untouched; never import them into the next team.
export const workflowDraftStorageKey = (workflowTemplateId?: string, context = readTeamContentContext()) =>
  scopedContentStorageKey(`${WORKFLOW_DESIGNER_DRAFT_STORAGE_KEY}.${workflowTemplateId ?? 'new'}`, context)

const CANVAS_NODE_TYPES: readonly WorkflowCanvasNodeType[] = [
  'agent', 'classifier', 'tool', 'transform', 'trigger',
]

const isCanvasNodeType = (value: unknown): value is WorkflowCanvasNodeType =>
  CANVAS_NODE_TYPES.includes(value as WorkflowCanvasNodeType)

export const loadWorkflowDraft = (
  workflowTemplateId?: string,
  context = readTeamContentContext(),
): WorkflowDesignerDraft | null => {
  try {
    const storageKey = workflowDraftStorageKey(workflowTemplateId, context)
    if (!storageKey) return null
    const rawDraft = window.localStorage.getItem(storageKey)
    if (!rawDraft) return null

    const parsedDraft = JSON.parse(rawDraft) as unknown
    if (!isRecord(parsedDraft)) {
      return null
    }

    const workflowName =
      typeof parsedDraft.workflowName === 'string' && parsedDraft.workflowName.trim()
        ? parsedDraft.workflowName
        : DEFAULT_WORKFLOW_NAME

    const nodes = Array.isArray(parsedDraft.nodes)
      ? parsedDraft.nodes.flatMap((entry) => {
          if (!isRecord(entry)) {
            return []
          }

          const type = entry.type
          if (!isCanvasNodeType(type)) {
            return []
          }

          return [
            {
              id: typeof entry.id === 'string' ? entry.id : crypto.randomUUID(),
              label:
                typeof entry.label === 'string' && entry.label.trim()
                  ? entry.label
                  : i18n.t('untitledNode', { ns: 'workflows' }),
              config: isRecord(entry.config) ? entry.config : {},
              meta: typeof entry.meta === 'string' ? entry.meta : undefined,
              sourceId:
                typeof entry.sourceId === 'string' && entry.sourceId.trim()
                  ? entry.sourceId
                  : typeof entry.id === 'string'
                    ? entry.id
                    : crypto.randomUUID(),
              type,
              x: typeof entry.x === 'number' ? entry.x : CANVAS_PADDING,
              y: typeof entry.y === 'number' ? entry.y : CANVAS_PADDING,
            } satisfies WorkflowCanvasNode,
          ]
        })
      : []

    const connections = Array.isArray(parsedDraft.connections)
      ? parsedDraft.connections.flatMap((entry) => {
          if (!isRecord(entry)) {
            return []
          }

          if (
            typeof entry.id !== 'string' ||
            typeof entry.fromNodeId !== 'string' ||
            typeof entry.toNodeId !== 'string'
          ) {
            return []
          }

          return [
            {
              id: entry.id,
              fromNodeId: entry.fromNodeId,
              ...(typeof entry.fromPort === 'string' ? { fromPort: entry.fromPort } : {}),
              toNodeId: entry.toNodeId,
            } satisfies WorkflowConnection,
          ]
        })
      : []

    return {
      connections,
      nodes,
      workflowName,
    }
  } catch {
    return null
  }
}

export const storeWorkflowDraft = (
  draft: WorkflowDesignerDraft,
  workflowTemplateId?: string,
  context = readTeamContentContext(),
) => {
  const key = workflowDraftStorageKey(workflowTemplateId, context)
  if (!key) return
  window.localStorage.setItem(
    key,
    JSON.stringify(draft),
  )
}

export const clearWorkflowDraft = (workflowTemplateId?: string, context = readTeamContentContext()) => {
  const key = workflowDraftStorageKey(workflowTemplateId, context)
  if (key) window.localStorage.removeItem(key)
}
