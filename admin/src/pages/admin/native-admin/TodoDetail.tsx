import { buildEntityPath, type AgentTodoRecord, type AgentTodoTemplateRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAgents } from '../../../facades/agents/hooks'
import {
  useAgentTodoById, useAgentTodoTemplateById, useArchiveAgentTodoTemplate,
  useCancelAgentTodo, useRunAgentTodo, useUpdateAgentTodoStep,
} from '../../../facades/agent-todos/hooks'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useApprovalRequests } from '../../../facades/approvals/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useConversation } from '../../../facades/threads/conversation'
import { useAgentTriggers, useCreateAgentTrigger } from '../../../facades/triggers/hooks'
import type { AgentRecord, ChannelRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { triggerStateSentence } from '../../../lib/status-sentences'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { canChangeTodo, proposalFor, STEP_STATUSES, todoChannels } from '../../../components/features/agents/todos/todo-detail'
import { formatTodoTimestamp } from '../../../components/features/agents/todos/todo-presentation'
import { holdsTriggers } from '../../../components/features/triggers/trigger-holders'
import { AdminContent, useAdminList } from './AdminContent'
import { TodoEditor } from './TodoEditor'

type Detail = AdminPublisher & { agent: AgentRecord; channels: ChannelRecord[]; admin: boolean }

export default function TodoDetail({ publish }: AdminPublisher) {
  const { t } = useTranslation('agents')
  const { pathname } = useLocation()
  const [, , , id, section, item] = pathname.split('/')
  const { state } = useAdminList()
  const agents = useAgents({ scope: 'all' })
  const admin = useIsOrganizationAdmin()
  const agent = agents.data?.find(row => row.id === id)
  const todo = useAgentTodoById(agent && section === 'todos' ? item : undefined, id)
  const template = useAgentTodoTemplateById(id, agent && section === 'todo-templates' ? item : undefined)
  const channels = useChannels()
  const error = t('todos.detail.loadFailed')
  const pending = state(agents, error, 'agent-')
    ?? (agent ? state(section === 'todos' ? todo : template, error, 'todo-')
      ?? state(channels, error, 'channel-') : null)
  if (!pending && agent && !agents.isPlaceholderData) {
    const page = { agent, publish, admin, channels: channels.isPlaceholderData ? [] : channels.data ?? [] }
    if (section === 'todos' && todo.data && !todo.isPlaceholderData && todo.data.id === item && todo.data.agentId === id) {
      return <Instance key={pathname} {...page} todo={todo.data} />
    }
    if (section === 'todo-templates' && template.data && !template.isPlaceholderData
      && template.data.id === item && template.data.agentId === id) {
      return <Template key={pathname} {...page} template={template.data} />
    }
  }
  return <AdminContent title={t('todos.detail.title')} items={pending
    ?? [{ kind: 'empty', id: 'missing', label: t('todos.detail.notFound') }]} publish={publish} />
}

function Instance({ publish, agent, todo, channels, admin }: Detail & { todo: AgentTodoRecord }) {
  const { t } = useTranslation('agents')
  const { me } = useAuthSession()
  const open = useOpenRoute()
  const { privateHomeAvailable, runnableChannels } = todoChannels(agent, channels, todo.visibility)
  const [channel, choose] = useState('')
  const [editing, edit] = useState(false)
  const [failure, fail] = useState('')
  const selected = runnableChannels.findIndex(row => row.id === channel)
  const index = Math.max(0, selected)
  const target = runnableChannels[index]
  const active = todo.status === 'open' || todo.status === 'running'
  const editable = canChangeTodo(todo, agent, me?.user.id, admin) && todo.status !== 'cancelled'
  const canMake = admin || privateHomeAvailable
  const cancel = useCancelAgentTodo()
  const run = useRunAgentTodo()
  const stepChange = useUpdateAgentTodoStep()
  const conversation = useConversation(todo.threadId ?? undefined)
  const busy = run.isPending || cancel.isPending || stepChange.isPending
  const source = { agentId: agent.id, todoId: todo.id }
  const items: AdminItem[] = [{
    id: 'progress', kind: 'row', label: t('todos.instances.progress', {
      done: todo.steps.filter(step => step.status === 'completed').length,
      total: todo.steps.length, date: formatTodoTimestamp(todo.createdAt),
    }), meta: t(`todos.status.${todo.status}`), detail: [
      t(todo.visibility === 'private' ? 'todos.visibility.private' : 'todos.visibility.team'),
      t('todos.table.updatedAt', { date: formatTodoTimestamp(todo.updatedAt) }),
    ].join(' · '),
  }]
  if (todo.threadId && !conversation.isPlaceholderData && conversation.isSuccess
    && conversation.data.id === todo.threadId) {
    const path = buildEntityPath('conversation', { id: todo.threadId, channelId: conversation.data.channel.id })
    if (path) items.push({ id: 'thread', kind: 'row', label: t('todos.instances.openThread'), run: () => void open(path) })
  }
  if (active && !todo.activeRunId) {
    if (target) items.push({ id: 'channel', kind: 'select', label: t('todos.instances.channelForRun'),
      selected: String(index), choices: runnableChannels.map((row, number) => ({
        id: String(number), label: '#' + row.label, run: () => choose(row.id),
      })) })
    else items.push({ id: 'missing-channel', kind: 'notice', label: t('todos.instances.noChannel') })
    items.push({ id: 'run', kind: 'button', primary: true, label: t('todos.instances.runNow'),
      disabled: busy || !target, run: () => {
        if (!target) return
        fail('')
        run.mutate({ ...source, channelId: target.id }, { onError: () => fail(t('todos.startFailed')) })
      } })
  }
  if (active && editable) items.push({ id: 'cancel', kind: 'button', danger: true,
    label: t('todos.instances.cancelTodo'), disabled: busy, run: () => {
      fail('')
      cancel.mutate(source, { onError: () => fail(t('todos.cancelFailed')) })
    } })
  if (failure) items.push({ id: 'failure', kind: 'notice', label: failure, tone: 'danger' })
  todo.steps.forEach((step, position) => {
    const number = position + 1
    const changed = !step.updatedByActorType ? t('todos.instances.notChangedYet')
      : t(step.updatedByActorType === 'agent' ? 'todos.instances.changedByAgent' : 'todos.instances.changedByPerson')
    items.push({ id: 'step-' + number, kind: 'row', label: number + '. ' + step.title,
      detail: [step.note, step.instructions, changed].filter(Boolean).join('\n'),
      meta: editable && !busy ? undefined : t(`todos.stepStatus.${step.status}`) })
    if (editable && !busy) items.push({ id: 'status-' + number, kind: 'select', selected: step.status,
      label: t('todos.instances.stepStatusLabel', { number, title: step.title }), choices: STEP_STATUSES.map(status => ({
        id: status, label: t(`todos.stepStatus.${status}`), run: () => {
          if (step.status === status) return
          fail('')
          stepChange.mutate({ ...source, stepKey: step.key, status }, { onError: () => fail(t('todos.updateStepFailed')) })
        },
      })) })
  })
  items.push({ id: 'make', kind: 'button', disabled: !canMake || busy,
    label: t('todos.detail.makeTemplate'), run: () => edit(true) })
  if (!canMake) items.push({ id: 'owner', kind: 'notice', label: t('todos.ownerOnly') })
  const screen = { title: todo.title, publish, items }
  return editing && canMake ? <TodoEditor {...screen} agent={agent} admin={admin} mode="make" source={todo}
    privateHome={privateHomeAvailable} close={() => edit(false)} /> : <AdminContent {...screen} />
}

function Template({ publish, agent, template, admin, channels }: Detail & { template: AgentTodoTemplateRecord }) {
  const { t } = useTranslation('agents')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const [mode, show] = useState<'edit' | 'copy' | 'schedule' | null>(null)
  const [channel, choose] = useState('')
  const [invalid, setInvalid] = useState(false)
  const canManage = template.visibility === 'private' || admin
  const canSchedule = admin && holdsTriggers(agent) && template.status === 'active'
  const approvals = useApprovalRequests()
  const proposal = proposalFor(approvals.data, template.id)
  const triggers = useAgentTriggers(agent.id, canSchedule)
  const trigger = triggers.data?.find(entry => entry.config.todoTemplateId === template.id)
  const archive = useArchiveAgentTodoTemplate()
  const schedule = useCreateAgentTrigger()
  const { privateHomeAvailable, runnableChannels } = todoChannels(agent, channels, template.visibility)
  const items: AdminItem[] = [{ kind: 'row', id: 'overview', label: t(`todos.templateStatus.${template.status}`),
    meta: t(template.visibility === 'private' ? 'todos.visibility.private' : 'todos.visibility.team'),
    detail: [t('todos.templates.stepCount', { count: template.steps.length }), template.description,
      template.authorType === 'agent' && t('todos.templates.proposedByAgent'),
      proposal?.status === 'rejected' && t('todos.templates.rejected'),
      proposal?.status === 'pending' && t('todos.templates.awaitingApproval')].filter(Boolean).join('\n') }]
  items.push({ id: 'copy', kind: 'button', label: t('todos.detail.createFromTemplate'), primary: true,
    disabled: template.status !== 'active' || archive.isPending, run: () => show('copy') })
  if (canManage) {
    items.push({ id: 'edit', kind: 'button', label: t('todos.templates.edit'),
      disabled: archive.isPending, run: () => show('edit') })
    if (template.status !== 'archived') items.push({ id: 'archive', kind: 'button', danger: true,
      label: t('todos.templates.archive'), disabled: archive.isPending,
      run: () => archive.mutate({ agentId: agent.id, templateId: template.id }) })
    if (archive.isError) items.push({ id: 'archive-error', kind: 'notice', tone: 'danger', label: t('todos.archiveFailed') })
  } else items.push({ kind: 'notice', id: 'owner', label: t('todos.ownerOnly') })
  template.steps.forEach((step, index) => items.push({
    kind: 'row', id: 'step-' + index, label: (index + 1) + '. ' + step.title, detail: step.instructions,
  }))
  const close = () => show(null)
  const screen = { title: template.name, publish, items }
  if ((mode === 'edit' && canManage) || (mode === 'copy' && template.status === 'active')) {
    return <TodoEditor {...screen} agent={agent} mode={mode} admin={admin} privateHome={privateHomeAvailable}
      source={template} close={close} />
  }
  let sheet: AdminSheet | undefined
  if (canSchedule) {
    const pending = state(triggers, t('todos.detail.loadFailed'), 'triggers-')
    if (pending) items.push(...pending)
    else if (triggers.isPlaceholderData) items.push({ id: 'triggers-loading', kind: 'loading' })
    else if (trigger) {
      const status = t(`triggerStatus.${trigger.status}`)
      items.push({ id: 'trigger', kind: 'row', run: () => void open(triggerUrl(trigger.id)),
        label: trigger.status === 'error' || trigger.status === 'needs_reauthorization'
          ? t('todos.scheduleNeedsRepair', { status })
          : t('todos.scheduleRepeats', { name: trigger.name ?? t('todos.schedule'),
            status: trigger.done ? triggerStateSentence(trigger).label : status }) })
    } else {
      items.push({ id: 'schedule', kind: 'button', label: t('todos.repeatSchedule'), run: () => {
        schedule.reset()
        setInvalid(false)
        show('schedule')
      } })
      if (mode === 'schedule') {
        const index = Math.max(0, runnableChannels.findIndex(row => row.id === channel))
        const target = runnableChannels[index]
        const fields: AdminItem[] = []
        if (target) fields.push({ id: 'channel', kind: 'select', label: t('todos.scheduleChannel'),
          selected: String(index), choices: runnableChannels.map((row, position) => ({
            id: String(position), label: row.label, run: () => choose(row.id),
          })) })
        else fields.push({ id: 'no-channel', kind: 'notice', label: t('todos.instances.noChannel') })
        fields.push({ id: 'hours', form: 'schedule', kind: 'field', label: t('todos.scheduleEveryHours'),
          required: true, value: '24', disabled: schedule.isPending })
        if (invalid || schedule.isError) fields.push({ id: 'error', kind: 'notice',
          label: t('todos.scheduleCreateFailed'), tone: 'danger' })
        fields.push({ id: 'create', form: 'schedule', kind: 'submit', primary: true,
          label: t(schedule.isPending ? 'todos.scheduling' : 'todos.createSchedule'),
          disabled: !target || schedule.isPending, run: values => {
            const hours = Number(values.hours)
            const minutes = Math.round(hours * 60)
            if (!target || !Number.isSafeInteger(minutes) || minutes <= 0) return setInvalid(true)
            setInvalid(false)
            schedule.mutate({ agentId: agent.id, type: 'interval', targetChannelId: target.id,
              description: t('todos.scheduledTriggerDescription'),
              name: t('todos.scheduledTriggerName', { count: hours }),
              config: { interval_minutes: minutes, todoTemplateId: template.id } }, { onSuccess: close })
          } })
        fields.push({ id: 'cancel', kind: 'button', label: t('todos.editor.cancel'), disabled: schedule.isPending, run: close })
        sheet = { title: t('todos.repeatSchedule'), items: fields, close: () => { if (!schedule.isPending) close() } }
      }
    }
  }
  return <AdminContent {...screen} sheet={sheet} />
}
