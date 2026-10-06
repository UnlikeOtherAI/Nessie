import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MutableRefObject, RefObject } from 'react'
import { faShuffle } from '@fortawesome/free-solid-svg-icons'
import { WORKFLOW_CLASSIFIER_KINDS } from '@nessie/schemas'
import { useAgents } from '../../facades/agents/hooks'
import { useChannels } from '../../facades/channels/hooks'
import { useTools } from '../../facades/tools/hooks'
import { CANVAS_NODE_INSERT_OFFSET, CANVAS_NODE_INSERT_STEPS, DEFAULT_WORKFLOW_NAME, WORKFLOW_TOOL_NODE_IDS, WORKFLOW_TRIGGER_TYPE_LABELS } from '../../lib/workflow-designer/constants'
import { getCanvasInsertionPoint } from '../../lib/workflow-designer/geometry'
import { formatJson, readJsonObject } from '../../lib/workflow-designer/json'
import { getWorkflowUpstreamNodes } from '../../lib/workflow-designer/canvas-structure'
import {
  buildClassifierPreset,
  CLASSIFIER_SOURCE_ID,
  pruneClassifierConnections,
} from '../../lib/workflow-designer/classifier'
import { getWorkflowNodeInitialConfig, getWorkflowNodeLabel, getWorkflowNodeMeta } from '../../lib/workflow-designer/node-sources'
import type {
  ToolbarAction,
  ToolbarMenuItem,
  WorkflowCanvasNode,
  WorkflowConnection,
} from '../../lib/workflow-designer/types'

type UseWorkflowDesignerStateInput = {
  canvasRef: RefObject<HTMLDivElement | null>
  returnTo: string
  nextInsertOffsetRef: MutableRefObject<number>
}

export const useWorkflowDesignerState = ({
  canvasRef,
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
          label: getWorkflowNodeLabel('tool', tool),
          meta: tool.safe === false ? t('restricted') : t('safe'),
          nodeType: 'tool' as const,
          sourceId: tool.id,
        })),
    [t, tools],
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

  // One source per answer type: the toolbar offers the three questions Jev
  // can answer, and each places a classifier already set up for it.
  const classifierNodeSources = useMemo(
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
      setSelectedNodeId(nodes[0]?.id ?? null)
    }
  }, [nodes, selectedNodeId])

  const selectedNodeSource = useMemo(() => {
    // A classifier is configured in the inspector, not picked from a list.
    if (!selectedNode || selectedNode.type === 'classifier') {
      return undefined
    }

    const sources =
      selectedNode.type === 'agent'
        ? topLevelAgentSources
        : selectedNode.type === 'tool'
          ? toolNodeSources
          : selectedNode.type === 'transform'
            ? transformNodeSources
            : triggerNodeSources

    return sources.find((source) => source.sourceId === selectedNode.sourceId)
  }, [selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  const selectedNodeSourceOptions = useMemo(() => {
    if (!selectedNode || selectedNode.type === 'classifier') {
      return []
    }

    return selectedNode.type === 'agent'
      ? topLevelAgentSources
      : selectedNode.type === 'tool'
        ? toolNodeSources
        : selectedNode.type === 'transform'
          ? transformNodeSources
          : triggerNodeSources
  }, [selectedNode, topLevelAgentSources, toolNodeSources, transformNodeSources, triggerNodeSources])

  const toolbarActions = useMemo<ToolbarAction[]>(() => {
    return [
      {
        createItem: {
          icon: 'plus',
          key: 'new-trigger',
          label: t('newTrigger'),
        },
        emptyLabel: t('noTriggersShort'),
        icon: 'zap',
        items: triggerNodeSources.map((source) => ({
          icon: 'zap',
          key: source.sourceId,
          label: source.label,
          meta: source.meta,
          nodeType: source.nodeType,
        })),
        key: 'trigger',
        label: t('stepType.trigger'),
        sectionLabel: t('allTriggers'),
      },
      {
        createItem: {
          icon: 'plus',
          key: 'new-tool',
          label: t('newTool'),
        },
        emptyLabel: t('noTools'),
        icon: 'tools',
  faShuffle,
        items: toolNodeSources.map((source) => ({
          icon: 'tools',
  faShuffle,
          key: source.sourceId,
          label: source.label,
          meta: source.meta,
          nodeType: source.nodeType,
        })),
        key: 'tools',
        label: t('tools'),
        sectionLabel: t('allTools'),
      },
      {
        emptyLabel: '',
        icon: 'arrowRightLeft',
        items: transformNodeSources.map((source) => ({
          icon: 'arrowRightLeft',
          key: source.sourceId,
          label: source.label,
          meta: source.meta,
          nodeType: source.nodeType,
        })),
        key: 'transform',
        label: t('transform'),
        sectionLabel: t('deterministicConverter'),
      },
      {
        emptyLabel: '',
        icon: 'listTree',
        items: classifierNodeSources.map((source) => ({
          icon: 'listTree',
          key: source.sourceId,
          label: source.label,
          meta: source.meta,
          nodeType: source.nodeType,
        })),
        key: 'classifier',
        label: t('classifier'),
        sectionLabel: t('classify.toolbarSection'),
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
        items: topLevelAgentSources.map((source) => ({
          icon: 'bot',
          key: source.sourceId,
          label: source.label,
          meta: source.meta,
          nodeType: source.nodeType,
        })),
        key: 'agents',
        label: t('agents'),
        sectionLabel: t('topLevelAgents'),
      },
    ]
  }, [
    classifierNodeSources, returnTo, t, topLevelAgentSources, toolNodeSources, transformNodeSources,
    triggerNodeSources,
  ])

  const addNodeFromItem = (item: ToolbarMenuItem) => {
    if (!item.nodeType) {
      return
    }

    const nodeType = item.nodeType
    const classifierSource =
      nodeType === 'classifier'
        ? classifierNodeSources.find((entry) => entry.sourceId === item.key)
        : undefined
    const source =
      classifierSource
      ?? (nodeType === 'agent'
        ? topLevelAgentSources.find((entry) => entry.sourceId === item.key)
        : nodeType === 'tool'
          ? toolNodeSources.find((entry) => entry.sourceId === item.key)
          : nodeType === 'transform'
            ? transformNodeSources.find((entry) => entry.sourceId === item.key)
            : triggerNodeSources.find((entry) => entry.sourceId === item.key))
    const offset = nextInsertOffsetRef.current
    nextInsertOffsetRef.current =
      (nextInsertOffsetRef.current + CANVAS_NODE_INSERT_OFFSET) %
      (CANVAS_NODE_INSERT_OFFSET * CANVAS_NODE_INSERT_STEPS)

    const insertionPoint = getCanvasInsertionPoint(canvasRef.current, offset)
    const nodeId = crypto.randomUUID()

    setNodes((currentNodes) => [
      ...currentNodes,
      {
        id: nodeId,
        config: source?.config ?? {},
        label: classifierSource?.nodeLabel ?? source?.label ?? item.label,
        // A classifier's card reads its answer type from its config.
        meta: classifierSource ? undefined : source?.meta ?? item.meta,
        sourceId: classifierSource ? CLASSIFIER_SOURCE_ID : item.key,
        type: nodeType,
        x: insertionPoint.x,
        y: insertionPoint.y,
      },
    ])
    setSelectedNodeId(nodeId)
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

    const sources =
      selectedNode.type === 'agent'
        ? topLevelAgentSources
        : selectedNode.type === 'tool'
          ? toolNodeSources
          : triggerNodeSources
    const nextSource = sources.find((source) => source.sourceId === sourceId)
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
    toolbarActions,
    addNodeFromItem,
    handleSelectedNodeLabelChange,
    handleSelectedNodeSourceChange,
    handleSelectedNodeConfigChange,
    handleSelectedNodeConfigPatch,
  }
}
