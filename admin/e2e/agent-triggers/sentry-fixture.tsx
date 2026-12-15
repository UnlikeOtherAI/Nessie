import { useState } from 'react'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../src/lib/api-client'
import { TriggerEditorDialog } from '../../src/components/features/triggers/TriggerEditorDialog'

const PROJECT = '60000000-0000-4000-8000-000000000011'
const BOARD = '60000000-0000-4000-8000-000000000012'
const EPIC = '60000000-0000-4000-8000-000000000103'
const BUG = '60000000-0000-4000-8000-000000000401'
export const sentryTrigger = { id: '60000000-0000-4000-8000-000000000050',
  agentId: '60000000-0000-4000-8000-000000000001', type: 'webhook', status: 'active', enabled: true,
  name: 'Sentry issues', targetChannelId: '60000000-0000-4000-8000-000000000002',
  config: { sentry: { organizationSlug: 'unlikeotherai', mode: 'new_issues', projectId: PROJECT,
    boardId: BOARD, bugTypeId: BUG, routes: [{ projectSlug: 'nessie-server', epicId: EPIC }] } },
} as unknown as AgentTriggerRecord

export const sentryGet = (url: URL, epic: unknown) => {
  if (url.pathname === '/api/v1/tasks/search') return [epic]
  if (url.pathname === '/api/v1/tasks/' + EPIC) return epic
  return undefined
}

export const SentryEditScenario = ({ agents, channels }: { agents: AgentRecord[]; channels: ChannelRecord[] }) => {
  const [open, setOpen] = useState(true)
  return <TriggerEditorDialog agents={agents} channels={channels} trigger={sentryTrigger}
    onClose={() => setOpen(false)} onSaved={() => {}} open={open} workflowInstallations={[]} workflowTemplates={[]} />
}
