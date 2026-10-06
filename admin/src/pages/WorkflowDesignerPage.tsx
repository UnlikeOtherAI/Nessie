import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { WorkflowCanvas } from '../components/features/workflow-designer/WorkflowCanvas'
import { WorkflowCanvasEmptyState } from '../components/features/workflow-designer/WorkflowCanvasEmptyState'
import {
  buildStepMenu,
  WorkflowDesignerHeader,
} from '../components/features/workflow-designer/WorkflowDesignerHeader'
import { WorkflowNodeInspector } from '../components/features/workflow-designer/WorkflowNodeInspector'
import { useWorkflowTestRun } from '../components/features/workflow-designer/useWorkflowTestRun'
import { Sheet } from '../components/overlays/Sheet'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { useWorkflowStepSamples } from '../facades/workflows/hooks'
import type { StepMenuItem } from '../lib/workflow-designer/types'
import type { CanvasPoint } from '../lib/workflow-designer/viewport'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useWorkflowCanvasInteractions } from './workflow-designer/useWorkflowCanvasInteractions'
import { useWorkflowDesignerState } from './workflow-designer/useWorkflowDesignerState'
import { useWorkflowGraphIo } from './workflow-designer/useWorkflowGraphIO'
import { useWorkflowViewport } from './workflow-designer/useWorkflowViewport'

const normalizeReturnTo = (pathname: string, search: string, hash: string) =>
  `${pathname}${search}${hash}`

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))

/**
 * The workflow designer (docs/standards/workflow-designer.md): one header
 * with the name, the status and the actions — Add step among them — over a
 * canvas that pans and zooms, with a step's settings beside it on a wide
 * screen and in a sheet on a phone, where a tap on a step opens them.
 */
export const WorkflowDesignerPage = () => {
  const { t } = useTranslation('workflows')
  const navigate = useNavigate()
  const location = useLocation()
  const layout = useNavigationLayout()

  const canvasRef = useRef<HTMLDivElement | null>(null)
  const nextInsertOffsetRef = useRef(0)
  // The viewport decides where a new step lands, but it needs the steps the
  // state owns; the state reads the viewport's answer through this ref.
  const insertionPointRef = useRef<(offset: number) => CanvasPoint>(() => ({ x: 0, y: 0 }))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null)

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

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null)
    setSettingsOpen(false)
  }, [setSelectedNodeId])

  const viewport = useWorkflowViewport({
    canvasRef,
    nodes: state.nodes,
    onBackgroundClick: clearSelection,
  })
  insertionPointRef.current = viewport.getInsertionPoint

  const openSettings = useCallback(() => setSettingsOpen(true), [])

  const canvas = useWorkflowCanvasInteractions({
    connections: state.connections,
    setConnections: state.setConnections,
    nodes: state.nodes,
    setNodes: state.setNodes,
    setSelectedNodeId,
    onNodeTap: openSettings,
    toWorld: viewport.toWorld,
    viewportRef: viewport.viewportRef,
  })

  const graphIo = useWorkflowGraphIo({
    nextInsertOffsetRef,
    isDraggingNode: canvas.isDraggingNode,
    connections: state.connections,
    setConnections: state.setConnections,
    nodes: state.nodes,
    setNodes: state.setNodes,
    setSelectedNodeId,
    workflowName: state.workflowName,
    setWorkflowName: state.setWorkflowName,
  })

  const testRun = useWorkflowTestRun({
    persistWorkflow: graphIo.persistWorkflow,
    workflowTemplateId: graphIo.workflowTemplateId,
  })

  // §5: the redacted samples behind the transform node's field picker and
  // live preview. Owner-gated server-side; a 404 reads as "no samples yet".
  const stepSamples = useWorkflowStepSamples(graphIo.workflowTemplateId)

  const { addNodeFromItem } = state
  const handleStepSelect = useCallback((item: StepMenuItem) => {
    if (item.nodeType) {
      addNodeFromItem(item)
      return
    }
    if (!item.to) {
      return
    }
    void navigate(item.to, item.state ? { state: item.state } : undefined)
  }, [addNodeFromItem, navigate])

  const stepMenu = useMemo(
    () => buildStepMenu(state.stepMenuGroups, handleStepSelect, t),
    [handleStepSelect, state.stepMenuGroups, t],
  )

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
    ? state.nodes.find((node) => node.id === pendingRemoval)
    : undefined

  const settings = state.selectedNode ? (
    <WorkflowNodeInspector
      channels={state.channels}
      configDraft={state.selectedNodeConfigDraft}
      configError={state.selectedNodeConfigError}
      node={state.selectedNode}
      nodeSource={state.selectedNodeSource}
      nodeSourceOptions={state.selectedNodeSourceOptions}
      stepRun={testRun.stepRunsByNodeId.get(state.selectedNode.id)}
      stepSamples={stepSamples.data}
      upstreamSteps={state.selectedNodeUpstreamSteps}
      onClose={layout === 'single' ? () => setSettingsOpen(false) : clearSelection}
      onConfigChange={state.handleSelectedNodeConfigChange}
      onConfigPatch={state.handleSelectedNodeConfigPatch}
      onLabelChange={state.handleSelectedNodeLabelChange}
      onRemove={() => setPendingRemoval(state.selectedNode!.id)}
      onSourceChange={state.handleSelectedNodeSourceChange}
    />
  ) : null

  return (
    <div
      aria-label={t('workflowDesignerAria')}
      className="flex h-full w-full flex-col bg-[color:var(--surface-inverse)]"
    >
      <WorkflowDesignerHeader
        workflowName={state.workflowName}
        onWorkflowNameChange={state.setWorkflowName}
        isWorkflowTemplateLoading={graphIo.isWorkflowTemplateLoading}
        saveError={graphIo.saveError ?? testRun.error}
        saveMessage={graphIo.saveMessage}
        workflowTemplateId={graphIo.workflowTemplateId}
        autoSaveDraft={graphIo.autoSaveDraft}
        onToggleAutoSaveDraft={() =>
          graphIo.setAutoSaveDraft((currentValue) => !currentValue)
        }
        hasWorkflowToSave={graphIo.hasWorkflowToSave}
        isSavingWorkflow={graphIo.isSavingWorkflow}
        onBack={graphIo.handleBack}
        onSave={() => {
          void graphIo.persistWorkflow('manual').catch(() => undefined)
        }}
        onTestRun={() => {
          void testRun.startTestRun()
        }}
        stepMenu={stepMenu}
        testRunState={testRun.state}
        versionConflict={graphIo.versionConflict}
        onKeepMine={graphIo.keepMyWorkflow}
        onTakeTheirs={graphIo.takeTheirWorkflow}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <WorkflowCanvas
          canvasRef={canvasRef}
          canvasProps={viewport.canvasProps}
          connections={state.connections}
          connectionLayouts={canvas.connectionLayouts}
          controls={{
            onFit: viewport.fit,
            onResetZoom: viewport.resetZoom,
            onZoomIn: viewport.zoomIn,
            onZoomOut: viewport.zoomOut,
          }}
          draftConnection={canvas.draftConnection}
          emptyState={<WorkflowCanvasEmptyState stepMenu={stepMenu} />}
          hoveredHandle={canvas.hoveredHandle}
          hoveredConnectionId={canvas.hoveredConnectionId}
          setHoveredConnectionId={canvas.setHoveredConnectionId}
          invalidDraftTarget={canvas.invalidDraftTarget}
          isPanning={viewport.isPanning}
          nodes={state.nodes}
          selectedNodeId={state.selectedNodeId}
          stepRunsByNodeId={testRun.stepRunsByNodeId}
          dragStateRef={canvas.dragStateRef}
          onNodePointerDown={canvas.handleNodePointerDown}
          onNodeRemove={setPendingRemoval}
          onConnectionStart={canvas.handleConnectionStart}
          onConnectionDelete={canvas.handleConnectionDelete}
          viewport={viewport.viewport}
        />

        {layout === 'split' && settings ? (
          <aside className="w-[336px] shrink-0 border-l border-[var(--line)]">
            {settings}
          </aside>
        ) : null}
      </div>

      {layout === 'single' ? (
        <Sheet
          onClose={() => setSettingsOpen(false)}
          open={settingsOpen && settings !== null}
          side="right"
          size="md"
          title={t('stepSettings')}
        >
          {settings}
        </Sheet>
      ) : null}

      <ConfirmDialog
        body={t('removeStepBody')}
        confirmLabel={t('removeStep')}
        destructive
        onCancel={() => setPendingRemoval(null)}
        onConfirm={() => {
          if (pendingRemoval) state.removeNode(pendingRemoval)
          setPendingRemoval(null)
          setSettingsOpen(false)
        }}
        open={pendingNode !== undefined}
        title={t('removeStepQuestion', { name: pendingNode?.label ?? '' })}
      />
    </div>
  )
}
