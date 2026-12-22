import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAgentCommunication } from '../../../facades/agents/communications'
import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'

/** The detail endpoint projects only the messages this viewer may read. Never open a live thread for a receipt. */
export default function AgentExchange({ publish }: AdminPublisher) {
  const { t, i18n } = useTranslation('agentConversations')
  const { t: common } = useTranslation('common')
  const parts = useLocation().pathname.split('/')
  const id = decodeURIComponent(parts.at(-1) ?? '')
  const query = useAgentCommunication(parts.at(-3), id)
  const { state } = useAdminList()
  const pending = state(query, t('exchange.loadFailed'))
  const detail = !pending && !query.isPlaceholderData && query.data?.id === id ? query.data : undefined
  const items: AdminItem[] = pending ?? []
  if (detail) {
    const names = new Map(detail.participants.map(agent => [agent.id, agent.name]))
    const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
    if (!detail.messages.length) items.push({ id: 'empty', kind: 'empty', label: t('body.noMessagesYet') })
    for (const message of detail.messages) {
      items.push({ kind: 'message', id: message.id, label: names.get(message.agentId) ?? t('panel.agent'),
        meta: date.format(new Date(message.createdAt)), copy: common('copy'),
        value: agentMessageDisplayText({ content: message.content, role: 'assistant',
          metadata: message.notice ? { agentPresentationNotice: message.notice } : undefined }) })
    }
    if (detail.outcome) items.push({ kind: 'notice', id: 'outcome', label: t(`status.${detail.outcome}`) })
  } else if (!pending) items.push({ id: 'missing', kind: 'empty', label: t('exchange.loadFailed') })
  return <AdminContent title={detail?.title ?? t('panel.title')} items={items} publish={publish} />
}
