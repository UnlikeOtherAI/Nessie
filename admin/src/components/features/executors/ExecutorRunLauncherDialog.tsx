import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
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
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { availabilityReasonWords } from '../../../lib/status-sentences'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { agentSelectionLabel } from '../../shared/AgentVisibilityPill'
import { ExecutorLeaseLauncherNotice } from './ExecutorLeaseIndicator'

type ExecutorRunLauncherDialogProps = {
  agents: AgentRecord[]
  initialContent: string
  onClose: () => void
  onLaunched: () => void
  open: boolean
  projectId?: string
  threadId?: string
}

type OperationOption = {
  description: string
  label: string
  operationKeys: ImplementedExecutorOperationKey[]
  value: string
}

// Each selection binds only the exact reviewed operation bundle. The companion
// never infers a related privilege just because the user permitted a draft.
const operationOptions: OperationOption[] = [
  {
    description: 'The agent sees the names of the files in the folders this computer shares.',
    label: 'List workspace files',
    operationKeys: ['file.list'],
    value: 'file.list',
  },
  {
    description: 'The agent reads one file from the folders this computer shares.',
    label: 'Read a workspace file',
    operationKeys: ['file.read'],
    value: 'file.read',
  },
  {
    description: 'The agent writes in a separate copy of the folder; the original files stay as they are.',
    label: 'Write a draft copy',
    operationKeys: ['file.write'],
    value: 'file.write',
  },
  {
    description: 'The agent writes in a separate copy and lists what it changed for you to review. Nothing reaches the original files until you apply it.',
    label: 'Write and review a draft copy',
    operationKeys: ['file.write', 'workspace.review'],
    value: 'file.write+workspace.review',
  },
  {
    description: 'The agent opens one site the computer’s owner allowed, reads it, and clicks and types in it. Check the site with the owner first: the list of allowed sites stays on the computer.',
    label: 'Act in an approved site',
    operationKeys: ['browser.open', 'browser.observe', 'browser.act', 'sandbox.stop'],
    value: 'browser.open+browser.observe+browser.act+sandbox.stop',
  },
  {
    description: 'The agent runs one of the programs this computer allows, in a separate copy of the folder, and lists what changed for you to review before anything is applied.',
    label: 'Run and review a workspace command',
    operationKeys: ['command.run', 'workspace.review', 'sandbox.stop'],
    value: 'command.run+workspace.review+sandbox.stop',
  },
  {
    description: 'The agent starts one Codex task in a separate copy on the computer. Its sign-in stays on the computer; Nessie sees only how the task is going and what it changed, never what it printed.',
    label: 'Work in a managed Codex session',
    operationKeys: ['coding.launch', 'coding.observe', 'workspace.review', 'sandbox.stop'],
    value: 'coding.launch+coding.observe+workspace.review+sandbox.stop',
  },
  {
    // The pair is a transport onto whatever programs the reviewed policy
    // names. The dialog never learns those names: candidates are opaque, so
    // the copy says what the owner decided rather than what is installed.
    description: 'Programs this computer’s owner enabled in its local configuration — for example a local browser or a coding agent. The agent sees each program’s own tools.',
    label: 'Local apps on this computer',
    operationKeys: ['mcp.tools', 'mcp.call'],
    value: 'mcp.tools+mcp.call',
  },
]

const scopeLabel = (scopeKind: ExecutorAvailabilityCandidate['scopeKind']): string => {
  switch (scopeKind) {
    case 'private': return 'Private computer'
    case 'project': return 'Project computer'
    case 'organization': return 'Organisation computer'
  }
}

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
  threadId,
}: ExecutorRunLauncherDialogProps) => {
  const { t } = useTranslation('channels')
  const availability = useExecutorAvailability()
  const isCheckingAvailability = availability.isPending
  // The guarded mutation wrapper changes identity as its pending state
  // changes. A request in flight must not restart the selection effect.
  const resolveAvailabilityRef = useRef(availability.mutateAsync)
  resolveAvailabilityRef.current = availability.mutateAsync
  const launch = useLaunchExecutorRun()
  const billingCapability = useUoaBillingCapability()
  const canSetCreditCap = Boolean(billingCapability.data?.scope?.userId)
  const [agentId, setAgentId] = useState('')
  const [operationValue, setOperationValue] = useState('file.list')
  const [content, setContent] = useState('')
  const [creditCap, setCreditCap] = useState('')
  const [candidates, setCandidates] = useState<ExecutorAvailabilityCandidate[]>([])
  const [explanation, setExplanation] = useState<string | null>(null)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [selectedHandle, setSelectedHandle] = useState('')
  const close = onClose

  useEffect(() => {
    if (!open) return
    setAgentId(agents[0]?.id ?? '')
    setOperationValue('file.list')
    setContent(initialContent)
    setCreditCap('')
    setCandidates([])
    setExplanation(null)
    setAvailabilityError(null)
    setSelectedHandle('')
  }, [agents, initialContent, open])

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
      if (!cancelled) setAvailabilityError(formErrorMessage(error, 'Could not check which computers are ready. Try again.'))
    })
    return () => { cancelled = true }
  }, [agentId, open, operationValue, projectId])

  const selectedOperation = operationOptions.find((option) => option.value === operationValue)
  const canLaunch = Boolean(
    threadId && agentId && selectedHandle && content.trim() && selectedOperation,
  ) && !launch.isPending && (!creditCap || (canSetCreditCap
    && /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(creditCap)))

  const submit = async () => {
    if (!canLaunch || !threadId || !selectedOperation) return
    try {
      await launch.mutateAsync({
        agentId,
        candidateHandle: selectedHandle,
        content: content.trim(),
        operationKeys: selectedOperation.operationKeys,
        ...(creditCap && canSetCreditCap
          ? { creditBudgetIntent: { limitCredits: creditCap } } : {}),
        threadId,
      })
      onLaunched()
      close()
    } catch {
      // The mutation retains the API error and renders it beside the action.
    }
  }

  return (
    <Dialog
      description="Choose an agent from this conversation and what it may do on a computer. You see only what kind of computer it is; its name and who else can use it stay private."
      dismissDisabled={launch.isPending}
      onClose={close}
      open={open}
      size="lg"
      title="Run on a computer"
    >
      <div className="grid gap-4">
        {threadId ? <ExecutorLeaseLauncherNotice agents={agents} threadId={threadId} /> : null}
        <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">Agent</span>
          <select
            aria-label="Computer run agent"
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
          <span className="font-semibold text-[var(--tx2)]">What it may do</span>
          <select
            aria-label="Computer capability"
            className="admin-input"
            onChange={(event) => setOperationValue(event.target.value)}
            value={operationValue}
          >
            {operationOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <span className="text-xs leading-5 text-[var(--tx3)]">{selectedOperation?.description}</span>
        </label>

        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold text-[var(--tx2)]">Computer</legend>
          {isCheckingAvailability ? <p className="text-sm text-[var(--tx3)]">Looking for a computer that is ready…</p> : null}
          <FormError>{availabilityError}</FormError>
          {explanation ? <p className="text-sm text-[var(--tx3)]">No computer ready: {explanation}.</p> : null}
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
              <span>{scopeLabel(candidate.scopeKind)}{candidates.length > 1 ? ` ${index + 1}` : ''}</span>
              <span className="ml-auto text-xs text-[var(--tx3)]">Ready for 5 minutes</span>
            </label>
          ))}
        </fieldset>

        <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">Instruction</span>
          <textarea
            aria-label="Computer run instruction"
            className="admin-input min-h-28"
            maxLength={CHAT_MESSAGE_MAX_CHARS}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Tell the agent what to do on the computer."
            value={content}
          />
        </label>

        {canSetCreditCap ? <label className="grid gap-1 text-sm">
          <span className="font-semibold text-[var(--tx2)]">{t('composer.creditCapExecutorLabel')}</span>
          <input aria-label={t('composer.creditCapExecutorLabel')} className="admin-input" inputMode="decimal"
            onChange={(event) => setCreditCap(event.target.value)} value={creditCap} />
          <span className="text-xs leading-5 text-[var(--tx3)]">
            {t('composer.creditCapExecutorDescription')}
          </span>
        </label> : null}

        <FormError>{launch.error ? formErrorMessage(launch.error, 'The run could not be started. Try again.') : undefined}</FormError>

        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" onClick={close} type="button">Cancel</button>
          <button className="admin-button admin-button-primary" disabled={!canLaunch} onClick={() => void submit()} type="button">
            {launch.isPending ? 'Starting…' : 'Start computer run'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
