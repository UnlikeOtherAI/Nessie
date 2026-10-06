import type { ScreenBarIcon } from '@nessie/screen-bar'

export type WorkflowCanvasNodeType = 'agent' | 'tool' | 'transform' | 'trigger'

/** One row of the Add step menu: a step to place, or a doorway to make a new source. */
export type StepMenuItem = {
  /** The line under the row's label: what a tool does, an agent's role. */
  detail?: string
  icon: ScreenBarIcon
  key: string
  label: string
  meta?: string
  nodeType?: WorkflowCanvasNodeType
  state?: Record<string, unknown>
  to?: string
}

/** One group of the Add step menu — the triggers, the tools, the converter, the agents. */
export type StepMenuGroup = {
  createItem?: StepMenuItem
  emptyLabel: string
  icon: ScreenBarIcon
  items: StepMenuItem[]
  key: string
  label: string
}

export type WorkflowCanvasNode = {
  id: string
  label: string
  config: Record<string, unknown>
  meta?: string
  // W10: verbatim step input as loaded; the canvas `config` is the stripped
  // editing view, and saving starts from this so keys the inspector doesn't
  // edit survive the round trip.
  rawStepInput?: Record<string, unknown>
  sourceId: string
  type: WorkflowCanvasNodeType
  x: number
  y: number
}

export type WorkflowConnection = {
  fromNodeId: string
  id: string
  toNodeId: string
}

export type WorkflowConnectionCandidate = {
  fromNodeId: string
  toNodeId: string
}

export type WorkflowConnectionLayout = {
  id: string
  midpoint: { x: number; y: number }
  path: string
}

export type WorkflowDraftConnection = {
  color: string
  startHandleKind: 'input' | 'output'
  startNodeId: string
  startX: number
  startY: number
  x: number
  y: number
}

export type WorkflowHoveredHandle = {
  kind: 'input' | 'output'
  nodeId: string
}

export type WorkflowDesignerDraft = {
  connections: WorkflowConnection[]
  nodes: WorkflowCanvasNode[]
  workflowName: string
}

export type WorkflowDesignerSerializedNode = {
  config?: Record<string, unknown>
  meta?: string
  outgoingNodeIds: string[]
  position?: {
    x?: number
    y?: number
  }
  sourceId?: string
}

export type WorkflowDesignerLocationState = {
  returnTo?: string
  returnToState?: unknown
}

export type WorkflowTriggerTemplateNode = {
  config: Record<string, unknown>
  description?: string
  enabled?: boolean
  id: string
  meta?: string
  name?: string
  nextRunAt?: string
  position?: {
    x?: number
    y?: number
  }
  sourceId: string
  targetNodeIds: string[]
  title?: string
  type: string
}
