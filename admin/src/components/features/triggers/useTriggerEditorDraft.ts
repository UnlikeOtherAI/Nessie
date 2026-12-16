import { useMemo } from 'react'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord,
  WorkflowInstallationRecord, WorkflowTemplateRecord } from '../../../lib/api-client'
import { getDefaultCreateState, getEditState, pinTriggerTarget,
  type DefaultTarget, type TriggerFormState, type TriggerTargetPin } from './trigger-config'
import { agentsForTriggerType } from './trigger-holders'

export const useTriggerEditorDraft = ({
  agents, channels, defaultTarget, draftId, lockTarget, open, trigger, workflowInstallations, workflowTemplates,
}: {
  agents: AgentRecord[]
  channels: ChannelRecord[]
  defaultTarget?: DefaultTarget
  draftId?: string
  lockTarget: boolean
  open: boolean
  trigger?: AgentTriggerRecord
  workflowInstallations: WorkflowInstallationRecord[]
  workflowTemplates: WorkflowTemplateRecord[]
}) => {
  // The trigger as stored (or the create defaults) — the draft's baseline, so a
  // dialog opened and dismissed untouched leaves nothing behind.
  const baseline = useMemo<TriggerFormState>(
    () =>
      trigger
        ? getEditState(trigger, channels)
        : getDefaultCreateState(agents, channels, workflowInstallations, defaultTarget),
    [agents, channels, defaultTarget, trigger, workflowInstallations],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): a half-configured schedule survives
  // a dismissal, keyed by the trigger being edited. Local only — a debounced
  // PUT would re-arm a live schedule on every keystroke, so Save stays the act
  // that changes when something fires.
  const triggerDraft = useDraft<TriggerFormState>(
    open ? draftKey('trigger', trigger?.id ?? draftId ?? 'new') : null,
    { initial: baseline },
  )
  const setForm = triggerDraft.setDraft

  // Who a create wakes when the person has nothing to choose: the doorway's
  // own agent or workflow, or the only kind of target on offer. Applied over
  // the draft on every render rather than written into it.
  const targetPin = useMemo<TriggerTargetPin | undefined>(() => {
    if (trigger) return undefined
    if (lockTarget && defaultTarget) return defaultTarget
    if (workflowInstallations.length === 0) return { targetKind: 'agent' }
    if (agents.length === 0) return { targetKind: 'workflow' }
    return undefined
  }, [agents.length, defaultTarget, lockTarget, trigger, workflowInstallations.length])
  const form = useMemo(() => pinTriggerTarget(triggerDraft.draft, targetPin), [targetPin, triggerDraft.draft])
  const targetLocked = lockTarget && defaultTarget !== undefined

  const templatesById = useMemo(
    () => new Map(workflowTemplates.map((template) => [template.id, template])),
    [workflowTemplates],
  )

  const selectedAgent = useMemo(
    () => agents.find((candidate) => candidate.id === form.agentId),
    [agents, form.agentId],
  )
  // The agents this type may wake: the chooser's options and the fallback's.
  const eligibleAgents = useMemo(
    () => agentsForTriggerType(agents, form.triggerType),
    [agents, form.triggerType],
  )

  return { eligibleAgents, form, selectedAgent, setForm, targetLocked, targetPin, templatesById, triggerDraft }
}
