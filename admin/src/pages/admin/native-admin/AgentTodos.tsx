import { hasPersonalAgentTodoScope } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { rowName, rowProgress, rowStatus, rowUpdatedAt } from '../../../components/features/agents/todos/AgentTodosTab'
import { formatTodoTimestamp } from '../../../components/features/agents/todos/todo-presentation'
import { useAgentTodoItems } from '../../../facades/agent-todos/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent, useAdminList } from './AdminContent'
import { useTodosToggle } from './AgentAdvanced'
import type { AgentView } from './AgentDetail'
import { TodoEditor } from './TodoEditor'

export function AgentTodos(props: AgentView) {
  const { agent, frame } = props
  const { t } = useTranslation('agents')
  const admin = useIsOrganizationAdmin()
  const toggle = useTodosToggle(props)
  const open = useOpenRoute()
  const location = useLocation()
  const list = useAgentTodoItems(agent.id, agent.todosEnabled)
  const { state, footer } = useAdminList()
  const [creating, create] = useState(false)
  const personal = hasPersonalAgentTodoScope(agent)
  if (!agent.todosEnabled) return <AdminContent {...frame} items={[...frame.items, ...toggle]} />
  const items = [...frame.items]
  items.push({ id: 'todos', kind: 'row', label: t('todos.title'),
    detail: t(personal ? 'todos.templates.privateDescription' : 'todos.table.description') },
  { id: 'create', kind: 'button', label: t('todos.table.newItem'), run: () => create(true) })
  const busy = state(list.query, t('todos.loadFailed'))
  if (busy) items.push(...busy)
  else if (list.query.isPlaceholderData) items.push({ id: 'loading', kind: 'loading' })
  else if (!list.items.length) items.push({ id: 'none', kind: 'empty', label: t('todos.table.empty') })
  else for (const entry of list.items) {
    const target = entry.kind === 'todo' ? entry.todo : entry.template
    const url = location.pathname + (entry.kind === 'todo' ? '/todos/' : '/todo-templates/') + target.id
    items.push({ id: 'item-' + target.id, kind: 'row', label: rowName(entry), meta: rowStatus(entry, t),
      detail: [entry.kind === 'template' && t('todos.table.templatePill'), t('todos.visibility.' + target.visibility),
        rowProgress(entry, t), formatTodoTimestamp(rowUpdatedAt(entry))].filter(Boolean).join(' · '),
      run: () => void open(url + '?tab=todos', { state: { returnTo: location.pathname + location.search } }) })
  }
  items.push(...footer(list))
  if (creating) return <TodoEditor {...frame} items={items} mode="new" privateHome={personal} agent={agent} admin={admin}
    close={() => create(false)} />
  return <AdminContent {...frame} items={items} />
}
