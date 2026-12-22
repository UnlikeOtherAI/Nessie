import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useProjects } from '../../../facades/projects/hooks'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useBoardTaskTypes } from '../../../facades/task-types/hooks'
import { useAgents } from '../../../facades/agents/queries'
import { useTeamMembers } from '../../../facades/users/team-members'

type Item = { id: string; name: string }
function Picker({ label, value, items, change }: {
  label: string; value?: string; items: Item[]; change: (id: string) => void
}) {
  const { t } = useTranslation('workflows')
  return <label>{label}
    <select aria-label={label} value={value ?? ''} onChange={event => change(event.target.value)}>
      <option value="">{label}</option>
      {value && !items.some(i => i.id === value) && <option value={value}>{t('editorV2.currentChoice')}</option>}
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>
}

export function WorkflowAgentPicker({ value, change }: { value?: string; change: (id: string) => void }) {
  const { t } = useTranslation('workflows')
  const { data = [] } = useAgents()
  return <Picker label={t('agent')} items={data} value={value} change={change} />
}

export function WorkflowUserPicker({ value, change }: { value?: string; change: (id: string) => void }) {
  const { t } = useTranslation('workflows')
  const { data = [] } = useTeamMembers()
  const items = data.flatMap(member =>
    member.userId ? [{ id: member.userId, name: member.displayName || member.email || member.uoaSub }] : [])
  return <Picker label={t('v2.userId')} items={items} value={value} change={change} />
}

export function WorkflowRevisionPicker({ revisions = [], value, change }: {
  revisions?: Item[]; value?: string; change: (id: string) => void
}) {
  const { t } = useTranslation('workflows')
  return <Picker label={t('v2.revisionId')} items={revisions} value={value} change={change} />
}

/** Only request boards and ticket types for a project the person picked. */
export function WorkflowBoardPicker({ value, column, columns = [], change }: {
  value?: string; column?: boolean; columns?: Item[]; change: (id: string) => void
}) {
  const { t } = useTranslation('workflows')
  const [project, setProject] = useState('')
  const [board, setBoard] = useState('')
  const { data: projects = [] } = useProjects()
  const { data: boards = [] } = useProjectBoards(project)
  const selected = boards.find(b => b.id === board)
  return <>
    <Picker label={t('editorV2.project')} items={projects} value={project} change={id => {
      setProject(id)
      setBoard('')
    }} />
    <Picker label={t('editorV2.board')} items={boards} value={column ? board : value} change={column ? setBoard : change} />
    {column && <Picker label={t('editorV2.column')} items={selected?.columns ?? columns} value={value} change={change} />}
  </>
}

export function useWorkflowBinding(value: string, change: (value: string) => void) {
  let selector: Record<string, string> | undefined
  try {
    const input = JSON.parse(value)
    if (input && typeof input === 'object' && !Array.isArray(input)) selector = input
  } catch { /* The JSON editor may have a partial value. */ }
  const { data: projects = [] } = useProjects()
  const { data: boards = [] } = useProjectBoards(selector?.projectId)
  const { data: types = [] } = useBoardTaskTypes(selector?.projectId, selector?.boardId)

  const patch = (next: Record<string, string | undefined>) => change(JSON.stringify({ ...selector, ...next }))
  return { selector, projects, boards, types, patch }
}

export function WorkflowBindingPicker({ value, change }: { value: string; change: (text: string) => void }) {
  const { t } = useTranslation('workflows')
  const { selector, projects, boards, types, patch } = useWorkflowBinding(value, change)
  if (!selector) return null
  return <>
    <Picker label={t('editorV2.project')} items={projects} value={selector.projectId}
      change={id => patch({ projectId: id || undefined, boardId: undefined, ticketType: undefined })} />
    {selector.projectId && <Picker label={t('editorV2.board')} items={boards} value={selector.boardId}
      change={id => patch({ boardId: id || undefined, ticketType: undefined })} />}
    {selector.boardId && <Picker label={t('editorV2.workType')} items={types} value={selector.ticketType}
      change={id => patch({ ticketType: id || undefined })} />}
  </>
}
