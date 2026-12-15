import { useState } from 'react'
import { ToolPicker } from '../../src/components/features/agents/designer/ToolPicker'
import type { DesignerToolOption } from '../../src/facades/designer/tool-catalog'

const tools = ['ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update'].map((key, index) => ({
  key, kind: 'builtin', allowMode: true, defaultEnabled: false, group: 'Projects',
  label: ['Checklist', 'Checklist — Create', 'Checklist — Edit'][index], description: 'Task-owned checklist steps.',
  projectDelegatedOnly: true,
})) as DesignerToolOption[]

/** Real access picker, with structural ticket grants and no private tool stores. */
export const ChecklistAccessFixture = () => {
  const [policy, setPolicy] = useState<Record<string, boolean>>({ ticket_read: true, ticket_update: true })
  return <div className="grid gap-4 p-6">
    <div className="flex flex-wrap gap-2">
      <button className="admin-button" onClick={() => setPolicy({})} type="button">Remove ticket access</button>
      <button className="admin-button" onClick={() => setPolicy((current) => ({ ...current, ticket_update: true }))}
        type="button">Restore ticket access</button>
    </div>
    <ToolPicker groups={[{ name: 'Projects', tools }]} onToggle={(key, enabled) =>
      setPolicy((current) => ({ ...current, [key]: enabled }))}
    query={{ isLoading: false, isError: false, refetch: () => undefined }} toolState={policy} />
  </div>
}
