import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'
import type { AgentTodoRecord, AgentTodoStepStatus, AgentTodoTemplateRecord, AgentTodoTemplateStepInput } from '@nessie/schemas'
import { hasPersonalAgentTodoScope } from '@nessie/schemas'

import { useAgents } from '../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import {
  useAgentTodoById,
  useAgentTodoTemplateById,
  useArchiveAgentTodoTemplate,
  useCancelAgentTodo,
  useCreateAgentTodo,
  useCreateAgentTodoTemplate,
  useRunAgentTodo,
  useUpdateAgentTodoStep,
  useUpdateAgentTodoTemplate,
} from '../facades/agent-todos/hooks'
import { useAgentTriggers } from '../facades/triggers/hooks'
import { useChannels } from '../facades/channels/hooks'
import { useApprovalRequests, type ApprovalRequest } from '../facades/approvals/hooks'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useToasts } from '../providers/ToastProvider'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { Pill } from '../components/primitives/Pill'
import { TodoInstanceCard } from '../components/features/agents/todos/TodoInstanceCard'
import { TodoTemplateCard } from '../components/features/agents/todos/TodoTemplateCard'
import { TodoItemEditor } from '../components/features/agents/todos/TodoItemEditor'
import { formatTodoTimestamp, todoStatusTone } from '../components/features/agents/todos/todo-presentation'
import { holdsTriggers } from '../components/features/triggers/trigger-holders'
import type { AgentRecord } from '../lib/api-client'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useRedirect } from '../navigation/redirect'

type DetailPageProps = {
  agent: AgentRecord
  todo?: AgentTodoRecord
  template?: AgentTodoTemplateRecord
  onBack: () => void
}
type EditorMode = 'template-edit' | 'create-from-template' | 'make-template'

const DetailPage = ({ agent, onBack, template, todo }: DetailPageProps) => {
  const { t } = useTranslation('agents')
  const { me } = useAuthSession()
  const navigate = useOpenRoute()
  const location = useLocation()
  const { pushToast } = useToasts()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { data: channels = [] } = useChannels()
  const privateHomeAvailable = hasPersonalAgentTodoScope(agent) || channels.some((channel) =>
    agent.channelIds.includes(channel.id) && channel.type === 'dm'
    && channel.visibility === 'private' && !channel.isGroupDm && !channel.dmUserId)
  const canManageTemplates = isOrganizationAdmin || privateHomeAvailable
  const canManageTemplate = template?.visibility === 'private' || isOrganizationAdmin
  const canSchedule = isOrganizationAdmin && holdsTriggers(agent)
  const { data: triggers = [] } = useAgentTriggers(agent.id, canSchedule)
  const approvals = useApprovalRequests(Boolean(template))
  const createTemplate = useCreateAgentTodoTemplate()
  const updateTemplate = useUpdateAgentTodoTemplate()
  const archiveTemplate = useArchiveAgentTodoTemplate()
  const createTodo = useCreateAgentTodo()
  const updateStep = useUpdateAgentTodoStep()
  const cancelTodo = useCancelAgentTodo()
  const runTodo = useRunAgentTodo()
  const [editorMode, setEditorMode] = useState<EditorMode | null>(null)
  const [runChannelId, setRunChannelId] = useState('')
  const runnableChannels = channels.filter((channel) => agent.channelIds.includes(channel.id)
    && (todo?.visibility !== 'private' || (channel.type === 'dm'
      && channel.visibility === 'private' && !channel.isGroupDm && !channel.dmUserId))
    && (!hasPersonalAgentTodoScope(agent) || channel.systemChannelType ===
      (agent.agentKind === 'personal_assistant' ? 'personal_assistant' : 'system_agent')))
  useEffect(() => {
    if (runnableChannels.some((channel) => channel.id === runChannelId)) return
    setRunChannelId(runnableChannels[0]?.id ?? '')
  }, [runnableChannels, runChannelId])

  const saveTemplate = async (value: {
    name: string
    description: string | null
    steps: AgentTodoTemplateStepInput[]
    visibility: 'private' | 'team'
  }) => {
    // Creates a template; an existing one saves through `updateTemplateFields`.
    if (!canManageTemplates) throw new Error(t('todos.ownerOnly'))
    await createTemplate.mutateAsync({ ...value, agentId: agent.id, status: 'active',
      visibility: todo?.visibility === 'private' || (editorMode === 'create-from-template'
        && template?.visibility === 'private') ? 'private' : value.visibility })
  }

  /** An existing template's fields, saved as they change; resolves to its new revision. */
  const updateTemplateFields = async (change: {
    description: string | null
    name: string
    steps: AgentTodoTemplateStepInput[]
  }, version: number) => {
    if (!template || !canManageTemplate) throw new Error(t('todos.ownerOnly'))
    const saved = await updateTemplate.mutateAsync({ ...change, agentId: agent.id, templateId: template.id, version })
    return saved.version
  }

  const saveTodo = async (value: { title: string; steps: AgentTodoTemplateStepInput[];
    templateId?: string; visibility: 'private' | 'team' }) => {
    const sourceTemplate = editorMode === 'create-from-template' ? template : undefined
    const unchanged = sourceTemplate
      && value.title === sourceTemplate.name
      && value.steps.length === sourceTemplate.steps.length
      && value.steps.every((step, index) => step.title === sourceTemplate.steps[index]?.title
        && step.instructions === sourceTemplate.steps[index]?.instructions)
    const targetVisibility = sourceTemplate?.visibility === 'private' ? 'private' : value.visibility
    const created = await createTodo.mutateAsync(unchanged
      ? { agentId: agent.id, templateId: sourceTemplate.id, visibility: targetVisibility }
      : { agentId: agent.id, title: value.title, steps: value.steps,
        visibility: targetVisibility })
    if (todo || template) void navigate(`/admin/agents/${agent.id}/todos/${created.id}${location.search}`, { replace: true })
  }

  const run = (record: AgentTodoRecord) => {
    const target = runnableChannels.find((channel) => channel.id === runChannelId)
    if (!target) {
      pushToast({ body: t('todos.instances.noChannel'), title: t('todos.startFailed') })
      return
    }
    runTodo.mutate({ agentId: agent.id, channelId: target.id, todoId: record.id }, {
      onError: (error) => pushToast({ body: error.message, title: t('todos.startFailed') }),
    })
  }

  const archive = (record: AgentTodoTemplateRecord) => archiveTemplate.mutate(
    { agentId: agent.id, templateId: record.id },
    { onError: (error) => pushToast({ body: error.message, title: t('todos.archiveFailed') }) },
  )
  const refuseOwnerAction = () => pushToast({ body: t('todos.ownerOnly'), title: t('todos.ownerAccessTitle') })

  return (
    <div className="flex h-full min-w-0 flex-col">
      <ScreenHeader
        backLabel={t('todos.detail.back')}
        onBack={onBack}
        title={todo?.title ?? template?.name ?? t('todos.detail.title')}
        wrapTitle
      />
      <PageBody>
        {todo ? (
          <section className="grid gap-4" data-testid="agent-todo-detail">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Pill size="sm" tone={todoStatusTone(todo.status)}>{t(`todos.status.${todo.status}`)}</Pill>
                <span className="text-xs text-[color:var(--tx3)]">{t('todos.table.updatedAt', { date: formatTodoTimestamp(todo.updatedAt) })}</span>
              </div>
              <button
                className="admin-button admin-button-secondary"
                disabled={!canManageTemplates}
                onClick={() => setEditorMode('make-template')}
                title={canManageTemplates ? undefined : t('todos.ownerOnly')}
                type="button"
              >
                {t('todos.detail.makeTemplate')}
              </button>
            </div>
            {!canManageTemplates ? <p className="text-xs text-[color:var(--tx3)]">{t('todos.ownerOnly')}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-[color:var(--tx2)]">
                <span>{t('todos.instances.channelForRun')}</span>
                <select
                  aria-label={t('todos.instances.channelForRun')}
                  className="admin-input max-w-full"
                  onChange={(event) => setRunChannelId(event.target.value)}
                  value={runChannelId}
                >
                  <option value="">{t('todos.instances.noChannel')}</option>
                  {runnableChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>#{channel.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <TodoInstanceCard
              agent={agent}
              currentUserId={me?.user.id}
              isOrganizationAdmin={isOrganizationAdmin}
              onCancel={(record) => cancelTodo.mutate({ agentId: agent.id, todoId: record.id }, { onError: (error) => pushToast({ body: error.message, title: t('todos.cancelFailed') }) })}
              onRun={run}
              onUpdateStep={(record, stepKey, status: AgentTodoStepStatus) => updateStep.mutate({ agentId: agent.id, todoId: record.id, stepKey, status }, { onError: (error) => pushToast({ body: error.message, title: t('todos.updateStepFailed') }) })}
              todo={todo}
            />
            {editorMode === 'make-template' ? (
              <TodoItemEditor
                allowTemplateCreation={canManageTemplates}
                allowPrivate={privateHomeAvailable}
                allowTeamTodo={!hasPersonalAgentTodoScope(agent)}
                allowTeamTemplate={isOrganizationAdmin && !hasPersonalAgentTodoScope(agent)
                  && todo.visibility !== 'private'}
                initialName={todo.title}
                initialSteps={todo.steps.map(({ key, title, instructions }) => ({ key, title, instructions }))}
                initialVisibility={todo.visibility === 'team' && !isOrganizationAdmin
                  && privateHomeAvailable ? 'private' : todo.visibility}
                onCancel={() => setEditorMode(null)}
                onSaveTemplate={saveTemplate}
                onSaveTodo={saveTodo}
                open
                saving={createTemplate.isPending}
                templateMode
                templateModeLocked
              />
            ) : null}
          </section>
        ) : null}
        {template ? (
          <section className="grid gap-4" data-testid="agent-todo-template-detail">
            <div className="flex flex-wrap justify-end gap-2">
              <button
                className="admin-button admin-button-primary"
                disabled={createTodo.isPending || template.status !== 'active'}
                onClick={() => setEditorMode('create-from-template')}
                type="button"
              >
                {t('todos.detail.createFromTemplate')}
              </button>
            </div>
            <TodoTemplateCard
              canManageTemplates={canManageTemplate}
              canSchedule={canSchedule}
              agent={agent}
              channels={channels}
              onArchive={archive}
              onEdit={() => setEditorMode('template-edit')}
              onRefuseOwnerAction={refuseOwnerAction}
              proposal={proposalFor(approvals.data, template.id)}
              template={template}
              trigger={triggers.find((trigger) => trigger.config.todoTemplateId === template.id)}
            />
            {editorMode === 'template-edit' || editorMode === 'create-from-template' ? (
              <TodoItemEditor
                allowTemplateCreation={canManageTemplate}
                allowPrivate={privateHomeAvailable}
                allowTeamTodo={!hasPersonalAgentTodoScope(agent)
                  && !(editorMode === 'create-from-template' && template.visibility === 'private')}
                allowTeamTemplate={isOrganizationAdmin && !hasPersonalAgentTodoScope(agent)
                  && !(editorMode === 'create-from-template' && template.visibility === 'private')}
                initialName={editorMode === 'create-from-template' ? template.name : undefined}
                initialSteps={editorMode === 'create-from-template' ? template.steps.map(({ key, title, instructions }) => ({ key, title, instructions })) : undefined}
                initialVisibility={editorMode === 'create-from-template' && privateHomeAvailable
                  ? 'private' : template.visibility}
                onCancel={() => setEditorMode(null)}
                onSaveTemplate={saveTemplate}
                onSaveTodo={saveTodo}
                onUpdateTemplate={editorMode === 'template-edit' ? updateTemplateFields : undefined}
                open
                saving={createTodo.isPending || createTemplate.isPending}
                template={editorMode === 'template-edit' ? template : undefined}
                templateModeLocked={editorMode === 'template-edit'}
              />
            ) : null}
          </section>
        ) : null}
      </PageBody>
    </div>
  )
}

const proposalFor = (requests: ApprovalRequest[] | undefined, templateId: string): ApprovalRequest | undefined =>
  requests?.find((approval) => approval.action === 'agent.todo_template.publish'
    && approval.context?.templateId === templateId)

export const AgentTodoDetailPage = () => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const redirect = useRedirect()
  const { agentId, todoId, templateId } = useParams<{ agentId: string; todoId?: string; templateId?: string }>()
  const agents = useAgents({ scope: 'all' })
  const agent = agents.data?.find((item) => item.id === agentId)
  const todoQuery = useAgentTodoById(todoId, agentId)
  const templateQuery = useAgentTodoTemplateById(agentId, templateId)
  const fallback = `/admin/agents/${agentId}?tab=todos`
  const returnTo = (location.state as { returnTo?: string } | null)?.returnTo
  useEffect(() => {
    const search = new URLSearchParams(location.search)
    if (search.get('tab') === 'todos') return
    search.set('tab', 'todos')
    redirect(`${location.pathname}?${search.toString()}`, { state: location.state })
  }, [location.pathname, location.search, location.state, redirect])
  const back = () => {
    if (navigation) navigation.performBack()
    else void navigate(returnTo ?? fallback, { replace: true })
  }

  if (!agent) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader backLabel={t('todos.detail.back')} onBack={back} title={t('todos.detail.title')} />
        <QueryState className="p-6" loadingVariant="detail" errorLabel={t('todos.detail.loadFailed')}
          isEmpty={!agents.isLoading} emptyLabel={t('todos.detail.notFound')}
          loadingLabel={t('todos.detail.loading')} query={agents}>{() => null}</QueryState>
      </div>
    )
  }

  const itemQuery = todoId ? todoQuery : templateQuery
  const item = todoId ? todoQuery.data : templateQuery.data
  if (!item) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader backLabel={t('todos.detail.back')} onBack={back} title={t('todos.detail.title')} />
        <QueryState className="p-6" loadingVariant="detail" errorLabel={t('todos.detail.loadFailed')}
          isEmpty={false} loadingLabel={t('todos.detail.loading')} query={itemQuery}>{() => null}</QueryState>
      </div>
    )
  }
  return (
    <DetailPage
      agent={agent}
      onBack={back}
      todo={todoId ? todoQuery.data : undefined}
      template={templateId ? templateQuery.data : undefined}
    />
  )
}
