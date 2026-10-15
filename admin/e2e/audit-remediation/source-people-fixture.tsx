import { SourcesSettingsSection } from '../../src/pages/project/settings/SourcesSettingsSection'
import { TicketAssigneePill } from '../../src/components/features/projects/kanban/ticket-meta'
import type { TaskRecord } from '../../src/lib/api-client'

const params = new URLSearchParams(location.search)
const name = params.get('person') === 'null' ? null : '李明'
const noAction = () => undefined

/** Existing source list/mapping captions and the shared board/list assignee pill. */
export const SourcePeople = () => <div className="grid gap-6">
  <section aria-label="Assigned board ticket"><TicketAssigneePill task={{
    assigneeUserId: '78000000-0000-4000-8000-000000000003' as TaskRecord['assigneeUserId'],
    assigneeName: name, externalLink: null }} /></section>
  <SourcesSettingsSection canAdminister projectId="78000000-0000-4000-8000-000000000001"
    onSaveError={noAction} onSaved={noAction} startWithConnect={false} />
</div>
