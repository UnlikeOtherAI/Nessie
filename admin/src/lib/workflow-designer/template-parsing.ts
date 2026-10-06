import { readWorkflowStepBranch, WORKFLOW_CLASSIFY_STEP_TYPE, type WorkflowStepBranch } from '@nessie/schemas'

import i18n from '../../i18n/i18n'
import { CLASSIFIER_SOURCE_ID } from './classifier'
import { layoutWorkflowTree } from './tree-layout'
import {
  CANVAS_NODE_GAP_X,
  CANVAS_NODE_GAP_Y,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  WORKFLOW_TRIGGER_TYPE_LABELS,
} from './constants'
import { isRecord, readRecord } from './json'
import { getWorkflowCanvasNodeType } from './node-sources'
import { readSerializedNode, readWorkflowStepConfig } from './canvas-structure'
import type { WorkflowPreservedStep } from './graph-serialization'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowDesignerDraft,
  WorkflowTriggerTemplateNode,
} from './types'

export const readWorkflowTemplateTriggers = (
  value: unknown,
): WorkflowTriggerTemplateNode[] =>
  Array.isArray(value)
    ? value.flatMap((entry) => {
        if (!isRecord(entry)) {
          return []
        }

        const type =
          typeof entry.type === 'string'
            ? entry.type
            : typeof entry.sourceId === 'string'
              ? entry.sourceId
              : typeof readRecord(entry.config).type === 'string'
                ? String(readRecord(entry.config).type)
                : undefined

        if (!type) {
          return []
        }

        return [
          {
            config: readRecord(entry.config),
            description:
              typeof entry.description === 'string' ? entry.description : undefined,
            enabled:
              typeof entry.enabled === 'boolean' ? entry.enabled : undefined,
            id: typeof entry.id === 'string' ? entry.id : crypto.randomUUID(),
            meta: typeof entry.meta === 'string' ? entry.meta : undefined,
            name: typeof entry.name === 'string' ? entry.name : undefined,
            nextRunAt:
              typeof entry.nextRunAt === 'string' ? entry.nextRunAt : undefined,
            position: isRecord(entry.position)
              ? {
                  x:
                    typeof entry.position.x === 'number'
                      ? entry.position.x
                      : undefined,
                  y:
                    typeof entry.position.y === 'number'
                      ? entry.position.y
                      : undefined,
                }
              : undefined,
            sourceId:
              typeof entry.sourceId === 'string' ? entry.sourceId : type,
            targetNodeIds: Array.isArray(entry.targetNodeIds)
              ? entry.targetNodeIds.filter(
                  (nodeId): nodeId is string => typeof nodeId === 'string',
                )
              : [],
            title: typeof entry.title === 'string' ? entry.title : undefined,
            type,
          } satisfies WorkflowTriggerTemplateNode,
        ]
      })
    : []

export type ParsedWorkflowTemplate = Pick<
  WorkflowDesignerDraft,
  'connections' | 'nodes'
> & {
  // The graph's original step order as loaded, for `buildWorkflowGraph` to
  // keep preserved steps (and loaded-but-unconnected nodes) at their original
  // positions on save (W10). An explicit field on the parse result rather
  // than module state the save path reads back out of thin air.
  loadedStepOrder: string[]
  preservedSteps: WorkflowPreservedStep[]
}

const COLUMN = CANVAS_NODE_WIDTH + CANVAS_NODE_GAP_X
const ROW = CANVAS_NODE_HEIGHT + CANVAS_NODE_GAP_Y

/**
 * A step saved without a canvas position — a sequence an agent wrote, or a
 * step somebody added by hand — follows the step before it, one column to the
 * right on the same row, so the loaded sequence reads left to right instead
 * of piling up in one spot. The cursor starts at the origin; the viewport
 * fits whatever that produces into view.
 */
const layoutCursor = () => {
  let next = { x: 0, y: 0 }
  return {
    place: (saved: { x?: number; y?: number } | undefined) => {
      const position =
        typeof saved?.x === 'number' && typeof saved.y === 'number'
          ? { x: saved.x, y: saved.y }
          : next
      next = { x: position.x + COLUMN, y: position.y }
      return position
    },
  }
}

type LoadedWorkflowStep = {
  branch?: unknown
  id: string
  input?: Record<string, unknown>
  title?: string
  type: string
  when?: string
}

const branchPathKey = (branch: WorkflowStepBranch | undefined): string =>
  branch ? JSON.stringify([branch.step, branch.outcome]) : ''

/**
 * A workflow with a classifier is a tree written depth-first, and its
 * connections are that tree. They are read from each step's `branch` and the
 * list order — the same facts the runner uses — never from saved layout, so
 * the canvas cannot show a path the run would not take. Steps that share a
 * branch chain in list order; the first on a branch hangs off its outcome.
 */
export const deriveWorkflowTreeConnections = (
  steps: LoadedWorkflowStep[],
  includedStepIds: ReadonlySet<string>,
): WorkflowConnection[] => {
  const lastOnPath = new Map<string, string>()
  const connections: WorkflowConnection[] = []
  for (const step of steps) {
    if (!includedStepIds.has(step.id)) continue
    const branch = readWorkflowStepBranch(step.branch)
    const pathKey = branchPathKey(branch)
    const previous = lastOnPath.get(pathKey)
    if (previous) {
      connections.push({ fromNodeId: previous, id: crypto.randomUUID(), toNodeId: step.id })
    } else if (branch && includedStepIds.has(branch.step)) {
      connections.push({
        fromNodeId: branch.step,
        fromPort: branch.outcome,
        id: crypto.randomUUID(),
        toNodeId: step.id,
      })
    }
    lastOnPath.set(pathKey, step.id)
  }
  return connections
}

export const hasWorkflowClassifier = (steps: LoadedWorkflowStep[]): boolean =>
  steps.some((step) => step.type === WORKFLOW_CLASSIFY_STEP_TYPE)

export const parseWorkflowTemplate = (
  graph: { steps: LoadedWorkflowStep[] },
  triggers: unknown,
): ParsedWorkflowTemplate => {
  const loadedStepOrder = graph.steps.map((step) => step.id)

  // W10: steps the canvas cannot render are kept verbatim and passed back to
  // buildWorkflowGraph, so a load → save cycle never drops them.
  const preservedSteps = graph.steps
    .filter((step) => getWorkflowCanvasNodeType(step.type) === null)
    .map((step) => {
      const branch = readWorkflowStepBranch(step.branch)
      return {
        ...(branch ? { branch } : {}),
        id: step.id,
        input: step.input,
        title: step.title,
        type: step.type,
        ...(step.when ? { when: step.when } : {}),
      }
    })

  const cursor = layoutCursor()
  const cursorNodes = graph.steps.flatMap((step) => {
    const stepType = getWorkflowCanvasNodeType(step.type)
    if (!stepType) {
      return []
    }

    const serializedNode = readSerializedNode(
      isRecord(step.input) ? step.input.workflowDesigner : undefined,
    )
    const position = cursor.place(serializedNode.position)

    return [
      {
        id: step.id,
        label: step.title?.trim() || i18n.t('untitledNode', { ns: 'workflows' }),
        config: readWorkflowStepConfig(step),
        meta: serializedNode.meta,
        rawStepInput: (() => {
          if (!isRecord(step.input)) {
            return undefined
          }
          const rest = Object.fromEntries(
            Object.entries(step.input).filter(([key]) => key !== 'workflowDesigner'),
          )
          return Object.keys(rest).length > 0 ? rest : undefined
        })(),
        sourceId:
          serializedNode.sourceId
          ?? (stepType === 'agent'
            ? String(readWorkflowStepConfig(step).agentId ?? step.id)
            : stepType === 'tool'
              ? String(readWorkflowStepConfig(step).toolName ?? step.id)
              : stepType === 'transform'
                ? 'transform'
                : stepType === 'classifier'
                  ? CLASSIFIER_SOURCE_ID
                  : step.id),
        type: stepType,
        ...(step.when ? { when: step.when } : {}),
        x: position.x,
        y: position.y,
      } satisfies WorkflowCanvasNode,
    ]
  })

  // A classifier's paths are semantics, not layout: every connection of a
  // workflow that has one is read from the steps, and none is implied by the
  // sequence, which would draw an edge across a fork.
  const isTree = hasWorkflowClassifier(graph.steps)
  // An agent-authored tree has no saved positions; one row would pile its
  // paths on top of each other, so it is laid out as the tree it is. A
  // workflow somebody arranged keeps its layout.
  const isUnplaced = graph.steps.every((step) => {
    const position = readSerializedNode(
      isRecord(step.input) ? step.input.workflowDesigner : undefined,
    ).position
    return typeof position?.x !== 'number' || typeof position.y !== 'number'
  })
  const treeConnections = isTree
    ? deriveWorkflowTreeConnections(graph.steps, new Set(cursorNodes.map((node) => node.id)))
    : []
  const parsedNodes = isTree && isUnplaced
    ? layoutWorkflowTree(cursorNodes, treeConnections).nodes
    : cursorNodes

  const layoutConnections = () => parsedNodes.flatMap((node) => {
    const step = graph.steps.find((candidate) => candidate.id === node.id)
    const serializedNode = readSerializedNode(
      isRecord(step?.input) ? step.input.workflowDesigner : undefined,
    )

    return serializedNode.outgoingNodeIds.flatMap((toNodeId) =>
      parsedNodes.some((candidate) => candidate.id === toNodeId)
        ? [
            {
              id: crypto.randomUUID(),
              fromNodeId: node.id,
              toNodeId,
            } satisfies WorkflowConnection,
          ]
        : [],
    )
  })
  const parsedConnections = isTree ? treeConnections : layoutConnections()

  // The runner executes the saved sequence, so where the author never drew
  // an edge the canvas draws that sequence: each step that nothing leaves is
  // joined to the next one that nothing enters. A graph an agent wrote
  // therefore reads as the chain it is, and re-saving it keeps its order.
  const leaving = new Set(parsedConnections.map((connection) => connection.fromNodeId))
  const entering = new Set(parsedConnections.map((connection) => connection.toNodeId))
  const implicitConnections = isTree ? [] : parsedNodes.flatMap((node, index) => {
    const next = parsedNodes[index + 1]
    if (!next || leaving.has(node.id) || entering.has(next.id)) {
      return []
    }
    return [{ id: crypto.randomUUID(), fromNodeId: node.id, toNodeId: next.id } satisfies WorkflowConnection]
  })

  // A trigger without a saved position sits one column left of the first
  // step it starts — where the flow begins — and a second trigger aimed at
  // the same step goes under the first. One with no target leads the chain.
  const placedTriggers = new Map<string, number>()
  const triggerNodes = readWorkflowTemplateTriggers(triggers).map((trigger) => {
    const saved = trigger.position
    let position: { x: number; y: number }
    if (typeof saved?.x === 'number' && typeof saved.y === 'number') {
      position = { x: saved.x, y: saved.y }
    } else {
      const target =
        parsedNodes.find((node) => trigger.targetNodeIds.includes(node.id))
        ?? parsedNodes[0]
      const anchor = target ? { x: target.x, y: target.y } : { x: COLUMN, y: 0 }
      const key = target?.id ?? ''
      const row = placedTriggers.get(key) ?? 0
      placedTriggers.set(key, row + 1)
      position = { x: anchor.x - COLUMN, y: anchor.y + row * ROW }
    }

    return {
      id: trigger.id,
      label:
        trigger.title?.trim()
        || trigger.name?.trim()
        || (trigger.type in WORKFLOW_TRIGGER_TYPE_LABELS
          ? i18n.t(`triggerType.${trigger.type}`, { ns: 'workflows' })
          : i18n.t('untitledTrigger', { ns: 'workflows' })),
      config: {
        ...trigger.config,
        ...(trigger.description ? { description: trigger.description } : {}),
        ...(trigger.nextRunAt ? { nextRunAt: trigger.nextRunAt } : {}),
        ...(trigger.enabled !== undefined ? { enabled: trigger.enabled } : {}),
        type: trigger.type,
      },
      meta: trigger.meta ?? trigger.type,
      sourceId: trigger.sourceId,
      type: 'trigger' as const,
      x: position.x,
      y: position.y,
    }
  })

  const allNodes = [...parsedNodes, ...triggerNodes]

  const triggerConnections = readWorkflowTemplateTriggers(triggers).flatMap((trigger) =>
    trigger.targetNodeIds.flatMap((toNodeId) =>
      allNodes.some((candidate) => candidate.id === toNodeId)
        ? [
            {
              id: crypto.randomUUID(),
              fromNodeId: trigger.id,
              toNodeId,
            } satisfies WorkflowConnection,
          ]
        : [],
    ),
  )

  return {
    connections: [...parsedConnections, ...implicitConnections, ...triggerConnections],
    loadedStepOrder,
    nodes: allNodes,
    preservedSteps,
  }
}
