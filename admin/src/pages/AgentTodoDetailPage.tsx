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
import { useConversation } from '../facades/threads/conversation'
import { useChannels } from '../facades/channels/hooks'
import { useTodoTemplateApprovals } from '../facades/approvals/hooks'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useToasts } from '../providers/ToastProvider'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { FormField } from '../components/shared/FormField'
import { Select } from '../components/shared/FormControls'
import { Pill } from '../components/primitives/Pill'
import { proposalFor, todoCanStart, todoChannels, todoFromTemplate, todoRunTarget } from '../components/features/agents/todos/todo-detail'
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
  const { t: channelText } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { me } = useAuthSession()
  const navigate = useOpenRoute()
  const location = useLocation()
  const { pushToast } = useToasts()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const channels = useChannels()
  const { privateHomeAvailable, runnableChannels, scheduleChannels } = todoChannels(
    agent, channels.data ?? [], todo?.visibility ?? template?.visibility,
  )
  const canManageTemplates = isOrganizationAdmin || privateHomeAvailable
  const canManageTemplate = template?.visibility === 'private' || isOrganizationAdmin
  const canSchedule = isOrganizationAdmin && holdsTriggers(agent)
  const approvals = useTodoTemplateApprovals(agent.id,
    template?.status === 'draft' && template.authorType === 'agent' ? template.id : undefined)
  const createTemplate = useCreateAgentTodoTemplate()
  const updateTemplate = useUpdateAgentTodoTemplate()
  const archiveTemplate = useArchiveAgentTodoTemplate()
  const createTodo = useCreateAgentTodo()
  const updateStep = useUpdateAgentTodoStep()
  const cancelTodo = useCancelAgentTodo()
  const runTodo = useRunAgentTodo()
  const [editorMode, setEditorMode] = useState<EditorMode | null>(null)
  const [runChannelId, setRunChannelId] = useState('')
  const linked = useConversation(todo?.threadId ?? undefined)
  const linkedId = linked.isSuccess && !linked.isPlaceholderData && linked.data?.id === todo?.threadId
    ? linked.data?.channel.id : undefined
  const target = channels.isSuccess && !channels.isPlaceholderData
    ? todoRunTarget(runnableChannels, runChannelId, linkedId) : undefined
  const pending = runTodo.isPending || cancelTodo.isPending || updateStep.isPending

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
    const created = await createTodo.mutateAsync(todoFromTemplate(agent.id, sourceTemplate, value))
    if (todo || template) void navigate(`/admin/agents/${agent.id}/todos/${created.id}?tab=todos`, {
      replace: true, state: location.state,
    })
  }

  const run = (record: AgentTodoRecord) => {
    if (!target || pending || !todoCanStart(record)) return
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
            {todoCanStart(todo) ? (
              <QueryState className="py-2" query={channels} loadingLabel={common('loading')}
                errorLabel={channelText('channels.listLoadFailed')}
                isEmpty={runnableChannels.length === 0} emptyLabel={t('todos.instances.noChannel')}>
                {() => (
                  <FormField className="min-w-0" label={t('todos.instances.channelForRun')}>
                    <Select className="w-full min-w-0 max-w-full sm:w-auto" disabled={pending} size="compact"
                      onChange={(event) => setRunChannelId(event.target.value)} value={target?.id ?? ''}>
                      {!target ? <option disabled value="">{common('identitySelect.choose')}</option> : null}
                      {runnableChannels.map((channel) => (
                        <option key={channel.id} value={channel.id}>{channel.type === 'dm' ? channel.label : '#' + channel.label}</option>
                      ))}
                    </Select>
                  </FormField>
                )}
              </QueryState>
            ) : null}
            <TodoInstanceCard
              agent={agent}
              currentUserId={me?.user.id}
              isOrganizationAdmin={isOrganizationAdmin}
              onCancel={(record) => cancelTodo.mutate({ agentId: agent.id, todoId: record.id }, { onError: (error) => pushToast({ body: error.message, title: t('todos.cancelFailed') }) })}
              onRun={target ? run : undefined}
              pending={pending}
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
              channels={scheduleChannels}
              onArchive={archive}
              onEdit={() => setEditorMode('template-edit')}
              onRefuseOwnerAction={refuseOwnerAction}
              proposal={proposalFor(approvals.isSuccess ? approvals.data : undefined, template)}
              template={template}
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
      key={item.id}
      agent={agent}
      onBack={back}
      todo={todoId ? todoQuery.data : undefined}
      template={templateId ? templateQuery.data : undefined}
    />
  )
}
