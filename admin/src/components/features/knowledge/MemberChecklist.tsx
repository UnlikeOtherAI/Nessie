import type { AgentVisibility } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import { Checkbox } from '../../primitives/Checkbox'
import { EmptyState } from '../../shared/EmptyState'
import { QueryState, type QueryStateProps } from '../../shared/QueryState'

export type KnowledgeMemberOption = {
  agentVisibility?: AgentVisibility
  id: string
  label: string
}

type MemberChecklistProps = {
  directory: 'agents' | 'people'
  members: KnowledgeMemberOption[]
  onChange: (ids: string[]) => void
  query: QueryStateProps['query']
  selectedIds: string[]
}

/** Shared checkbox list for either human or agent KnowledgeSpaceMember rows. */
export const MemberChecklist = ({
  directory,
  query,
  ...choices
}: MemberChecklistProps) => {
  const { t } = useTranslation('knowledgeContent')
  const agents = directory === 'agents'
  return (
    <QueryState
      className="py-2"
      errorLabel={agents ? t('spaceAgentsLoadError') : t('spacePeopleLoadError')}
      loadingLabel={agents ? t('spaceAgentsLoading') : t('spacePeopleLoading')}
      query={query}
      retryLabel={agents ? t('spaceAgentsRetry') : t('spacePeopleRetry')}
    >
      {() => choices.members.length === 0
        ? <EmptyState>{agents ? t('noAgentsAvailable') : t('noPeopleAvailable')}</EmptyState>
        : <MemberChoices {...choices} />}
    </QueryState>
  )
}

const MemberChoices = ({
  members,
  onChange,
  selectedIds,
}: Pick<MemberChecklistProps, 'members' | 'onChange' | 'selectedIds'>) => {
  const selected = new Set(selectedIds)
  const toggle = (id: string, checked: boolean) => {
    const next = new Set(selected)
    if (checked) next.add(id)
    else next.delete(id)
    onChange(Array.from(next))
  }

  return (
    <div
      className={[
        'grid max-h-40 gap-1 overflow-y-auto rounded-lg border',
        'border-[color:var(--sep)] bg-[var(--scrim-weak)] p-2',
      ].join(' ')}
    >
      {members.map((member) => (
        <div
          className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-[color:var(--overlay)]"
          key={member.id}
        >
          <div className="min-w-0 flex-1">
            <Checkbox
              checked={selected.has(member.id)}
              label={member.label}
              onChange={(checked) => toggle(member.id, checked)}
            />
          </div>
          {member.agentVisibility ? (
            <AgentVisibilityPill visibility={member.agentVisibility} />
          ) : null}
        </div>
      ))}
    </div>
  )
}
