import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../primitives/Skeleton'
import { useEffect, useRef, useState } from 'react'
import {
  CHAT_MESSAGE_MAX_CHARS,
  type ExecutorAvailabilityCandidate,
  type ImplementedExecutorOperationKey,
} from '@nessie/schemas'

import type { AgentRecord } from '../../../lib/api-client'
import {
  useExecutorAvailability,
  useLaunchExecutorRun,
} from '../../../facades/executors/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { availabilityReasonWords } from '../../../lib/status-sentences'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { agentSelectionLabel } from '../../shared/AgentVisibilityPill'
import { ExecutorLeaseLauncherNotice } from './ExecutorLeaseIndicator'

type ExecutorRunLauncherDialogProps = {
  agents: AgentRecord[]
  initialContent: string
  onClose: () => void
  onLaunched: (messageId: string) => void
  repositoryAgentId?: string
  open: boolean
  projectId?: string
  threadId?: string
}

type OperationOption = {
  /** Its name and its sentence are `launcher.<id>` in the person's language. */
  id: string
  operationKeys: ImplementedExecutorOperationKey[]
  value: string
}

// Each selection binds only the exact reviewed operation bundle. The companion
// never infers a related privilege just because the user permitted a draft.
const operationOptions: OperationOption[] = [
  {
    id: 'listFiles',
    operationKeys: ['file.list'],
    value: 'file.list',
  },
  {
    id: 'readFile',
    operationKeys: ['file.read'],
    value: 'file.read',
  },
  {
    id: 'writeDraft',
    operationKeys: ['file.write'],
    value: 'file.write',
  },
  {
    id: 'reviewDraft',
    operationKeys: ['file.write', 'workspace.review'],
    value: 'file.write+workspace.review',
  },
  {
    id: 'site',
    operationKeys: ['browser.open', 'browser.observe', 'browser.act', 'sandbox.stop'],
    value: 'browser.open+browser.observe+browser.act+sandbox.stop',
  },
  {
    id: 'command',
    operationKeys: ['command.run', 'workspace.review', 'sandbox.stop'],
    value: 'command.run+workspace.review+sandbox.stop',
  },
  {
    id: 'codex',
    operationKeys: ['coding.launch', 'coding.observe', 'workspace.review', 'sandbox.stop'],
    value: 'coding.launch+coding.observe+workspace.review+sandbox.stop',
  },
  {
    // The pair is a transport onto whatever programs the reviewed policy
    // names. The dialog never learns those names: candidates are opaque, so
    // the copy says what the owner decided rather than what is installed.
    id: 'localApps',
    operationKeys: ['mcp.tools', 'mcp.call'],
    value: 'mcp.tools+mcp.call',
  },
]

/**
 * Human-only execution doorway. A person picks a bound agent and an opaque
 * ready choice; server-side binding revalidates every grant at commit time.
 */
export const ExecutorRunLauncherDialog = ({
  agents,
  initialContent,
  onClose,
  onLaunched,
  open,
  projectId,
  repositoryAgentId,
  threadId,
}: ExecutorRunLauncherDialogProps) => {
  const availability = useExecutorAvailability()
  const isCheckingAvailability = availability.isPending
  // The guarded mutation wrapper changes identity as its pending state
  // changes. A request in flight must not restart the selection effect.
  const resolveAvailabilityRef = useRef(availability.mutateAsync)
  resolveAvailabilityRef.current = availability.mutateAsync
  const launch = useLaunchExecutorRun()
  const { t } = useTranslation('common')
  const { t: triggerText } = useTranslation('triggers')
  const { t: computerText } = useTranslation('executors')
  const firstAgent = repositoryAgentId ?? agents[0]?.id ?? ''
  const instruction = repositoryAgentId ? triggerText('repository.launch') : initialContent
  const [agentId, setAgentId] = useState('')
  const [operationValue, setOperationValue] = useState('file.list')
  const [content, setContent] = useState('')
  const [candidates, setCandidates] = useState<ExecutorAvailabilityCandidate[]>([])
  const [explanation, setExplanation] = useState<string | null>(null)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [selectedHandle, setSelectedHandle] = useState('')
  const close = onClose
  const checkFailed = computerText('launcher.checkFailed')
  const checkFailedRef = useRef(checkFailed)
  checkFailedRef.current = checkFailed

  useEffect(() => {
    if (!open) return
    setAgentId(firstAgent)
    setOperationValue(repositoryAgentId ? 'mcp.tools+mcp.call' : 'file.list')
    setContent(instruction)
    setCandidates([])
    setExplanation(null)
    setAvailabilityError(null)
    setSelectedHandle('')
  }, [firstAgent, instruction, open, repositoryAgentId])

  useEffect(() => {
    if (!open || !agentId) return
    let cancelled = false
    setCandidates([])
    setExplanation(null)
    setAvailabilityError(null)
    setSelectedHandle('')
    const option = operationOptions.find((entry) => entry.value === operationValue)
    if (!option) return
    void resolveAvailabilityRef.current({
      agentId,
      operationKeys: option.operationKeys,
      projectId,
    }).then((response) => {
      if (cancelled) return
      const eligible = response.candidates.filter((candidate) => (
        option.operationKeys.every((key) => candidate.operationKeys.includes(key))
      ))
      setCandidates(eligible)
      setExplanation(
        eligible.length === 0
          ? availabilityReasonWords(response.explanations[0]?.reason)
          : null,
      )
      const onlyCandidate = eligible.length === 1 ? eligible[0] : undefined
      if (onlyCandidate) {
        setSelectedHandle(onlyCandidate.handle)
      }
    }).catch((error: unknown) => {
      if (!cancelled) setAvailabilityError(formErrorMessage(error, checkFailedRef.current))
    })
    return () => { cancelled = true }
  }, [agentId, open, operationValue, projectId])

  const selectedOperation = operationOptions.find((option) => option.value === operationValue)
  const canLaunch = Boolean(
    threadId && agentId && selectedHandle && content.trim() && selectedOperation,
  ) && !launch.isPending

  const submit = async () => {
    if (!canLaunch || !threadId || !selectedOperation) return
    try {
      const result = await launch.mutateAsync({
        agentId,
        candidateHandle: selectedHandle,
        content: content.trim(),
        operationKeys: selectedOperation.operationKeys,
        threadId,
      })
      onLaunched(result.messageId)
      if (!repositoryAgentId) close()
    } catch {
      // The mutation retains the API error and renders it beside the action.
    }
  }

  return (
    <Dialog
      description={computerText('launcher.intro')}
      dismissDisabled={launch.isPending}
      onClose={close}
      open={open}
      size="lg"
      title={computerText('launcher.title')}
    >
      <div className="grid gap-4">
        {repositoryAgentId ? <p className="text-sm">{triggerText('repository.connect')}</p> : null}
        {threadId ? <ExecutorLeaseLauncherNotice agents={agents} threadId={threadId} /> : null}
        <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">{computerText('launcher.agent')}</span>
          <select
            aria-label={computerText('launcher.agentLabel')}
            disabled={Boolean(repositoryAgentId)}
            className="admin-input"
            onChange={(event) => setAgentId(event.target.value)}
            value={agentId}
          >
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agentSelectionLabel(agent.name, agent.visibility)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">{computerText('launcher.capability')}</span>
          <select
            aria-label={computerText('launcher.capabilityLabel')}
            disabled={Boolean(repositoryAgentId)}
            className="admin-input"
            onChange={(event) => setOperationValue(event.target.value)}
            value={operationValue}
          >
            {operationOptions.map((option) => (
              <option key={option.value} value={option.value}>
                  {computerText(`launcher.${option.id}.label`)}
                </option>
            ))}
          </select>
          <span className="text-xs leading-5 text-[var(--tx3)]">
            {selectedOperation ? computerText(`launcher.${selectedOperation.id}.description`) : null}
          </span>
        </label>

        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold text-[var(--tx2)]">{computerText('launcher.computer')}</legend>
          {isCheckingAvailability ? <Skeleton label={t('loading')} variant="list" /> : null}
          <FormError>{availabilityError}</FormError>
          {explanation ? <p className="text-sm text-[var(--tx3)]">{computerText('launcher.noneReady', { reason: explanation })}</p> : null}
          {candidates.map((candidate, index) => (
            <label
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-[var(--sep)] px-3 py-2 text-sm text-[var(--tx2)] has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-soft)]"
              key={candidate.handle}
            >
              <input
                checked={selectedHandle === candidate.handle}
                name="executor-choice"
                onChange={() => setSelectedHandle(candidate.handle)}
                type="radio"
                value={candidate.handle}
              />
              <span>{computerText(`launcher.scope.${candidate.scopeKind}`)}{candidates.length > 1 ? ` ${index + 1}` : ''}</span>
              <span className="ml-auto text-xs text-[var(--tx3)]">{computerText('launcher.readyFor')}</span>
            </label>
          ))}
        </fieldset>

        <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">{computerText('launcher.instruction')}</span>
          <textarea
            aria-label={computerText('launcher.instructionLabel')}
            className="admin-input min-h-28"
            maxLength={CHAT_MESSAGE_MAX_CHARS}
            onChange={(event) => setContent(event.target.value)}
            placeholder={computerText('launcher.instructionPlaceholder')}
            value={content}
          />
        </label>

        <FormError>{launch.error ? formErrorMessage(launch.error, computerText('launcher.startFailed')) : undefined}</FormError>

        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" onClick={close} type="button">{computerText('launcher.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={!canLaunch} onClick={() => void submit()} type="button">
            {launch.isPending ? computerText('launcher.starting') : computerText('launcher.start')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
