import type { ToolCallEntry } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentMessages } from '../../../components/features/agents/page/AgentActivityTab'
import { useAgentActivity, useAgentChildren } from '../../../facades/agents/hooks'
import { useAgentRunFailures } from '../../../facades/agents/queries'
import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'
import { useConversationItems } from './AgentHistory'

export function AgentActivity({ agent, frame, t }: AgentView) {
  const { t: agents, i18n } = useTranslation('agents')
  const open = useOpenRoute()
  const toolLog = useToolLog()
  const activity = useAgentActivity(agent.id)
  const children = useAgentChildren(agent.id)
  const failures = useAgentRunFailures(agent.id)
  const conversations = useConversationItems(agent.id, frame.title, true)
  const { state } = useAdminList()
  const [logs, showLogs] = useState(false)
  const [messages, showMessages] = useState(false)
  const items: AdminItem[] = [...frame.items, { id: 'chats-heading', kind: 'row', label: t('activity.conversations') },
    ...conversations, { id: 'failures', kind: 'row', label: t('activity.failedRuns') }]
  const busy = state(failures, agents('runFailures.loadFailed'), 'failed-')
  if (busy) items.push(...busy)
  else if (!failures.data?.failures.length) items.push({ id: 'none-failed', kind: 'notice', label: agents('runFailures.empty') })
  else for (const row of failures.data.failures) items.push({ id: row.runId, kind: 'row', label: row.message,
    detail: new Date(row.failedAt).toLocaleString(i18n.language) })
  if (children.data?.length) {
    items.push({ id: 'children', kind: 'row', label: t('activity.helpersStarted') })
    for (const child of children.data) items.push({ id: 'child-' + child.agentId, kind: 'row', label: child.name,
      detail: child.purpose ?? agents('subAgents.helper'), meta: agents('identity.status.' + child.status),
      run: () => void open('/admin/agents/' + child.agentId) })
  }
  items.push({ id: 'log', kind: 'row', label: t('activity.toolLog'), run: () => showLogs(!logs) })
  if (logs) {
    const pending = state(activity, undefined, 'log-')
    const entries = activity.data?.recentToolCalls.length ? activity.data.recentToolCalls
      : activity.data?.currentRun?.toolCalls
    if (pending) items.push(...pending)
    else if (!entries?.length) items.push({ id: 'none-tools', kind: 'empty', label: agents('tools.noCalls') })
    else items.push(...toolLog(entries))
  }
  const title = t('activity.messageDetails')
  items.push({ id: 'messages', kind: 'row', label: title, run: () => showMessages(true) })
  const section = useAccountSection({ ...frame, items })
  if (messages) return <Messages frame={section(title, () => showMessages(false))} agentId={agent.id} />
  return <AdminContent {...frame} items={items} />
}

function Messages({ frame, agentId }: { frame: AccountFrame; agentId: string }) {
  const { t } = useTranslation('agentPage')
  const { t: agents, i18n } = useTranslation('agents')
  const { messageList, resetMessagePage } = useAgentMessages(agentId)
  const { state, footer } = useAdminList()
  const items = state(messageList.query, t('activity.messagePageUnavailable')) ?? []
  if (messageList.query.isError) items.push({ id: 'reset', kind: 'button',
    label: t('activity.restartNewest'), run: resetMessagePage })
  if (!items.length && !messageList.items.length) items.push({ id: 'empty', kind: 'empty', label: agents('messages.empty') })
  if (!items.length) for (const message of messageList.items) items.push({ id: message.messageId, kind: 'row',
    label: agents('messages.roles.' + message.role), meta: new Date(message.timestamp).toLocaleString(i18n.language),
    detail: agentMessageDisplayText({ content: message.contentPreview, role: message.notice ? 'assistant' : message.role,
      ...(message.notice ? { metadata: { agentPresentationNotice: message.notice } } : {}) }).slice(0, 180) })
  return <AdminContent {...frame} items={[...items, ...footer(messageList)]} />
}

export function useToolLog() {
  const { t: agents } = useTranslation('agents')
  return (entries: ToolCallEntry[]) => {
    const items: AdminItem[] = []
    entries.forEach((entry, index) => {
      const id = 'tool-' + index
      const status = agents(entry.success === undefined ? 'tools.running' : entry.success ? 'tools.success' : 'tools.failed')
      items.push({ id, kind: 'row', label: entry.toolName, detail: (entry.outputPreview ?? entry.inputSummary).slice(0, 160),
        meta: entry.durationMs ? status + ' · ' + entry.durationMs + ' ms' : status })
      entry.attachments?.forEach((image, n) => items.push({ id: id + '-' + n, kind: 'mailFile', fileId: image.attachmentId,
        label: image.filename, mime: image.mimeType, sizeBytes: '-1' }))
    })
    return items
  }
}
