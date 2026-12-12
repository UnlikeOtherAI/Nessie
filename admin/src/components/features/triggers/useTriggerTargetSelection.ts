import { useEffect, type Dispatch, type SetStateAction } from 'react'
import type { AgentRecord, ChannelRecord, WorkflowInstallationRecord } from '../../../lib/api-client'
import type { TriggerFormState, TriggerTargetPin } from './trigger-config'

/** Keep a trigger draft on an available target and one of that target's channels. */
export const useTriggerTargetSelection = ({
  agentChannels, eligibleAgents, form, selectedAgent, selectedWorkflowInstallation,
  setForm, targetPin, workflowInstallations,
}: {
  agentChannels: ChannelRecord[]
  eligibleAgents: AgentRecord[]
  form: TriggerFormState
  selectedAgent: AgentRecord | undefined
  selectedWorkflowInstallation: WorkflowInstallationRecord | undefined
  setForm: Dispatch<SetStateAction<TriggerFormState>>
  targetPin: TriggerTargetPin | undefined
  workflowInstallations: WorkflowInstallationRecord[]
}) => {
  useEffect(() => {
    if (form.targetKind !== 'agent') {
      return
    }

    // A locked agent is never swapped for another, even one the list lacks.
    if (!selectedAgent && eligibleAgents.length > 0 && !targetPin?.agentId) {
      const fallbackAgent =
        eligibleAgents.find((candidate) => candidate.channelIds.length > 0) ?? eligibleAgents[0]
      setForm((current) => ({
        ...current,
        agentId: fallbackAgent?.id ?? current.agentId,
      }))
      return
    }

    if (agentChannels.length === 0) {
      if (form.targetChannelId) {
        setForm((current) => ({ ...current, targetChannelId: '' }))
      }
      return
    }

    if (!agentChannels.some((candidate) => candidate.id === form.targetChannelId)) {
      setForm((current) => ({
        ...current,
        targetChannelId: agentChannels[0]?.id ?? '',
      }))
    }
  }, [
    agentChannels,
    eligibleAgents,
    form.targetChannelId,
    form.targetKind,
    selectedAgent,
    setForm,
    targetPin?.agentId,
  ])

  useEffect(() => {
    if (
      form.targetKind !== 'workflow' ||
      selectedWorkflowInstallation ||
      workflowInstallations.length === 0 ||
      targetPin?.workflowInstallationId
    ) {
      return
    }

    setForm((current) => ({
      ...current,
      workflowInstallationId: workflowInstallations[0]?.id ?? '',
    }))
  }, [form.targetKind, selectedWorkflowInstallation, setForm, targetPin?.workflowInstallationId, workflowInstallations])

}
