import { useOpenRoute } from '../../navigation/useOpenRoute'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import i18n from '../../i18n/i18n'
import { claimError } from '../../lib/claimed-errors'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import {
  useCreateWorkflowTemplate,
  useUpdateWorkflowTemplate,
  type useWorkflowTemplate,
} from '../../facades/workflows/hooks'
import { workflowKeys } from '../../facades/workflows/keys'
import { useAutosave } from '../../hooks/useAutosave'
import { useDraft } from '../../hooks/useDraft'
import type { WorkflowTemplateRecord } from '../../lib/api-client'
import { readStoredString } from '../../lib/draft-storage'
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
import { extractWorkflowSaveError, retryableWorkflowSave } from '../../facades/workflows/save-error'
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
  template: ReturnType<typeof useWorkflowTemplate>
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
  template,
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
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const navigate = useOpenRoute()
  const queryClient = useQueryClient()
  const location = useLocation()
  const [createdWorkflowId, setCreatedWorkflowId] = useState<string | undefined>(undefined)
  const workflowTemplateId = templateId ?? createdWorkflowId

  useEffect(() => {
    if (templateId && createdWorkflowId) {
      setCreatedWorkflowId(undefined)
    }
  }, [createdWorkflowId, templateId])
  const workflowTemplate = template.data?.id === workflowTemplateId && !template.isPlaceholderData
    ? template.data : undefined
  const isWorkflowTemplateLoading = template.isLoading
  const [restoredId, restored] = useState<string>()
  const [reloading, setReloading] = useState(false)
  const saving = useRef<{ signature: string; request: Promise<unknown> } | null>(null)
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
  const [failure, setFailure] = useState<{
    message: string; signature?: string; retryable?: boolean
  } | null>(null)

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
    setFailure(null)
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

  // Adopt the name, graph and next If-Match from one read. A refetch can
  // resolve before the query observer renders its new data.
  const adoptTemplate = useCallback((record: WorkflowTemplateRecord) => {
    if (record.id !== workflowTemplateId || !isCurrentTeamContent(contentContext)) return
    const parsedWorkflow = parseWorkflowTemplate(
      record.graph,
      record.triggers,
    )
    preservedStepsRef.current = parsedWorkflow.preservedSteps
    loadedStepOrderRef.current = parsedWorkflow.loadedStepOrder
    hydratedWorkflowIdRef.current = record.id
    restored(record.id)
    setReloading(false)
    expectedVersionRef.current = record.version
    lastFailedSignatureRef.current = null
    setFailure(null)
    setSaveMessage(null)
    setVersionConflict(false)
    setConnections(parsedWorkflow.connections)
    setNodes(parsedWorkflow.nodes)
    setWorkflowName(record.name)
    setSelectedNodeId(null)
    nextInsertOffsetRef.current =
      (parsedWorkflow.nodes.length % CANVAS_NODE_INSERT_STEPS) *
      CANVAS_NODE_INSERT_OFFSET
    lastSavedWorkflowSignatureRef.current = JSON.stringify({
      connections: parsedWorkflow.connections,
      nodes: parsedWorkflow.nodes,
      workflowName: record.name.trim(),
    })
    clearWorkflowDraft(record.id, contentContext)
  }, [
    contentContext,
    nextInsertOffsetRef,
    setConnections,
    setNodes,
    setSelectedNodeId,
    setWorkflowName,
    workflowTemplateId,
  ])

  useEffect(() => {
    if (workflowTemplate && hydratedWorkflowIdRef.current !== workflowTemplate.id) {
      adoptTemplate(workflowTemplate)
    }
  }, [adoptTemplate, workflowTemplate])

  const persistWorkflow = useCallback(
    async (mode: 'auto' | 'manual' | 'overwrite') => {
      if (reloading || (versionConflict && mode !== 'overwrite')
        || saving.current || !isCurrentTeamContent(contentContext)
        || (workflowTemplateId && hydratedWorkflowIdRef.current !== workflowTemplateId)) {
        return null
      }
      if (!hasWorkflowToSave) {
        if (mode !== 'auto') {
          setFailure({ message: i18n.t('testRunNeedsStep', { ns: 'workflows' }), signature: workflowSignature })
        }
        return null
      }

      setFailure(null)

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
        setFailure({ message, signature: workflowSignature })
        if (mode !== 'auto' && error instanceof WorkflowCanvasStructureError && error.nodeId) {
          setSelectedNodeId(error.nodeId)
        }
        throw error
      }

      let savedWorkflow: WorkflowTemplateRecord
      try {
        const request = workflowTemplateId
          ? updateWorkflowTemplate.mutateAsync({
              ...payload,
              workflowTemplateId,
              // "Keep mine" is a person's explicit overwrite, so it drops the
              // precondition rather than guessing at the current version.
              ...(mode !== 'overwrite' && expectedVersionRef.current !== null
                ? { expectedVersion: expectedVersionRef.current }
                : {}),
            })
          : createWorkflowTemplate.mutateAsync(payload)
        saving.current = { signature: workflowSignature, request }
        savedWorkflow = await request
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
        setFailure({
          message: extractWorkflowSaveError(error, i18n.t('saveError', { ns: 'workflows' })),
          signature: workflowSignature,
          retryable: !!workflowTemplateId && mode !== 'overwrite' && expectedVersionRef.current !== null
            && retryableWorkflowSave(error),
        })
        // The banner owns this failure; the app-wide toast would repeat it.
        claimError(error)
        throw error
      } finally {
        saving.current = null
      }
      if (!isCurrentTeamContent(contentContext)) return null

      // Reopening before a fresh GET completes must hydrate the accepted version.
      queryClient.setQueryData<WorkflowTemplateRecord>(
        workflowKeys.template(savedWorkflow.id, contentContext.generation),
        (current) => current && current.version > savedWorkflow.version ? current : savedWorkflow,
      )
      if (!workflowTemplateId && !mounted.current) {
        // Back flushed the last edit. A late Create owns only the submitted
        // draft, never a newer one or the route the person has since opened.
        if (draftKey && readStoredString(draftKey) === JSON.stringify({ connections, nodes, workflowName })) {
          clearWorkflowDraft(undefined, contentContext)
        }
        return savedWorkflow
      }

      expectedVersionRef.current = savedWorkflow.version
      lastFailedSignatureRef.current = null
      setVersionConflict(false)
      setFailure(null)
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
      draftKey,
      hasWorkflowToSave,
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

  // Autosave skips the rejected graph until it is explicitly retried. Keep
  // its explanation available if an undo restores that exact edit.
  const visibleFailure = failure?.signature && failure.signature !== workflowSignature ? null : failure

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

  // Only saved templates go through the autosave queue. It flushes on exit
  // and serialises later edits behind the version returned by the first save.
  const ready = Boolean(workflowTemplateId && restoredId === workflowTemplateId
    && hasWorkflowToSave && !isDraggingNode && !versionConflict && !reloading)
  const pendingSignature = useRef<string | null>(null)
  const { saveAfterRest, clearPending } = useAutosave<{ signature: string }>(async ({ signature }) => {
    // A manual save before a test run also owns the current If-Match version.
    if (saving.current) await saving.current.request
    if (signature !== pendingSignature.current || signature === lastSavedWorkflowSignatureRef.current
      || signature === lastFailedSignatureRef.current) return false
    return Boolean(await persistWorkflow('auto'))
  })
  useEffect(() => {
    const baseline = saving.current?.signature ?? lastSavedWorkflowSignatureRef.current
    if (!ready || workflowSignature === baseline || workflowSignature === lastFailedSignatureRef.current) {
      pendingSignature.current = null
      clearPending()
      return
    }
    pendingSignature.current = workflowSignature
    saveAfterRest({ signature: workflowSignature }, 700)
  }, [clearPending, isSavingWorkflow, ready, saveAfterRest, workflowSignature])

  // The two answers to a refused save. "Take theirs" drops this designer's
  // graph and rehydrates from the server; "keep mine" saves unconditionally.
  const refetch = template.refetch
  const takeTheirWorkflow = useCallback(async () => {
    if (reloading || saving.current || !isCurrentTeamContent(contentContext)) return
    setReloading(true)
    const result = await refetch()
    if (!isCurrentTeamContent(contentContext)) return
    if (result.isError || !result.data || result.data.id !== workflowTemplateId) {
      setReloading(false)
      setFailure({ message: i18n.t('loadWorkflowsError', { ns: 'workflows' }) })
      return
    }
    adoptTemplate(result.data)
  }, [adoptTemplate, contentContext, refetch, reloading, workflowTemplateId])

  const keepMyWorkflow = useCallback(
    () => persistWorkflow('overwrite').catch(() => undefined),
    [persistWorkflow],
  )

  return {
    template,
    retrySave: ready && visibleFailure?.retryable
      ? () => { void persistWorkflow('manual').catch(() => undefined) } : undefined,
    reloading,
    restored: !workflowTemplateId || restoredId === workflowTemplateId,
    keepMyWorkflow,
    takeTheirWorkflow,
    versionConflict,
    saveError: visibleFailure?.message ?? null,
    saveMessage,
    workflowSignature,
    workflowTemplateId,
    isWorkflowTemplateLoading,
    hasWorkflowToSave,
    isSavingWorkflow,
    persistWorkflow,
  }
}
