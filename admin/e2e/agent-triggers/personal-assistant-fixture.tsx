import { useState } from 'react'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../src/lib/api-client'
import { TriggerEditorDialog } from '../../src/components/features/triggers/TriggerEditorDialog'

export const PA_ID = '60000000-0000-4000-8000-000000000050'
export const PA_DM = '60000000-0000-4000-8000-000000000051'

export const personalAssistant = {
  agentKind: 'personal_assistant', channelIds: [PA_DM], id: PA_ID, name: 'Personal Assistant', role: 'Assistant',
  status: 'idle', systemManaged: true, visibility: 'team',
} as unknown as AgentRecord

export const personalAssistantConversation = (organizationId: string): ChannelRecord => ({
  defaultThreadId: `${PA_DM.slice(0, -2)}99`, id: PA_DM, label: 'Personal Assistant', name: 'Personal Assistant',
  organizationId, scope: 'team', systemChannelType: 'personal_assistant', type: 'dm', visibility: 'private',
}) as unknown as ChannelRecord

/** Edit the actual form over a PA-created minute watch whose clock has seconds. */
export const SavedScheduleEditScenario = ({ channel }: { channel: ChannelRecord }) => {
  const [open, setOpen] = useState(true)
  const trigger = {
    id: '60000000-0000-4000-8000-000000000052', agentId: PA_ID,
    name: 'Allowed sender watch', description: 'Use the project decisions document.',
    enabled: true, type: 'interval', status: 'active', targetChannelId: PA_DM,
    targetThreadId: '60000000-0000-4000-8000-000000000053',
    nextRunAt: '2026-10-13T22:04:25.789Z', createdAt: '2026-10-13T21:00:00Z', updatedAt: '2026-10-13T21:00:00Z',
    config: { interval_minutes: 1, rollingStatus: false, handledUids: [173],
      prompt: 'Reply only to the allowed sender. Skip mail needing no reply.',
      createdByUserId: '60000000-0000-4000-8000-000000000060', createdViaTool: true,
      launchOrigin: { userId: '60000000-0000-4000-8000-000000000060' } },
  } as unknown as AgentTriggerRecord
  return <TriggerEditorDialog agents={[personalAssistant]} channels={[channel]} trigger={trigger}
    open={open} onClose={() => setOpen(false)} onSaved={() => {}}
    workflowInstallations={[]} workflowTemplates={[]} />
}
