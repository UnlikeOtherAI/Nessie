import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MutableRefObject } from 'react'
import { useAgents } from '../../facades/agents/hooks'
import { useChannels } from '../../facades/channels/hooks'
import { useTools } from '../../facades/tools/hooks'
import {
  CANVAS_NODE_INSERT_OFFSET,
  CANVAS_NODE_INSERT_STEPS,
  DEFAULT_WORKFLOW_NAME,
  WORKFLOW_TOOL_NODE_IDS,
  WORKFLOW_TRIGGER_TYPE_LABELS,
} from '../../lib/workflow-designer/constants'
import { formatJson, readJsonObject } from '../../lib/workflow-designer/json'
import { getLinearWorkflowNodes } from '../../lib/workflow-designer/canvas-structure'
import {
  getWorkflowNodeInitialConfig,
  getWorkflowNodeLabel,
  getWorkflowNodeMeta,
} from '../../lib/workflow-designer/node-sources'
import type { CanvasPoint } from '../../lib/workflow-designer/viewport'
import type {
  StepMenuGroup,
  StepMenuItem,
  WorkflowCanvasNode,
  WorkflowConnection,
} from '../../lib/workflow-designer/types'

/** Where a new step goes, and the step it follows when it was added from one's "+". */
export type StepPlacement = { afterNodeId?: string; x: number; y: number }

type UseWorkflowDesignerStateInput = {
  /** Where the next step lands — the middle of the view, stepped by `offset`. */
  getInsertionPoint: (offset: number) => CanvasPoint
  returnTo: string
  nextInsertOffsetRef: MutableRefObject<number>
}

export const useWorkflowDesignerState = ({
  getInsertionPoint,
  returnTo,
  nextInsertOffsetRef,
}: UseWorkflowDesignerStateInput) => {
  const { t } = useTranslation('workflows')
  const { data: agents = [] } = useAgents()
  const { data: channels = [] } = useChannels()
  const { data: tools = [] } = useTools()

  const [connections, setConnections] = useState<WorkflowConnection[]>([])
  const [nodes, setNodes] = useState<WorkflowCanvasNode[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedNodeConfigDraft, setSelectedNodeConfigDraft] = useState('{}')
  const [selectedNodeConfigError, setSelectedNodeConfigError] = useState<string | null>(null)
  const [workflowName, setWorkflowName] = useState(DEFAULT_WORKFLOW_NAME)

  const topLevelAgentSources = useMemo(
    () =>
      [...agents]
        .filter(
          (agent) =>
            !agent.parentAgentId && agent.agentKind !== 'personal_assistant',
        )
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((agent) => ({
          config: getWorkflowNodeInitialConfig('agent', agent),
          label: getWorkflowNodeLabel('agent', agent),
          meta: getWorkflowNodeMeta('agent', agent),
          nodeType: 'agent' as const,
          sourceId: agent.id,
        })),
    [agents],
  )

  const triggerNodeSources = useMemo(
    () =>
      Object.keys(WORKFLOW_TRIGGER_TYPE_LABELS).map((triggerType) => ({
          config: getWorkflowNodeInitialConfig('trigger', {
            type: triggerType,
          }),
          label: t(`triggerType.${triggerType}`),
          meta: t(`triggerType.${triggerType}`),
          nodeType: 'trigger' as const,
          sourceId: triggerType,
        })),
    [t],
  )

  const toolNodeSources = useMemo(
    () =>
      [...tools]
        .filter((tool) => WORKFLOW_TOOL_NODE_IDS.has(tool.id))
        .sort((left, right) => left.label.localeCompare(right.label))
        .map((tool) => ({
          config: getWorkflowNodeInitialConfig('tool', tool),
          description: tool.description,
          label: getWorkflowNodeLabel('tool', tool),
          meta: tool.safe === false ? 'restricted' : 'safe',
          nodeType: 'tool' as const,
          sourceId: tool.id,
        })),
    [tools],
  )

  // W17: one transform source — the step type itself, like the trigger
  // types. The inspector's expression field is where the mapping lives.
  const transformNodeSources = useMemo(
    () => [
      {
        config: {},
        label: t('transform'),
        meta: t('transformMeta'),
        nodeType: 'transform' as const,
        sourceId: 'transform',
      },
    ],
    [t],
  )

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId),
    [nodes, selectedNodeId],
  )

  useEffect(() => {
    if (!selectedNode) {
      setSelectedNodeConfigDraft('{}')
      setSelectedNodeConfigError(null)
      return
    }

    setSelectedNodeConfigDraft(formatJson(selectedNode.config))
    setSelectedNodeConfigError(null)
  }, [selectedNode])

  useEffect(() => {
    if (selectedNodeId && !nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [nodes, selectedNodeId])

  const sourcesFor = (nodeType: WorkflowCanvasNode['type']) =>
    nodeType === 'agent'
      ? topLevelAgentSources
      : nodeType === 'tool'
        ? toolNodeSources
        : nodeType === 'transform'
          ? transformNodeSources
          : triggerNodeSources

  const selectedNodeSource = useMemo(() => {
    if (!selectedNode) {
      return undefined
    }

    return sourcesFor(selectedNode.type).find(
      (source) => source.sourceId === selectedNode.sourceId,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourcesFor reads the four memoised lists below.
  }, [selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  const selectedNodeSourceOptions = useMemo(() => {
    if (!selectedNode) {
      return []
    }

    return sourcesFor(selectedNode.type)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourcesFor reads the four memoised lists below.
  }, [selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  // The Add step menu: the triggers, the tools, the converter and the
  // agents, each a group of rows. A row places that step and says under its
  // name what the step does — a tool's description, an agent's role; the one
  // doorway out is New agent, which comes back here with a return address.
  const stepMenuGroups = useMemo<StepMenuGroup[]>(() => {
    const rows = (
      sources: Array<{
        description?: string
        label: string
        meta?: string
        nodeType: WorkflowCanvasNode['type']
        sourceId: string
      }>,
      icon: StepMenuItem['icon'],
    ): StepMenuItem[] =>
      sources.map((source) => ({
        detail:
          source.nodeType === 'tool'
            ? [source.description, source.meta === 'restricted' ? t('restricted') : undefined]
              .filter(Boolean)
              .join(' · ') || undefined
            : source.meta,
        icon,
        key: source.sourceId,
        label: source.label,
        meta: source.meta,
        nodeType: source.nodeType,
      }))
    return [
      {
        emptyLabel: '',
        icon: 'zap',
        items: rows(triggerNodeSources, 'zap'),
        key: 'trigger',
        label: t('triggers'),
      },
      {
        emptyLabel: t('noTools'),
        icon: 'tools',
        items: rows(toolNodeSources, 'tools'),
        key: 'tools',
        label: t('tools'),
      },
      {
        emptyLabel: '',
        icon: 'arrowRightLeft',
        items: rows(transformNodeSources, 'arrowRightLeft'),
        key: 'transform',
        label: t('transform'),
      },
      {
        createItem: {
          icon: 'plus',
          key: 'new-agent',
          label: t('newAgent'),
          state: { returnTo },
          to: '/admin/agents/new',
        },
        emptyLabel: t('noAgents'),
        icon: 'bot',
        items: rows(topLevelAgentSources, 'bot'),
        key: 'agents',
        label: t('agents'),
      },
    ]
  }, [returnTo, t, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  // Each step's agent's or tool's own name, for the line under its name on
  // the canvas when the step was named for what it does.
  const sourceLabels = useMemo(() => {
    const labels = new Map<string, string>()
    for (const node of nodes) {
      if (node.type !== 'agent' && node.type !== 'tool') continue
      const source = sourcesFor(node.type).find((entry) => entry.sourceId === node.sourceId)
      if (source) labels.set(node.id, source.label)
    }
    return labels
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourcesFor reads the two memoised lists named here.
  }, [nodes, topLevelAgentSources, toolNodeSources])

  /**
   * Places a step. Without a placement it lands in the middle of the view,
   * stepped so successive additions never stack; with one it lands exactly
   * there — where the person right-clicked, or one column after the step
   * whose "+" they pressed, connected to it.
   */
  const addNodeFromItem = (item: StepMenuItem, placement?: StepPlacement) => {
    if (!item.nodeType) {
      return
    }

    const nodeType = item.nodeType
    const source = sourcesFor(nodeType).find((entry) => entry.sourceId === item.key)
    let position: CanvasPoint
    if (placement) {
      position = { x: placement.x, y: placement.y }
    } else {
      const offset = nextInsertOffsetRef.current
      nextInsertOffsetRef.current =
        (nextInsertOffsetRef.current + CANVAS_NODE_INSERT_OFFSET) %
        (CANVAS_NODE_INSERT_OFFSET * CANVAS_NODE_INSERT_STEPS)
      position = getInsertionPoint(offset)
    }
    const nodeId = crypto.randomUUID()

    setNodes((currentNodes) => [
      ...currentNodes,
      {
        id: nodeId,
        config: source?.config ?? {},
        label: source?.label ?? item.label,
        meta: source?.meta ?? item.meta,
        sourceId: item.key,
        type: nodeType,
        x: position.x,
        y: position.y,
      },
    ])
    const afterNodeId = placement?.afterNodeId
    if (afterNodeId) {
      setConnections((currentConnections) =>
        currentConnections.some((connection) => connection.fromNodeId === afterNodeId)
          ? currentConnections
          : [...currentConnections, { fromNodeId: afterNodeId, id: crypto.randomUUID(), toNodeId: nodeId }],
      )
    }
    setSelectedNodeId(nodeId)
  }

  /** Takes a step off the canvas with every connection into or out of it. */
  const removeNode = (nodeId: string) => {
    setConnections((currentConnections) =>
      currentConnections.filter(
        (connection) => connection.fromNodeId !== nodeId && connection.toNodeId !== nodeId,
      ),
    )
    setNodes((currentNodes) => currentNodes.filter((node) => node.id !== nodeId))
    setSelectedNodeId((current) => (current === nodeId ? null : current))
  }

  const handleSelectedNodeLabelChange = (value: string) => {
    if (!selectedNodeId) {
      return
    }

    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNodeId ? { ...node, label: value } : node,
      ),
    )
  }

  const handleSelectedNodeSourceChange = (sourceId: string) => {
    if (!selectedNode) {
      return
    }

    const nextSource = sourcesFor(selectedNode.type).find((source) => source.sourceId === sourceId)
    if (!nextSource) {
      return
    }

    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNode.id
          ? {
              ...node,
              config: nextSource.config,
              label: nextSource.label,
              meta: nextSource.meta,
              sourceId: nextSource.sourceId,
            }
          : node,
      ),
    )
    setSelectedNodeConfigDraft(formatJson(nextSource.config))
    setSelectedNodeConfigError(null)
  }

  /**
   * Merge structured-field edits into the selected node's config. Empty
   * values delete the key so the persisted config stays sparse; the JSON
   * draft is refreshed to keep the advanced editor in sync.
   */
  const handleSelectedNodeConfigPatch = (patch: Record<string, unknown>) => {
    if (!selectedNode) {
      return
    }

    const merged: Record<string, unknown> = {
      ...readJsonObject(formatJson(selectedNode.config)),
      ...patch,
    }
    for (const key of Object.keys(merged)) {
      if (merged[key] === undefined || merged[key] === '') {
        delete merged[key]
      }
    }

    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNode.id ? { ...node, config: merged } : node,
      ),
    )
    setSelectedNodeConfigDraft(formatJson(merged))
    setSelectedNodeConfigError(null)
  }

  // Non-trigger nodes that execute before the selected node in the linear
  // order — these are the step outputs the selected node can reference via
  // `{{steps.<id>.output}}` bindings.
  const selectedNodeUpstreamSteps = useMemo(() => {
    if (!selectedNode || selectedNode.type === 'trigger') {
      return []
    }

    const orderedSteps = getLinearWorkflowNodes(nodes, connections).filter(
      (node) => node.type !== 'trigger',
    )
    const selectedIndex = orderedSteps.findIndex((node) => node.id === selectedNode.id)
    return selectedIndex > 0 ? orderedSteps.slice(0, selectedIndex) : []
  }, [connections, nodes, selectedNode])

  const handleSelectedNodeConfigChange = (value: string) => {
    setSelectedNodeConfigDraft(value)
    const parsed = readJsonObject(value)
    if (parsed === null) {
      setSelectedNodeConfigError(t('configJsonError'))
      return
    }

    setSelectedNodeConfigError(null)
    if (!selectedNode) {
      return
    }

    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNode.id ? { ...node, config: parsed } : node,
      ),
    )
  }

  return {
    channels,
    connections,
    setConnections,
    nodes,
    setNodes,
    selectedNodeId,
    setSelectedNodeId,
    selectedNode,
    selectedNodeConfigDraft,
    setSelectedNodeConfigDraft,
    selectedNodeConfigError,
    setSelectedNodeConfigError,
    selectedNodeUpstreamSteps,
    workflowName,
    setWorkflowName,
    topLevelAgentSources,
    triggerNodeSources,
    toolNodeSources,
    selectedNodeSource,
    selectedNodeSourceOptions,
    sourceLabels,
    stepMenuGroups,
    addNodeFromItem,
    removeNode,
    handleSelectedNodeLabelChange,
    handleSelectedNodeSourceChange,
    handleSelectedNodeConfigChange,
    handleSelectedNodeConfigPatch,
  }
}
