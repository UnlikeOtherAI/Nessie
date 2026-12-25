import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MutableRefObject } from 'react'
import { WORKFLOW_CLASSIFIER_KINDS } from '@nessie/schemas'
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
import { getWorkflowUpstreamNodes } from '../../lib/workflow-designer/canvas-structure'
import {
  buildClassifierPreset,
  CLASSIFIER_SOURCE_ID,
  pruneClassifierConnections,
} from '../../lib/workflow-designer/classifier'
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

/**
 * Where a new step goes, and the step it follows when it was added from one's
 * "+" — with the outcome, when that step is a classifier.
 */
export type StepPlacement = { afterNodeId?: string; afterPort?: string; x: number; y: number }

type UseWorkflowDesignerStateInput = {
  /** Where the next step lands — the middle of the view, stepped by `offset`. */
  getInsertionPoint: (offset: number, nodes: readonly WorkflowCanvasNode[],
    kind: WorkflowCanvasNode['type']) => CanvasPoint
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

  // The classifier's menu rows are the three kinds of question, each placing
  // a card already set up for it. In a step's settings the classifier is one
  // source — the answer type is a setting there, not a different step.
  const classifierPresets = useMemo(
    () =>
      WORKFLOW_CLASSIFIER_KINDS.map((kind) => ({
        config: buildClassifierPreset(kind),
        label: t(`classify.kind.${kind}`),
        meta: t(`classify.kindHelp.${kind}`),
        nodeLabel: t(`classify.defaultLabel.${kind}`),
        nodeType: 'classifier' as const,
        sourceId: kind,
      })),
    [t],
  )
  const classifierSources = useMemo(
    () => [{ config: {}, label: t('classifier'), nodeType: 'classifier' as const, sourceId: CLASSIFIER_SOURCE_ID }],
    [t],
  )

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId),
    [nodes, selectedNodeId],
  )

  // Editing a classifier can remove an outcome or make it stop; the
  // connection that left it goes with it.
  useEffect(() => {
    setConnections((current) => pruneClassifierConnections(nodes, current))
  }, [nodes])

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

  const sourcesFor = (nodeType: WorkflowCanvasNode['type']): Array<{
    config: Record<string, unknown>
    label: string
    meta?: string
    sourceId: string
  }> =>
    nodeType === 'agent'
      ? topLevelAgentSources
      : nodeType === 'tool'
        ? toolNodeSources
        : nodeType === 'transform'
          ? transformNodeSources
          : nodeType === 'classifier'
            ? classifierSources
            : triggerNodeSources

  const selectedNodeSource = useMemo(() => {
    if (!selectedNode) {
      return undefined
    }

    return sourcesFor(selectedNode.type).find(
      (source) => source.sourceId === selectedNode.sourceId,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourcesFor reads the five memoised lists below.
  }, [classifierSources, selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  const selectedNodeSourceOptions = useMemo(() => {
    if (!selectedNode) {
      return []
    }

    return sourcesFor(selectedNode.type)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourcesFor reads the five memoised lists below.
  }, [classifierSources, selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  // The Add step menu: the triggers, the tools, the converter, the classifier
  // and the agents, each a group of rows. A row places that step and says under its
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
        emptyLabel: '',
        icon: 'listTree',
        items: rows(classifierPresets, 'listTree'),
        key: 'classifier',
        label: t('classifier'),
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
  }, [
    classifierPresets, returnTo, t, topLevelAgentSources, toolNodeSources, transformNodeSources,
    triggerNodeSources,
  ])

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
    const preset = nodeType === 'classifier'
      ? classifierPresets.find((entry) => entry.sourceId === item.key)
      : undefined
    const source = preset ?? sourcesFor(nodeType).find((entry) => entry.sourceId === item.key)
    let position: CanvasPoint
    if (placement) {
      position = { x: placement.x, y: placement.y }
    } else {
      const offset = nextInsertOffsetRef.current
      nextInsertOffsetRef.current =
        (nextInsertOffsetRef.current + CANVAS_NODE_INSERT_OFFSET) %
        (CANVAS_NODE_INSERT_OFFSET * CANVAS_NODE_INSERT_STEPS)
      position = getInsertionPoint(offset, nodes, nodeType)
    }
    const nodeId = crypto.randomUUID()

    setNodes((currentNodes) => [
      ...currentNodes,
      {
        id: nodeId,
        config: source?.config ?? {},
        label: preset?.nodeLabel ?? source?.label ?? item.label,
        // A classifier's card reads its answer type from its settings.
        meta: preset ? undefined : source?.meta ?? item.meta,
        sourceId: preset ? CLASSIFIER_SOURCE_ID : item.key,
        type: nodeType,
        x: position.x,
        y: position.y,
      },
    ])
    const afterNodeId = placement?.afterNodeId
    const afterPort = placement?.afterPort
    if (afterNodeId) {
      // One connection per connector: a classifier's is the outcome's own.
      setConnections((currentConnections) =>
        currentConnections.some((connection) =>
          connection.fromNodeId === afterNodeId && (connection.fromPort ?? null) === (afterPort ?? null))
          ? currentConnections
          : [
              ...currentConnections,
              {
                fromNodeId: afterNodeId,
                ...(afterPort ? { fromPort: afterPort } : {}),
                id: crypto.randomUUID(),
                toNodeId: nodeId,
              },
            ],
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

  // The steps on the selected node's own path back to the start — these are
  // the step outputs it can reference via `{{steps.<id>.output}}` bindings.
  const selectedNodeUpstreamSteps = useMemo(() => {
    if (!selectedNode || selectedNode.type === 'trigger') {
      return []
    }

    return getWorkflowUpstreamNodes(nodes, connections, selectedNode.id)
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
