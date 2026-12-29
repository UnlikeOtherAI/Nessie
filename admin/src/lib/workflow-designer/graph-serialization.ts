import type { WorkflowStepBranch } from '@nessie/schemas'

import i18n from '../../i18n/i18n'
import { getWorkflowRuntimeStepType } from './node-sources'
import { analyzeWorkflowCanvasStructure, buildExecutableNodeConfig } from './canvas-structure'
import type { WorkflowCanvasNode, WorkflowConnection } from './types'

export class WorkflowCanvasStructureError extends Error {
  readonly nodeId?: string | undefined

  constructor(message: string, nodeId?: string) {
    super(message)
    this.name = 'WorkflowCanvasStructureError'
    this.nodeId = nodeId
  }
}

export type WorkflowPreservedStep = {
  branch?: WorkflowStepBranch
  id: string
  input?: Record<string, unknown>
  title?: string
  type: string
  when?: string
}

// Position in a loaded graph, for nodes that were on the canvas: used to keep
// the original implicit sequence for steps the author never connected.
const loadedCanvasIndex = (loadedStepOrder: string[], nodeId: string): number => {
  const index = loadedStepOrder.indexOf(nodeId)
  return index === -1 ? Number.MAX_SAFE_INTEGER : index
}

export const buildWorkflowGraph = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
  preservedSteps: WorkflowPreservedStep[] = [],
  // Original step order of the graph this designer loaded from — the caller
  // is `parseWorkflowTemplate`'s own `ParsedWorkflowTemplate.loadedStepOrder`
  // for a save immediately following a load, or `[]` for a brand-new graph.
  // An explicit parameter rather than module state: two designer instances
  // (e.g. two browser tabs) each carry their own loaded order instead of
  // silently corrupting one another's.
  loadedStepOrder: string[] = [],
) => {
  // W10: unknown/unrenderable steps never became canvas nodes; the caller
  // passes them in as `preservedSteps` and they are written back verbatim at
  // their original graph position. Steps that DID load onto the canvas must
  // form exactly one connected tree (W11) — saving an unexecutable shape
  // is an explicit error, not a silent linearization that would run steps
  // the author disconnected.
  const canvasNodeIds = new Set(nodes.map((node) => node.id))
  const loadedStepOrderSet = new Set(loadedStepOrder)

  const executableNodes = nodes.filter((node) => node.type !== 'trigger')
  const canvasConnections = connections.filter(
    (connection) =>
      canvasNodeIds.has(connection.fromNodeId) &&
      canvasNodeIds.has(connection.toNodeId),
  )

  // New nodes (added this session, so absent from the loaded graph) must be
  // connected into the chain — an orphan created on the canvas is a structure
  // error, not a step that silently runs at the end. Loaded-but-unconnected
  // nodes keep the graph's original implicit sequence (the way the template
  // was authored, e.g. by the PA), so loading and re-saving a flat sequence
  // is not rejected as "disconnected".
  const disconnectedNewNode = executableNodes.find(
    (node) =>
      !loadedStepOrderSet.has(node.id) &&
      !canvasConnections.some(
        (connection) =>
          connection.fromNodeId === node.id || connection.toNodeId === node.id,
      ) &&
      executableNodes.length > 1,
  )
  if (disconnectedNewNode) {
    throw new WorkflowCanvasStructureError(
      i18n.t('canvasError.disconnectedNamed', { ns: 'workflows', name: disconnectedNewNode.label }),
      disconnectedNewNode.id,
    )
  }

  const structure = analyzeWorkflowCanvasStructure(executableNodes, canvasConnections)
  if (structure.kind === 'invalid') {
    const hasEdges = canvasConnections.length > 0
    const allLoaded =
      hasEdges === false &&
      executableNodes.every((node) => loadedStepOrderSet.has(node.id))
    if (allLoaded) {
      // Fall through: original implicit sequence, handled by loadedCanvasIndex.
    } else {
      throw new WorkflowCanvasStructureError(structure.error, structure.nodeId)
    }
  }

  // Canvas order is execution order: the tree walked depth-first, or — for a
  // loaded graph nobody has wired — the sequence it was saved in.
  const orderedNodes =
    structure.kind === 'tree'
      ? structure.orderedNodes
      : [...executableNodes].sort(
          (left, right) =>
            loadedCanvasIndex(loadedStepOrder, left.id) -
            loadedCanvasIndex(loadedStepOrder, right.id),
        )

  const steps = orderedNodes.map((node) => {
    const executableConfig = buildExecutableNodeConfig(node)
    // Source is editable. Clearing it must restore the full transform context,
    // even when the loaded step originally carried a narrower binding.
    const rawInput = { ...node.rawStepInput }
    if (node.type === 'transform') delete rawInput.source
    // The classifier outcome this node sits under, read off the connections.
    const branch = structure.kind === 'tree' ? structure.branchByNodeId.get(node.id) : undefined
    // W10: keys the canvas inspector doesn't edit survive the round trip —
    // the input starts from the verbatim loaded step, not the stripped
    // canvas view of it.
    return {
      ...(branch ? { branch } : {}),
      id: node.id,
      input: {
        ...rawInput,
        ...executableConfig,
        workflowDesigner: {
          config: executableConfig,
          meta: node.meta,
          outgoingNodeIds: connections
            .filter((connection) => connection.fromNodeId === node.id)
            .map((connection) => connection.toNodeId),
          position: {
            x: Math.round(node.x),
            y: Math.round(node.y),
          },
          sourceId: node.sourceId,
        },
      },
      title: node.label,
      type: getWorkflowRuntimeStepType(node.type),
      ...(node.when ? { when: node.when } : {}),
    }
  })

  // A step the designer cannot render (e.g. environment_launch) must not
  // move: it goes back directly after the step it followed when loaded, or
  // first when it led the graph. Canvas steps keep the canvas order, so a
  // node wired into the middle of a loaded workflow runs where it was drawn.
  const canvasStepIds = new Set(steps.map((step) => step.id))
  const preservedById = new Map(preservedSteps.map((step) => [step.id, step]))
  const preservedAfter = new Map<string | null, WorkflowPreservedStep[]>()
  let anchor: string | null = null
  for (const stepId of loadedStepOrder) {
    if (canvasStepIds.has(stepId)) {
      anchor = stepId
      continue
    }
    const preserved = preservedById.get(stepId)
    if (preserved) {
      preservedAfter.set(anchor, [...(preservedAfter.get(anchor) ?? []), preserved])
    }
  }
  const result: Array<(typeof steps)[number] | WorkflowPreservedStep> = [
    ...(preservedAfter.get(null) ?? []),
  ]
  for (const step of steps) {
    result.push(step, ...(preservedAfter.get(step.id) ?? []))
  }

  return { steps: result }
}

// W13: canvas trigger nodes are labelled entry markers, not trigger
// authoring. `triggersJson` carries the node's identity (label, type, canvas
// position) so a load → save cycle keeps the marker — real schedules are
// AgentTriggers created on the installation's Triggers surface, and no
// cron/timezone/interval config is ever persisted from the canvas.
export const buildWorkflowTriggers = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
) =>
  nodes
    .filter((node) => node.type === 'trigger')
    .map((node) => ({
      config: {},
      id: node.id,
      meta: node.meta,
      name: node.label,
      position: {
        x: Math.round(node.x),
        y: Math.round(node.y),
      },
      sourceId: node.sourceId,
      targetNodeIds: connections
        .filter((connection) => connection.fromNodeId === node.id)
        .map((connection) => connection.toNodeId),
      title: node.label,
      type: node.sourceId,
    }))
