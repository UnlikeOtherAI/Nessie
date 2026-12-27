import { useOpenRoute } from '../../navigation/useOpenRoute'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import i18n from '../../i18n/i18n'
import { claimError } from '../../lib/claimed-errors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useParams } from 'react-router-dom'
import {
  useCreateWorkflowTemplate,
  useUpdateWorkflowTemplate,
  useWorkflowTemplate,
} from '../../facades/workflows/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { workflowKeys } from '../../facades/workflows/keys'
import { useDraft } from '../../hooks/useDraft'
import { readStoredString } from '../../lib/draft-storage'
import { useWorkflowDesignerBack } from '../../components/features/workflow-designer/useWorkflowDesignerBack'
import {
  CANVAS_NODE_INSERT_OFFSET,
  CANVAS_NODE_INSERT_STEPS,
  DEFAULT_WORKFLOW_NAME,
} from '../../lib/workflow-designer/constants'
import {
  clearWorkflowDraft,
  reviveWorkflowDraft,
  workflowDraftStorageKey,
} from '../../lib/workflow-designer/draft-storage'
import { WorkflowCanvasStructureError, type WorkflowPreservedStep } from '../../lib/workflow-designer/graph-serialization'
import { extractWorkflowSaveError } from '../../facades/workflows/save-error'
import { buildValidatedWorkflowPayload } from '../../lib/workflow-designer/validate-nodes'
import { parseWorkflowTemplate } from '../../lib/workflow-designer/template-parsing'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowDesignerDraft,
} from '../../lib/workflow-designer/types'

const emptyWorkflow: WorkflowDesignerDraft = { connections: [], nodes: [], workflowName: DEFAULT_WORKFLOW_NAME }
const isEmptyWorkflow = (draft: WorkflowDesignerDraft) =>
  draft.nodes.length === 0 && draft.workflowName.trim() === DEFAULT_WORKFLOW_NAME

type UseWorkflowGraphIoInput = {
  templateId?: string
  onCreated?: (id: string) => void
  nextInsertOffsetRef: MutableRefObject<number>
  isDraggingNode: boolean
  connections: WorkflowConnection[]
  setConnections: Dispatch<SetStateAction<WorkflowConnection[]>>
  nodes: WorkflowCanvasNode[]
  setNodes: Dispatch<SetStateAction<WorkflowCanvasNode[]>>
  selectedNodeConfigError?: string | null
  selectedNodeId?: string | null
  setSelectedNodeId: Dispatch<SetStateAction<string | null>>
  workflowName: string
  setWorkflowName: Dispatch<SetStateAction<string>>
}

export const useWorkflowGraphIo = ({
  templateId,
  onCreated,
  nextInsertOffsetRef,
  isDraggingNode,
  connections,
  setConnections,
  nodes,
  setNodes,
  selectedNodeConfigError,
  selectedNodeId,
  setSelectedNodeId,
  workflowName,
  setWorkflowName,
}: UseWorkflowGraphIoInput) => {
  const contentContext = useRef(readTeamContentContext()).current
  const navigate = useOpenRoute()
  const queryClient = useQueryClient()
  const location = useLocation()
  const params = useParams<{ workflowTemplateId?: string }>()
  const routeWorkflowTemplateId = templateId ?? params.workflowTemplateId
  const [createdWorkflowId, setCreatedWorkflowId] = useState<string | undefined>(undefined)
  const workflowTemplateId = routeWorkflowTemplateId ?? createdWorkflowId

  useEffect(() => {
    if (routeWorkflowTemplateId && createdWorkflowId) {
      setCreatedWorkflowId(undefined)
    }
  }, [createdWorkflowId, routeWorkflowTemplateId])
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const template = useWorkflowTemplate(workflowTemplateId, isOrganizationAdmin)
  const workflowTemplate = template.data?.id === workflowTemplateId && !template.isPlaceholderData
    ? template.data : undefined
  const isWorkflowTemplateLoading = template.isLoading
  const [restoredId, restored] = useState<string>()
  const [reload, setReload] = useState(0)
  const [reloading, setReloading] = useState(false)
  const saving = useRef(false)
  const createWorkflowTemplate = useCreateWorkflowTemplate()
  const updateWorkflowTemplate = useUpdateWorkflowTemplate()

  const hydratedWorkflowIdRef = useRef<string | null>(null)
  // W10: steps the canvas cannot render, kept verbatim and spliced back into
  // the graph at their original position on save.
  const preservedStepsRef = useRef<WorkflowPreservedStep[]>([])
  // Original step order of the graph this designer hydrated from — set by
  // `parseWorkflowTemplate`, threaded explicitly into `buildWorkflowGraph` so
  // preserved and loaded-but-unconnected steps keep their original position
  // on save (W10). Empty for a brand-new, never-loaded graph.
  const loadedStepOrderRef = useRef<string[]>([])
  const lastSavedWorkflowSignatureRef = useRef<string | null>(null)
  // The template version this designer hydrated from, advanced on every save it
  // makes. Sent as `If-Match` so a second editor's save is refused rather than
  // silently overwritten (docs/navigation/overview.md → "Drafts").
  const expectedVersionRef = useRef<number | null>(null)
  // Set when the server refused a save as stale: the header offers the choice
  // in place — keep mine (save unconditionally) or take theirs (rehydrate).
  const [versionConflict, setVersionConflict] = useState(false)
  const draftKey = workflowTemplateId ? null : workflowDraftStorageKey(undefined, contentContext)
  const { readDraft, setDraft, clear: clearNewDraft } = useDraft(draftKey, {
    initial: emptyWorkflow, revive: reviveWorkflowDraft, isEmpty: isEmptyWorkflow,
  })
  // Signature of the last graph the server rejected — autosave skips it so a
  // validation error doesn't turn into a request loop; manual save always retries.
  const lastFailedSignatureRef = useRef<string | null>(null)

  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  const handleBack = useWorkflowDesignerBack()

  const workflowSignature = useMemo(
    () =>
      JSON.stringify({
        connections,
        nodes,
        workflowName: workflowName.trim(),
      }),
    [connections, nodes, workflowName],
  )

  const hasWorkflowToSave = nodes.length > 0 && workflowName.trim().length > 0
  const isSavingWorkflow =
    createWorkflowTemplate.isPending || updateWorkflowTemplate.isPending
  const hasUnsavedChanges =
    hasWorkflowToSave &&
    workflowSignature !== lastSavedWorkflowSignatureRef.current

  useEffect(() => {
    if (workflowTemplateId) {
      return
    }

    if (hydratedWorkflowIdRef.current === 'draft') {
      return
    }

    hydratedWorkflowIdRef.current = 'draft'
    const draft = readDraft()
    restored('draft')
    preservedStepsRef.current = []
    loadedStepOrderRef.current = []
    expectedVersionRef.current = null
    lastFailedSignatureRef.current = null
    setVersionConflict(false)
    setSaveMessage(null)
    setSaveError(null)
    setConnections(draft.connections)
    setNodes(draft.nodes)
    setWorkflowName(draft.workflowName)
    setSelectedNodeId(null)
    nextInsertOffsetRef.current =
      (draft.nodes.length % CANVAS_NODE_INSERT_STEPS) * CANVAS_NODE_INSERT_OFFSET
    lastSavedWorkflowSignatureRef.current = null
  }, [
    nextInsertOffsetRef,
    readDraft,
    setConnections,
    setNodes,
    setSelectedNodeId,
    setWorkflowName,
    workflowTemplateId,
  ])

  useEffect(() => {
    if (!workflowTemplateId || !workflowTemplate || !isCurrentTeamContent(contentContext)) {
      return
    }

    if (hydratedWorkflowIdRef.current === workflowTemplateId) {
      return
    }

    const parsedWorkflow = parseWorkflowTemplate(
      workflowTemplate.graph,
      workflowTemplate.triggers,
    )
    preservedStepsRef.current = parsedWorkflow.preservedSteps
    loadedStepOrderRef.current = parsedWorkflow.loadedStepOrder
    hydratedWorkflowIdRef.current = workflowTemplateId
    restored(workflowTemplateId)
    setReloading(false)
    expectedVersionRef.current = workflowTemplate.version
    setVersionConflict(false)
    setConnections(parsedWorkflow.connections)
    setNodes(parsedWorkflow.nodes)
    setWorkflowName(workflowTemplate.name)
    setSelectedNodeId(null)
    nextInsertOffsetRef.current =
      (parsedWorkflow.nodes.length % CANVAS_NODE_INSERT_STEPS) *
      CANVAS_NODE_INSERT_OFFSET
    lastSavedWorkflowSignatureRef.current = JSON.stringify({
      connections: parsedWorkflow.connections,
      nodes: parsedWorkflow.nodes,
      workflowName: workflowTemplate.name.trim(),
    })
    clearWorkflowDraft(workflowTemplateId, contentContext)
  }, [
    contentContext,
    nextInsertOffsetRef,
    setConnections,
    setNodes,
    setSelectedNodeId,
    setWorkflowName,
    workflowTemplate,
    reload,
    workflowTemplateId,
  ])

  const persistWorkflow = useCallback(
    async (mode: 'auto' | 'manual' | 'overwrite') => {
      if (reloading || (versionConflict && mode !== 'overwrite')
        || isSavingWorkflow || saving.current || !isCurrentTeamContent(contentContext)
        || (workflowTemplateId && hydratedWorkflowIdRef.current !== workflowTemplateId)) {
        return null
      }
      if (!hasWorkflowToSave) {
        if (mode !== 'auto') {
          setSaveError(i18n.t('testRunNeedsStep', { ns: 'workflows' }))
        }
        return null
      }

      setSaveError(null)

      // Validate step config + W11 canvas structure locally before any request.
      let payload
      try {
        payload = buildValidatedWorkflowPayload({
          connections,
          loadedStepOrder: loadedStepOrderRef.current,
          nodes,
          preservedSteps: preservedStepsRef.current,
          selectedNodeConfigError,
          selectedNodeId,
          workflowName,
        })
      } catch (error) {
        lastFailedSignatureRef.current = workflowSignature
        const message = extractWorkflowSaveError(error, i18n.t('saveError', { ns: 'workflows' }))
        setSaveError(message)
        if (mode !== 'auto' && error instanceof WorkflowCanvasStructureError && error.nodeId) {
          setSelectedNodeId(error.nodeId)
        }
        throw error
      }

      let savedWorkflow
      saving.current = true
      try {
        savedWorkflow = workflowTemplateId
          ? await updateWorkflowTemplate.mutateAsync({
              ...payload,
              workflowTemplateId,
              // "Keep mine" is a person's explicit overwrite, so it drops the
              // precondition rather than guessing at the current version.
              ...(mode !== 'overwrite' && expectedVersionRef.current !== null
                ? { expectedVersion: expectedVersionRef.current }
                : {}),
            })
          : await createWorkflowTemplate.mutateAsync(payload)
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'WORKFLOW_TEMPLATE_VERSION_CONFLICT') {
          // Not a failure of this draft: somebody else saved. The graph stays
          // exactly as it is and the header asks which one wins.
          lastFailedSignatureRef.current = workflowSignature
          setVersionConflict(true)
          throw error
        }
        // Surface server-side validation (400 WORKFLOW_TEMPLATE_INVALID etc.)
        // in the designer's alert banner instead of dying as an unhandled rejection.
        lastFailedSignatureRef.current = workflowSignature
        setSaveError(extractWorkflowSaveError(error, i18n.t('saveError', { ns: 'workflows' })))
        // The banner owns this failure; the app-wide toast would repeat it.
        claimError(error)
        throw error
      } finally {
        saving.current = false
      }
      if (!isCurrentTeamContent(contentContext)) return null

      expectedVersionRef.current = savedWorkflow.version
      lastFailedSignatureRef.current = null
      setVersionConflict(false)
      setSaveError(null)
      lastSavedWorkflowSignatureRef.current = JSON.stringify({
        connections,
        nodes,
        workflowName: workflowName.trim(),
      })
      if (workflowTemplateId) clearWorkflowDraft(workflowTemplateId, contentContext)
      else clearNewDraft()
      setSaveMessage(mode === 'auto' ? i18n.t('draftSaved', { ns: 'workflows' }) : i18n.t('workflowSaved', { ns: 'workflows' }))

      if (!workflowTemplateId) {
        hydratedWorkflowIdRef.current = savedWorkflow.id
        onCreated?.(savedWorkflow.id)
        setCreatedWorkflowId(savedWorkflow.id)
        restored(savedWorkflow.id)
        queryClient.setQueryData(workflowKeys.template(savedWorkflow.id, contentContext.generation), savedWorkflow)
        void navigate(`/admin/automations/workflows/designer/${savedWorkflow.id}`, {
          replace: true,
          state: location.state ?? undefined,
        })
      }

      return savedWorkflow
    },
    [
      contentContext,
      connections,
      clearNewDraft,
      createWorkflowTemplate,
      hasWorkflowToSave,
      isSavingWorkflow,
      reloading,
      versionConflict,
      navigate,
      onCreated,
      nodes,
      queryClient,
      selectedNodeConfigError,
      selectedNodeId,
      setSelectedNodeId,
      updateWorkflowTemplate,
      workflowName,
      workflowSignature,
      workflowTemplateId,
      location.state,
    ],
  )

  useEffect(() => {
    if (
      saveError
      && lastFailedSignatureRef.current
      && workflowSignature !== lastFailedSignatureRef.current
    ) {
      setSaveError(null)
    }
  }, [saveError, workflowSignature])

  useEffect(() => {
    if (!saveMessage) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      setSaveMessage(null)
    }, 2200)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [saveMessage])

  useEffect(() => {
    // Wait for the restored canvas, so the first empty render cannot clear it.
    // Hand edits to the shared buffer immediately. It flushes on Back and pagehide.
    if (!draftKey || restoredId !== 'draft' || isDraggingNode) return
    const draft = { connections, nodes, workflowName }
    if (JSON.stringify(readDraft()) === JSON.stringify(draft)) return
    setDraft(draft)
    if (isEmptyWorkflow(draft)) return
    const timer = window.setTimeout(() => {
      if (readStoredString(draftKey) === JSON.stringify(draft)) {
        setSaveMessage(i18n.t('draftCached', { ns: 'workflows' }))
      }
    }, 450)
    return () => window.clearTimeout(timer)
  }, [connections, draftKey, isDraggingNode, nodes, readDraft, restoredId, setDraft, workflowName])

  useEffect(() => {
    if (!workflowTemplateId || isDraggingNode || !hasUnsavedChanges) {
      return
    }

    if (workflowSignature === lastFailedSignatureRef.current) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      void persistWorkflow('auto').catch(() => undefined)
    }, 700)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [
    hasUnsavedChanges,
    isDraggingNode,
    persistWorkflow,
    workflowSignature,
    workflowTemplateId,
  ])

  // The two answers to a refused save. "Take theirs" drops this designer's
  // graph and rehydrates from the server; "keep mine" saves unconditionally.
  const refetch = template.refetch
  const takeTheirWorkflow = useCallback(async () => {
    if (reloading || !isCurrentTeamContent(contentContext)) return
    setReloading(true)
    const result = await refetch()
    if (!isCurrentTeamContent(contentContext)) return
    if (result.isError || !result.data || result.data.id !== workflowTemplateId) {
      setReloading(false)
      setSaveError(i18n.t('loadWorkflowsError', { ns: 'workflows' }))
      return
    }
    // Clear the guard only after a successful read. The version number and graph
    // must move together, even if the refetch hit an identical cached response.
    hydratedWorkflowIdRef.current = null
    lastFailedSignatureRef.current = null
    setSaveError(null)
    setReload(current => current + 1)
  }, [contentContext, refetch, reloading, workflowTemplateId])

  const keepMyWorkflow = useCallback(
    () => persistWorkflow('overwrite').catch(() => undefined),
    [persistWorkflow],
  )

  return {
    template,
    reload,
    reloading,
    restored: !workflowTemplateId || restoredId === workflowTemplateId,
    keepMyWorkflow,
    takeTheirWorkflow,
    versionConflict,
    saveError,
    saveMessage,
    workflowSignature,
    workflowTemplateId,
    isWorkflowTemplateLoading,
    hasWorkflowToSave,
    isSavingWorkflow,
    handleBack,
    persistWorkflow,
  }
}
