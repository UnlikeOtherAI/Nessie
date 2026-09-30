import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UseQueryResult } from '@tanstack/react-query'
import { hasPersonalAgentTodoScope, type AgentTodoRecord, type AgentTodoStepStatus, type AgentTodoTemplateRecord } from '@nessie/schemas'

import {
  useCancelAgentTodo,
  useCreateAgentTodo,
  useUpdateAgentTodoStep,
  useRunAgentTodo,
} from '../../../../facades/agent-todos/hooks'
import { useChannels } from '../../../../facades/channels/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { TodoInstanceCard } from './TodoInstanceCard'

type TodoInstancesProps = {
  agent: AgentRecord
  query: UseQueryResult<AgentTodoRecord[]>
  templates: AgentTodoTemplateRecord[]
}

export const TodoInstances = ({
  agent,
  query,
  templates,
}: TodoInstancesProps) => {
  const { t } = useTranslation('agents')
  const { me } = useAuthSession()
  const todos = query.data ?? []
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { pushToast } = useToasts()
  const createTodo = useCreateAgentTodo()
  const updateStep = useUpdateAgentTodoStep()
  const cancelTodo = useCancelAgentTodo()
  const runTodo = useRunAgentTodo()
  const { data: channels = [] } = useChannels()
  const activeTemplates = useMemo(
    () => templates.filter((template) => template.status === 'active'),
    [templates],
  )
  const [templateId, setTemplateId] = useState('')
  const runnableChannels = channels.filter((channel) => agent.channelIds.includes(channel.id)
    && (!hasPersonalAgentTodoScope(agent) || channel.systemChannelType ===
      (agent.agentKind === 'personal_assistant' ? 'personal_assistant' : 'system_agent')))
  const [runChannelId, setRunChannelId] = useState('')

  useEffect(() => {
    if (activeTemplates.some((template) => template.id === templateId)) return
    setTemplateId(activeTemplates[0]?.id ?? '')
  }, [activeTemplates, templateId])
  useEffect(() => {
    if (runnableChannels.some((channel) => channel.id === runChannelId)) return
    setRunChannelId(runnableChannels[0]?.id ?? '')
  }, [runnableChannels, runChannelId])

  const openTodos = todos.filter((todo) => todo.status === 'open' || todo.status === 'running')
  const recentTodos = todos.filter((todo) => todo.status !== 'open' && todo.status !== 'running')

  const create = () => {
    if (!templateId) return
    createTodo.mutate(
      { agentId: agent.id, templateId },
      {
        onError: (error) => pushToast({
          body: error.message,
          title: t('todos.createFailed'),
        }),
      },
    )
  }

  const update = (todo: AgentTodoRecord, stepKey: string, status: AgentTodoStepStatus) => {
    updateStep.mutate(
      { agentId: agent.id, status, stepKey, todoId: todo.id },
      {
        onError: (error) => pushToast({
          body: error.message,
          title: t('todos.updateStepFailed'),
        }),
      },
    )
  }

  const cancel = (todo: AgentTodoRecord) => {
    cancelTodo.mutate(
      { agentId: agent.id, todoId: todo.id },
      {
        onError: (error) => pushToast({
          body: error.message,
          title: t('todos.cancelFailed'),
        }),
      },
    )
  }

  const run = (todo: AgentTodoRecord) => {
    if (!runChannelId) return
    runTodo.mutate(
      { agentId: agent.id, channelId: runChannelId, todoId: todo.id },
      { onError: (error) => pushToast({ body: error.message, title: t('todos.startFailed') }) },
    )
  }

  return (
    <section className="grid gap-4" data-testid="agent-todo-instances">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <SectionLabel>{t('todos.title')}</SectionLabel>
          <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
            {t('todos.instances.description')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* An empty picker reads as a broken control, so when the agent is
              bound nowhere the select says why instead of rendering blank. */}
          <select
            aria-label={t('todos.instances.channelForRun')}
            className="admin-input min-w-48"
            disabled={runnableChannels.length === 0}
            onChange={(event) => setRunChannelId(event.target.value)}
            value={runChannelId}
          >
            {runnableChannels.length === 0 ? (
              <option value="">{t('todos.instances.noChannel')}</option>
            ) : null}
            {runnableChannels.map((channel) => <option key={channel.id} value={channel.id}>#{channel.label}</option>)}
          </select>
          <select
            aria-label={t('todos.instances.templateForNewTodo')}
            className="admin-input min-w-48"
            disabled={activeTemplates.length === 0}
            onChange={(event) => setTemplateId(event.target.value)}
            value={templateId}
          >
            {activeTemplates.length === 0 ? <option>{t('todos.instances.noTemplates')}</option> : null}
            {activeTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
          </select>
          <button
            className="admin-button admin-button-primary"
            disabled={!templateId || createTodo.isPending}
            onClick={create}
            type="button"
          >
            {createTodo.isPending ? t('todos.instances.creating') : t('todos.instances.newTodo')}
          </button>
        </div>
      </div>

      {activeTemplates.length === 0 ? (
        <EmptyState>
          {t('todos.instances.noTemplatesAvailable')}
        </EmptyState>
      ) : null}

      <QueryState
        className="py-4"
        emptyLabel={t('todos.instances.empty')}
        errorLabel={t('todos.loadFailed')}
        isEmpty={todos.length === 0}
        loadingLabel={t('todos.loading')}
        query={query}
      >
        {() => (
          <>
            {openTodos.length > 0 ? (
              <div className="grid gap-3">
                <SectionLabel>{t('todos.instances.open')}</SectionLabel>
                {openTodos.map((todo) => (
                  <TodoInstanceCard
                    agent={agent}
                    currentUserId={me?.user.id}
                    isOrganizationAdmin={isOrganizationAdmin}
                    key={todo.id}
                    onCancel={cancel}
                    onRun={run}
                    onUpdateStep={update}
                    todo={todo}
                  />
                ))}
              </div>
            ) : null}

            {recentTodos.length > 0 ? (
              <div className="grid gap-3">
                <SectionLabel>{t('todos.instances.recent')}</SectionLabel>
                {recentTodos.map((todo) => (
                  <TodoInstanceCard
                    agent={agent}
                    currentUserId={me?.user.id}
                    isOrganizationAdmin={isOrganizationAdmin}
                    key={todo.id}
                    onCancel={cancel}
                    onRun={run}
                    onUpdateStep={update}
                    todo={todo}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
      </QueryState>
    </section>
  )
}
