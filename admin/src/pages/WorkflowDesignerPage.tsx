import '../components/features/workflow-designer/workflow-designer.css'
import { ApiClientError } from '@nessie/client-core'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  HTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'
import { WorkflowV2Page } from './workflow-designer/WorkflowV2Page'
import { WorkflowCanvas } from '../components/features/workflow-designer/WorkflowCanvas'
import { WorkflowCanvasEmptyState } from '../components/features/workflow-designer/WorkflowCanvasEmptyState'
import { WorkflowDesignerAccessGate } from '../components/features/workflow-designer/WorkflowDesignerAccessGate'
import { WorkflowDesignerHeader } from '../components/features/workflow-designer/WorkflowDesignerHeader'
import { useWorkflowDesignerBack } from '../components/features/workflow-designer/useWorkflowDesignerBack'
import { WorkflowNodeInspector } from '../components/features/workflow-designer/WorkflowNodeInspector'
import { WorkflowStepPalette } from '../components/features/workflow-designer/WorkflowStepPalette'
import {
  buildNodeMenuItems,
  buildStepGroupItems,
  buildStepMenuItems,
  type StepMenuTarget,
} from '../components/features/workflow-designer/step-menu-items'
import { useWorkflowTestRun } from '../components/features/workflow-designer/useWorkflowTestRun'
import { ContextMenu, type ContextMenuItem } from '../components/overlays/ContextMenu'
import { useContextMenu } from '../components/overlays/useContextMenu'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'

import { useWorkflowStepSamples, useWorkflowTemplate } from '../facades/workflows/hooks'
import {
  CANVAS_NODE_GAP_X,
  CANVAS_NODE_HANDLE_Y,
  CANVAS_NODE_HEIGHT,
} from '../lib/workflow-designer/constants'
import { getNodeOutputAnchor } from '../lib/workflow-designer/geometry'
import type { StepMenuItem } from '../lib/workflow-designer/types'
import type { CanvasPoint } from '../lib/workflow-designer/viewport'
import { useWorkflowCanvasInteractions } from './workflow-designer/useWorkflowCanvasInteractions'
import { useWorkflowDesignerState } from './workflow-designer/useWorkflowDesignerState'
import { useWorkflowGraphIo } from './workflow-designer/useWorkflowGraphIO'
import { useWorkflowViewport } from './workflow-designer/useWorkflowViewport'
import { useWorkflowSiteAgent } from './workflow-designer/useWorkflowSiteAgent'

const normalizeReturnTo = (pathname: string, search: string, hash: string) =>
  `${pathname}${search}${hash}`

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))

/** The step under a pointer, if the pointer is on one. */
const nodeIdUnder = (target: EventTarget | null): string | undefined =>
  target instanceof Element
    ? target.closest<HTMLElement>('[data-workflow-node-id]')?.dataset.workflowNodeId
    : undefined

/**
 * The workflow designer (docs/standards/workflow-designer.md): one header
 * with the name, the status and the whole-workflow actions, over a canvas
 * that pans and zooms. Steps are added where the work is — the palette on
 * the left, a right-click or long press on the canvas, or the "+" on a step's
 * open output — through one context menu with the kinds of step as its first
 * level. A step's settings open beside the canvas when it is selected. The
 * designer needs a wide screen: on the single-column layout its address
 * says so and offers Back instead of drawing the canvas.
 */
export const WorkflowDesignerPage = () => {
  const location = useLocation()
  // The v2 editor reads its own capability from the workflow service; the
  // sequential designer is gated on the session's owner/admin access.
  return new URLSearchParams(location.search).get('schema') === '2'
    ? <WorkflowV2Page />
    : <WorkflowDesignerAccessGate><SequentialDesignerRoute /></WorkflowDesignerAccessGate>
}

type SequentialDesignerProps = {
  templateId?: string
  template: ReturnType<typeof useWorkflowTemplate>
  onBack: () => void
  onCreated: (id: string) => void
}

// Mount the canvas and its gestures only after reading the requested workflow.
// The route replacement after Create keeps the same editor and in-progress test run.
const SequentialDesignerRoute = () => {
  const { t } = useTranslation('workflows')
  const { workflowTemplateId: id } = useParams<{ workflowTemplateId: string }>()
  const template = useWorkflowTemplate(id)
  const back = useWorkflowDesignerBack()
  const [createdId, setCreatedId] = useState<string>()
  const denied = template.error instanceof ApiClientError && [401, 403, 404, 410].includes(template.error.status)
  if (id && (denied || template.isPlaceholderData || template.data?.id !== id)) {
    return <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader flowOwnsBack onBack={back} title={t('designer')} />
      <QueryState className="p-4" loadingVariant="detail" loadingLabel={t('loadingWorkflow')}
        errorLabel={t('loadWorkflowsError')}
        query={{ isError: true, isLoading: template.isPending || template.isFetching, refetch: template.refetch }}>
        {() => null}
      </QueryState>
    </div>
  }
  return <SequentialDesigner key={id && id !== createdId ? id : 'new'}
    template={template} templateId={id} onBack={back} onCreated={setCreatedId} />
}

const SequentialDesigner = ({ template, templateId, onBack, onCreated }: SequentialDesignerProps) => {
  const { t } = useTranslation('workflows')
  const navigate = useOpenRoute()
  const location = useLocation()


  const canvasRef = useRef<HTMLDivElement | null>(null)
  const nextInsertOffsetRef = useRef(0)
  // The viewport decides where a new step lands, but it needs the steps the
  // state owns; the state reads the viewport's answer through this ref.
  const insertionPointRef = useRef<(offset: number) => CanvasPoint>(() => ({ x: 0, y: 0 }))
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null)
  const contextMenu = useContextMenu()
  const [menuTarget, setMenuTarget] = useState<StepMenuTarget | null>(null)

  const returnTo = normalizeReturnTo(
    location.pathname,
    location.search,
    location.hash,
  )

  const state = useWorkflowDesignerState({
    getInsertionPoint: (offset) => insertionPointRef.current(offset),
    returnTo,
    nextInsertOffsetRef,
  })
  const { setSelectedNodeId } = state

  const clearSelection = useCallback(() => setSelectedNodeId(null), [setSelectedNodeId])

  const viewport = useWorkflowViewport({
    canvasRef,
    nodes: state.nodes,
    onBackgroundClick: clearSelection,
    onStepTap: setSelectedNodeId,
  })
  insertionPointRef.current = viewport.getInsertionPoint

  const canvas = useWorkflowCanvasInteractions({
    connections: state.connections,
    setConnections: state.setConnections,
    nodes: state.nodes,
    setNodes: state.setNodes,
    setSelectedNodeId,
    effectiveToolRef: viewport.effectiveToolRef,
    toWorld: viewport.toWorld,
    viewportRef: viewport.viewportRef,
  })

  const graphIo = useWorkflowGraphIo({
    template,
    templateId,
    onCreated,
    nextInsertOffsetRef,
    isDraggingNode: canvas.isDraggingNode,
    connections: state.connections,
    setConnections: state.setConnections,
    nodes: state.nodes,
    setNodes: state.setNodes,
    selectedNodeConfigError: state.selectedNodeConfigError,
    selectedNodeId: state.selectedNodeId,
    setSelectedNodeId,
    workflowName: state.workflowName,
    setWorkflowName: state.setWorkflowName,
  })

  const testRun = useWorkflowTestRun({
    persistWorkflow: graphIo.persistWorkflow,
    workflowSignature: graphIo.workflowSignature,
    workflowTemplateId: graphIo.workflowTemplateId,
  })

  // §5: the redacted samples behind the transform node's field picker and
  // live preview. Owner-gated server-side; a 404 reads as "no samples yet".
  const stepSamples = useWorkflowStepSamples(graphIo.workflowTemplateId)

  // The step menu opens where the gesture was and remembers what it was on,
  // which decides where the chosen step lands.
  const { toWorld } = viewport
  const targetFor = useCallback(
    (event: { clientX: number; clientY: number; target: EventTarget | null }): StepMenuTarget => {
      const nodeId = nodeIdUnder(event.target)
      return nodeId
        ? { kind: 'node', nodeId }
        : { kind: 'canvas', point: toWorld(event.clientX, event.clientY) }
    },
    [toWorld],
  )
  const openMenuFor = useCallback(
    (element: HTMLElement, target: StepMenuTarget) => {
      setMenuTarget(target)
      contextMenu.openFor(element)
    },
    [contextMenu],
  )

  const { addNodeFromItem, nodes } = state
  const handleStepSelect = useCallback((item: StepMenuItem, target: StepMenuTarget) => {
    if (!item.nodeType) {
      if (item.to) void navigate(item.to, item.state ? { state: item.state } : undefined)
      return
    }
    if (target.kind === 'canvas') {
      addNodeFromItem(item, {
        x: Math.round(target.point.x),
        y: Math.round(target.point.y - CANVAS_NODE_HEIGHT / 2),
      })
      return
    }
    if (target.kind === 'after') {
      const after = nodes.find((node) => node.id === target.nodeId)
      if (after) {
        // Level with the connector it leaves: a step's one output, or the
        // classifier outcome whose "+" was pressed.
        const anchor = getNodeOutputAnchor(after, target.port)
        addNodeFromItem(item, {
          afterNodeId: after.id,
          afterPort: target.port,
          x: anchor.x + CANVAS_NODE_GAP_X,
          y: anchor.y - CANVAS_NODE_HANDLE_Y,
        })
      }
      return
    }
    addNodeFromItem(item)
  }, [addNodeFromItem, navigate, nodes])

  const menuItems = useMemo<ContextMenuItem[]>(() => {
    if (!menuTarget) return []
    if (menuTarget.kind === 'node') {
      const node = nodes.find((candidate) => candidate.id === menuTarget.nodeId)
      if (!node) return []
      return buildNodeMenuItems(node, {
        onOpenSettings: () => setSelectedNodeId(node.id),
        onRemove: () => setPendingRemoval(node.id),
      }, t)
    }
    if (menuTarget.kind === 'palette') {
      const group = state.stepMenuGroups.find((candidate) => candidate.key === menuTarget.group)
      return group ? buildStepGroupItems(group, (item) => handleStepSelect(item, menuTarget), t) : []
    }
    return buildStepMenuItems(
      state.stepMenuGroups,
      (item) => handleStepSelect(item, menuTarget),
      t,
      { allowTriggers: menuTarget.kind !== 'after' },
    )
  }, [handleStepSelect, menuTarget, nodes, setSelectedNodeId, state.stepMenuGroups, t])
  const menuNode = menuTarget?.kind === 'node'
    ? nodes.find((candidate) => candidate.id === menuTarget.nodeId)
    : undefined

  // The canvas carries the viewport's gestures and the context menu's, merged:
  // a right-click or long press opens the step menu at the pointer, Shift+F10
  // opens it for the middle of the view.
  const trigger = contextMenu.triggerProps
  const pointerAndMenu = (
    own: ((event: ReactPointerEvent<HTMLDivElement>) => void) | undefined,
    menu: ((event: ReactPointerEvent<HTMLElement>) => void) | undefined,
  ) => (event: ReactPointerEvent<HTMLDivElement>) => {
    own?.(event)
    menu?.(event)
  }
  const canvasProps: HTMLAttributes<HTMLDivElement> = {
    ...viewport.canvasProps,
    onClickCapture: trigger.onClickCapture,
    onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => {
      setMenuTarget(targetFor(event))
      contextMenu.openAt(event)
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
      viewport.canvasProps.onKeyDown(event)
      if (event.defaultPrevented) return
      setMenuTarget({ kind: 'center' })
      trigger.onKeyDown?.(event)
    },
    onPointerCancel: pointerAndMenu(viewport.canvasProps.onPointerCancel, trigger.onPointerCancel),
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'touch') setMenuTarget(targetFor(event))
      viewport.canvasProps.onPointerDown(event)
      trigger.onPointerDown?.(event)
    },
    onPointerMove: pointerAndMenu(viewport.canvasProps.onPointerMove, trigger.onPointerMove),
    onPointerUp: pointerAndMenu(viewport.canvasProps.onPointerUp, trigger.onPointerUp),
  }

  // Delete or Backspace removes the selected step — asked first, since there
  // is no undo — unless the person is typing somewhere.
  const selectedNodeId = state.selectedNodeId
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      if (!selectedNodeId || pendingRemoval || isEditable(event.target)) return
      event.preventDefault()
      setPendingRemoval(selectedNodeId)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [pendingRemoval, selectedNodeId])

  const pendingNode = pendingRemoval
    ? nodes.find((node) => node.id === pendingRemoval)
    : undefined

  // Selecting a step opens its settings beside the canvas, which may now
  // cover it: the canvas pans the least that keeps the step in view.
  const { ensureNodeVisible } = viewport
  const selectedNode = state.selectedNode
  useEffect(() => {
    if (selectedNode) ensureNodeVisible(selectedNode)
    // Only a change of selection pans; a drag of the selected step must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedNode identity changes on every drag frame.
  }, [ensureNodeVisible, selectedNode?.id])

  useWorkflowSiteAgent(canvasRef, {
    enabled: !graphIo.isWorkflowTemplateLoading,
    nodes, connections: state.connections, selectedNodeId,
    select: canvas.selectNode, move: canvas.moveNode, connect: canvas.connectNodes,
    remove: setPendingRemoval, removeConnection: canvas.handleConnectionDelete,
    add: (afterNodeId, port) => {
      if (canvasRef.current) openMenuFor(canvasRef.current,
        afterNodeId ? { kind: 'after', nodeId: afterNodeId, port } : { kind: 'center' })
    },
  })



  return (
    <div
      aria-label={t('workflowDesignerAria')}
      className="flex h-full w-full flex-col bg-[color:var(--surface-inverse)]"
    >
      <WorkflowDesignerHeader
        workflowName={state.workflowName}
        onWorkflowNameChange={state.setWorkflowName}
        isWorkflowTemplateLoading={graphIo.isWorkflowTemplateLoading || graphIo.reloading}
        saveError={graphIo.saveError ?? testRun.error}
        saveMessage={graphIo.saveMessage}
        onRetrySave={graphIo.retrySave}
        workflowTemplateId={graphIo.workflowTemplateId}
        hasWorkflowToSave={graphIo.hasWorkflowToSave}
        isSavingWorkflow={graphIo.isSavingWorkflow}
        onBack={onBack}
        onCreate={() => {
          void graphIo.persistWorkflow('manual').catch(() => undefined)
        }}
        onTestRun={() => {
          void testRun.startTestRun()
        }}
        testRunState={testRun.state}
        versionConflict={graphIo.versionConflict}
        onKeepMine={graphIo.keepMyWorkflow}
        onTakeTheirs={graphIo.takeTheirWorkflow}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        <WorkflowCanvas
          canvasRef={canvasRef}
          canvasProps={canvasProps}
          connections={state.connections}
          connectionLayouts={canvas.connectionLayouts}
          controls={{
            onFit: viewport.fit,
            onResetZoom: viewport.resetZoom,
            onZoomIn: viewport.zoomIn,
            onZoomOut: viewport.zoomOut,
          }}
          draftConnection={canvas.draftConnection}
          emptyState={<WorkflowCanvasEmptyState />}
          toolbar={
            <WorkflowStepPalette
              groups={state.stepMenuGroups}
              onOpen={(group, element) => openMenuFor(element, { group: group.key, kind: 'palette' })}
              onToolChange={viewport.setTool}
              openGroup={contextMenu.anchor && menuTarget?.kind === 'palette' ? menuTarget.group : null}
              tool={viewport.effectiveTool}
            />
          }
          handTool={viewport.effectiveTool === 'pan'}
          hoveredHandle={canvas.hoveredHandle}
          hoveredConnectionId={canvas.hoveredConnectionId}
          setHoveredConnectionId={canvas.setHoveredConnectionId}
          invalidDraftTarget={canvas.invalidDraftTarget}
          isPanning={viewport.isPanning}
          nodes={state.nodes}
          selectedNodeId={state.selectedNodeId}
          sourceLabels={state.sourceLabels}
          stepRunsByNodeId={testRun.stepRunsByNodeId}
          dragStateRef={canvas.dragStateRef}
          onNodeActivate={canvas.selectNode}
          onNodePointerDown={canvas.handleNodePointerDown}
          onNodeAddAfter={(nodeId, element, port) => openMenuFor(element, { kind: 'after', nodeId, port })}
          onNodeRemove={setPendingRemoval}
          onConnectionStart={canvas.handleConnectionStart}
          connectorSelection={canvas.connectorSelection}
          onConnectionDelete={canvas.handleConnectionDelete}
          viewport={viewport.viewport}
        />

        {selectedNode ? (
          <aside className="h-[48%] shrink-0 overflow-hidden rounded-t-2xl border border-[var(--line)] md:h-full md:w-[336px] md:rounded-none">
            <WorkflowNodeInspector
              channels={state.channels}
              configDraft={state.selectedNodeConfigDraft}
              configError={state.selectedNodeConfigError}
              node={selectedNode}
              nodeSource={state.selectedNodeSource}
              nodeSourceOptions={state.selectedNodeSourceOptions}
              stepRun={testRun.stepRunsByNodeId.get(selectedNode.id)}
              stepSamples={stepSamples.data}
              upstreamSteps={state.selectedNodeUpstreamSteps}
              onClose={clearSelection}
              onConfigChange={state.handleSelectedNodeConfigChange}
              onConfigPatch={state.handleSelectedNodeConfigPatch}
              onLabelChange={state.handleSelectedNodeLabelChange}
              onRemove={() => setPendingRemoval(selectedNode.id)}
              onSourceChange={state.handleSelectedNodeSourceChange}
            />
          </aside>
        ) : null}
      </div>

      <ContextMenu
        anchor={contextMenu.anchor}
        items={menuItems}
        label={menuNode ? menuNode.label : t('addStep')}
        onClose={contextMenu.close}
        // A flyout from the palette or a step's "+" opens beside what was pressed.
        placement={menuTarget?.kind === 'palette' || menuTarget?.kind === 'after' ? 'right' : 'bottom-start'}
        returnFocusRef={canvasRef}
      />

      <ConfirmDialog
        body={t('removeStepBody')}
        confirmLabel={t('removeStep')}
        destructive
        onCancel={() => setPendingRemoval(null)}
        onConfirm={() => {
          if (pendingRemoval) state.removeNode(pendingRemoval)
          setPendingRemoval(null)
        }}
        open={pendingNode !== undefined}
        title={t('removeStepQuestion', { name: pendingNode?.label ?? '' })}
      />
    </div>
  )
}
