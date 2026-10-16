import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  useInstallWorkflowTemplate,
  useRecordWorkflowStepSamples,
  useStartWorkflowRun,
  useWorkflowRun,
} from '../../../facades/workflows/hooks'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useToasts } from '../../../providers/ToastProvider'
import { findWorkflowTestInstallation } from '../../../facades/workflows/test-installation'
import type {
  WorkflowStepRunRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'

/**
 * Test-run from the designer: persist the current graph, ensure an
 * installation exists (reusing an active one, installing otherwise), start a
 * run, then poll it while it executes. Step results map back onto canvas
 * nodes via `stepKey`, which the worker sets to the graph step id — the same
 * id the canvas uses for its nodes.
 */

export type WorkflowTestRunState =
  | 'completed'
  | 'failed'
  | 'idle'
  | 'running'
  | 'starting'

type UseWorkflowTestRunInput = {
  persistWorkflow: (mode: 'auto' | 'manual') => Promise<WorkflowTemplateRecord | null>
  workflowTemplateId?: string
}

export const useWorkflowTestRun = ({
  persistWorkflow,
  workflowTemplateId,
}: UseWorkflowTestRunInput) => {
  const { t } = useTranslation('workflows')
  const { t: tCommon } = useTranslation('common')
  const api = useApiClient()
  const { pushToast } = useToasts()
  const installTemplate = useInstallWorkflowTemplate()
  const startRun = useStartWorkflowRun()

  const [runId, setRunId] = useState<string | undefined>()
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runQuery = useWorkflowRun(runId, true, true)
  const run = runQuery.data?.run
  const steps = useMemo(() => runQuery.data?.steps ?? [], [runQuery.data?.steps])

  // §5: a completed test run persists its redacted per-step outputs as the
  // template's stepSamples, so the field picker works on reopen without
  // re-running. The server re-checks entitlement, provenance, quota and
  // redaction; a failure here only loses the convenience, not the run.
  const recordSamples = useRecordWorkflowStepSamples()
  const recordedRunIdRef = useRef<string | null>(null)
  const templateIdForSamples = run?.installationId ? workflowTemplateId : undefined
  const installationId = run?.installationId
  useEffect(() => {
    if (
      !run ||
      run.status !== 'completed' ||
      !templateIdForSamples ||
      !installationId ||
      recordedRunIdRef.current === run.id
    ) {
      return
    }
    recordedRunIdRef.current = run.id
    const stepOutputs = Object.fromEntries(
      steps
        .filter((step) => step.status === 'completed')
        .map((step) => [step.stepKey, step.output]),
    )
    recordSamples.mutate({
      stepOutputs,
      workflowInstallationId: installationId,
      workflowRunId: run.id,
      workflowTemplateId: templateIdForSamples,
    })
  }, [installationId, recordSamples, run, steps, templateIdForSamples])

  const stepRunsByNodeId = useMemo(() => {
    const map = new Map<string, WorkflowStepRunRecord>()
    for (const step of steps) {
      map.set(step.stepKey, step)
    }
    return map
  }, [steps])

  const startTestRun = useCallback(async () => {
    setError(null)
    setIsStarting(true)
    setRunId(undefined)

    try {
      const saved = await persistWorkflow('manual')
      const templateId = saved?.id ?? workflowTemplateId
      if (!templateId) {
        setError(t('testRunNeedsStep'))
        return
      }

      const existing = await findWorkflowTestInstallation(api, templateId).catch(caught => {
        // This action's GET is outside MutationCache's existing error toasts.
        pushToast({ body: formErrorMessage(caught, t('testRunError')), title: tCommon('toast.errorTitle') })
        throw caught
      })

      const installation =
        existing ?? (await installTemplate.mutateAsync({ workflowTemplateId: templateId }))

      const startedRun = await startRun.mutateAsync({
        installationId: installation.id,
        input: {},
      })
      setRunId(startedRun.id)
    } catch (caught) {
      setError(formErrorMessage(caught, t('testRunError')))
    } finally {
      setIsStarting(false)
    }
  }, [
    api,
    installTemplate,
    persistWorkflow,
    pushToast,
    startRun,
    t,
    tCommon,
    workflowTemplateId,
  ])

  const state: WorkflowTestRunState = isStarting
    ? 'starting'
    : !run
      ? 'idle'
      : run.status === 'pending' || run.status === 'running'
        ? 'running'
        : run.status === 'completed'
          ? 'completed'
          : 'failed'

  return {
    error,
    run,
    startTestRun,
    state,
    stepRunsByNodeId,
  }
}
