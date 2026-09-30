import type { AgentRecord } from '../../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { useAgentTodoTemplates, useAgentTodos } from '../../../../facades/agent-todos/hooks'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { EmptyState } from '../../../shared/EmptyState'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { TodoInstances } from './TodoInstances'
import { TodoTemplates } from './TodoTemplates'

export const AgentTodosTab = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const enabled = agent.todosEnabled
  const templatesQuery = useAgentTodoTemplates(agent.id, { enabled, includeArchived: true })
  const todosQuery = useAgentTodos(agent.id, enabled)

  if (!enabled) {
    return (
      <section className="admin-card p-4" data-testid="agent-todos-disabled">
        <SectionLabel>{t('todos.disabledTitle')}</SectionLabel>
        <EmptyState>
          {isOrganizationAdmin
            ? t('todos.disabledOwner')
            : t('todos.disabledMember')}
        </EmptyState>
      </section>
    )
  }

  const templates = templatesQuery.data ?? []

  return (
    <div className="grid gap-8" data-testid="agent-todos-tab">
      <TodoTemplates agent={agent} query={templatesQuery} />
      <TodoInstances agent={agent} query={todosQuery} templates={templates} />
    </div>
  )
}
