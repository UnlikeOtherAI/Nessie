import { useTeamSectionAccess } from '../../../../providers/useTeamSectionAccess'
import { TodoThreadLink } from './TodoThreadLink'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Suspense, startTransition, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { TFunction } from 'i18next'
import type { AgentTodoListItem, AgentTodoTemplateStepInput } from '@nessie/schemas'
import { hasPersonalAgentTodoScope } from '@nessie/schemas'

import type { AgentRecord } from '../../../../lib/api-client'
import { useAgentTodoItems, useCreateAgentTodo, useCreateAgentTodoTemplate } from '../../../../facades/agent-todos/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { Card } from '../../../shared/Card'
import { useCanEditAgent } from '../agent-edit-authority'
import { AgentTodosSetting } from '../page/AgentConfigFields'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Pill } from '../../../primitives/Pill'
import { formatTodoTimestamp, templateStatusTone, todoStatusTone } from './todo-presentation'

// The editor opens on a press, so its code loads then and not with the list
// (docs/standards/admin/first-load.md); its button starts the load early, and
// opens it as a transition so that an editor already loaded is drawn at once
// (an urgent update shows the empty placeholder first, and React holds one for 300 ms).
const TodoItemEditor = lazyDoorway(() =>
  import('./TodoItemEditor').then((module) => module.TodoItemEditor))

export const rowName = (item: AgentTodoListItem) => item.kind === 'todo' ? item.todo.title : item.template.name
export const rowUpdatedAt = (item: AgentTodoListItem) => item.kind === 'todo' ? item.todo.updatedAt : item.template.updatedAt
export const rowProgress = (item: AgentTodoListItem, t: TFunction<'agents'>) => item.kind === 'todo'
  ? t('todos.table.progressValue', { done: item.todo.steps.filter((step) => step.status === 'completed').length, total: item.todo.steps.length })
  : t('todos.table.stepCount', { count: item.template.steps.length })
export const rowStatus = (item: AgentTodoListItem, t: TFunction<'agents'>) => item.kind === 'todo'
  ? t(`todos.status.${item.todo.status}`)
  : t(`todos.templateStatus.${item.template.status}`)

export const AgentTodosTab = ({ agent, privateHome = false }: {
  agent: AgentRecord
  privateHome?: boolean
}) => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const location = useLocation()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const canEdit = useCanEditAgent(agent)
  const canOpenDetails = useTeamSectionAccess('admin')
  const canManageTemplates = isOrganizationAdmin || hasPersonalAgentTodoScope(agent) || privateHome
  const list = useAgentTodoItems(agent.id, agent.todosEnabled)
  const createTodo = useCreateAgentTodo()
  const createTemplate = useCreateAgentTodoTemplate()
  const [isCreating, setIsCreating] = useState(false)

  const columns: DataTableColumn<AgentTodoListItem>[] = [
    {
      header: t('todos.table.name'),
      key: 'name',
      render: (item) => (
        <span className="grid min-w-0 gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{rowName(item)}</span>
            {item.kind === 'template' ? <Pill size="sm" tone="info">{t('todos.table.templatePill')}</Pill> : null}
            <Pill size="sm" tone="muted">{t(item.kind === 'template'
              ? `todos.visibility.${item.template.visibility}`
              : `todos.visibility.${item.todo.visibility}`)}</Pill>
          </span>
          {!canOpenDetails && item.kind === 'todo' ? <TodoThreadLink threadId={item.todo.threadId} /> : null}
          <span className="block text-xs text-[color:var(--tx3)] sm:hidden">
            {rowStatus(item, t)} · {rowProgress(item, t)} · {formatTodoTimestamp(rowUpdatedAt(item))}
          </span>
        </span>
      ),
    },
    {
      header: t('todos.table.status'),
      key: 'status',
      secondary: true,
      render: (item) => item.kind === 'todo'
        ? <Pill size="sm" tone={todoStatusTone(item.todo.status)}>{rowStatus(item, t)}</Pill>
        : <Pill size="sm" tone={templateStatusTone(item.template.status)}>{rowStatus(item, t)}</Pill>,
    },
    {
      header: t('todos.table.progress'),
      key: 'progress',
      render: (item) => rowProgress(item, t),
      secondary: true,
    },
    {
      header: t('todos.table.updated'),
      key: 'updatedAt',
      render: (item) => <span className="whitespace-nowrap text-xs text-[color:var(--tx2)]">{formatTodoTimestamp(rowUpdatedAt(item))}</span>,
      secondary: true,
    },
  ]

  const openItem = (item: AgentTodoListItem) => {
    const target = item.kind === 'todo'
      ? `/admin/agents/${agent.id}/todos/${item.todo.id}`
      : `/admin/agents/${agent.id}/todo-templates/${item.template.id}`
    void navigate(`${target}?tab=todos`, {
      state: { interfaceChatOriginKey: location.key, returnTo: `${location.pathname}${location.search}` },
    })
  }

  const saveTodo = async (input: { title: string; steps: AgentTodoTemplateStepInput[];
    visibility: 'private' | 'team' }) => {
    await createTodo.mutateAsync({ agentId: agent.id, ...input })
  }
  const saveTemplate = async (input: {
    name: string
    description: string | null
    steps: AgentTodoTemplateStepInput[]
    visibility: 'private' | 'team'
  }) => {
    if (!canManageTemplates) throw new Error(t('todos.ownerOnly'))
    await createTemplate.mutateAsync({ agentId: agent.id, ...input, status: 'active' })
  }

  if (!agent.todosEnabled) {
    // The switch itself, where the person is standing: nobody is sent to another tab to turn to-dos on.
    return (
      <PageBody>
        <div className="settings-content-stack" data-testid="agent-todos-disabled">
          <Card as="div" className="settings-group-rows" variant="section">
            <AgentTodosSetting agent={agent} canManageTodos={isOrganizationAdmin} readOnly={!canEdit} />
          </Card>
        </div>
      </PageBody>
    )
  }

  return (
    <section className="flex h-full min-h-0 flex-col" data-testid="agent-todos-tab">
      <PageBody className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <SectionLabel>{t('todos.title')}</SectionLabel>
          <p className="mt-1 text-sm text-[color:var(--tx2)]">{t(hasPersonalAgentTodoScope(agent) ? 'todos.templates.privateDescription' : 'todos.table.description')}</p>
        </div>
        <button
          className="admin-button admin-button-secondary"
          data-testid="agent-todo-create"
          onClick={() => startTransition(() => setIsCreating(true))}
          onFocus={TodoItemEditor.preload}
          onPointerEnter={TodoItemEditor.preload}
          type="button"
        >
          {t('todos.table.newItem')}
        </button>
      </div>
      <QueryState
        className="py-6"
        errorLabel={t('todos.loadFailed')}
        isEmpty={list.items.length === 0 && !list.query.isLoading}
        emptyLabel={t('todos.table.empty')}
        loadingLabel={t('todos.loading')}
        query={list.query}
      >
        {() => (
          <DataTable
            columns={columns.map((column) => column.key === 'status' ? { ...column, width: '9rem' } : column)}
            expandable={false}
            label={t('todos.table.label')}
            layout="fixed"
            onRowClick={canOpenDetails ? openItem : undefined}
            rowActionLabel={(item) => t('todos.table.open', { name: rowName(item) })}
            rowKey={(item) => `${item.kind}:${item.kind === 'todo' ? item.todo.id : item.template.id}`}
            rows={list.items}
          />
        )}
      </QueryState>
      </PageBody>
      <PageFooter>
      <PaginationFooter
        canNext={list.canNext}
        canPrevious={list.canPrevious}
        label={list.label}
        onPageChange={list.onPageChange}
        onPageSizeChange={list.onPageSizeChange}
        page={list.page}
        pageCount={list.pageCount}
        pageSize={list.pageSize}
      />
      </PageFooter>
      {isCreating ? (
        <Suspense fallback={null}>
          <TodoItemEditor
            onCancel={() => setIsCreating(false)}
            onSaveTodo={saveTodo}
            onSaveTemplate={saveTemplate}
            open={isCreating}
            saving={createTodo.isPending || createTemplate.isPending}
            templateMode={false}
            allowTemplateCreation={canManageTemplates}
            allowPrivate={privateHome || hasPersonalAgentTodoScope(agent)}
            allowTeamTodo={!hasPersonalAgentTodoScope(agent)}
            allowTeamTemplate={isOrganizationAdmin && !hasPersonalAgentTodoScope(agent)}
            initialVisibility={privateHome || hasPersonalAgentTodoScope(agent) ? 'private' : 'team'}
          />
        </Suspense>
      ) : null}
    </section>
  )
}
