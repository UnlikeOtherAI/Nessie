import { useEffect, type Dispatch, type SetStateAction } from 'react'
import type { AgentRecord, ChannelRecord, WorkflowInstallationRecord } from '../../../lib/api-client'
import type { TriggerFormState, TriggerTargetPin } from './trigger-config'

/** Only a new trigger may default to the first available target or channel.
 * Changing a saved destination moves future deliveries and must be an explicit choice. */
export const useTriggerTargetSelection = ({
  agentChannels, creating, eligibleAgents, form, selectedAgent, selectedWorkflowInstallation,
  setForm, targetPin, workflowInstallations,
}: {
  agentChannels: ChannelRecord[]
  creating: boolean
  eligibleAgents: AgentRecord[]
  form: TriggerFormState
  selectedAgent: AgentRecord | undefined
  selectedWorkflowInstallation: WorkflowInstallationRecord | undefined
  setForm: Dispatch<SetStateAction<TriggerFormState>>
  targetPin: TriggerTargetPin | undefined
  workflowInstallations: WorkflowInstallationRecord[]
}) => {
  useEffect(() => {
    if (!creating || form.targetKind !== 'agent') {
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
    creating,
    eligibleAgents,
    form.targetChannelId,
    form.targetKind,
    selectedAgent,
    setForm,
    targetPin?.agentId,
  ])

  useEffect(() => {
    if (
      !creating ||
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
  }, [creating, form.targetKind, selectedWorkflowInstallation, setForm, targetPin?.workflowInstallationId,
    workflowInstallations])

}
