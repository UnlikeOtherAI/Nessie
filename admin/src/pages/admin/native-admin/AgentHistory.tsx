import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { CONVERSATION_SEARCH_MAX_CHARS, type AgentConversationRecord } from '@nessie/schemas'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'
import { communicationPath, useAgentCommunications } from '../../../facades/agents/communications'
import { conversationDisplayTitle, conversationRoomLabel } from '../../../facades/agents/conversations/conversation-presentation'
import { ongoingShowMore, ongoingWindow } from '../../../facades/agents/conversations/ongoing-window'
import { useAgentConversationRows } from '../../../facades/agents/conversations/useAgentConversationRows'
import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import { conversationBodyLine } from '../../../components/features/agents/conversations/conversation-status'
import { useAgents } from '../../../facades/agents/hooks'
import { useBulkRead } from '../../../facades/threads/bulk-read'
import { conversationPath } from '../../../lib/conversation-path'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import { openListCadence } from '../../../components/features/agents/conversations/AgentConversationList'
import { AGENT_CONVERSATION_BROWSER_PAGE_SIZE } from '../../../components/features/agents/conversations/column-width'
import { AdminContent, useAdminList } from './AdminContent'

export default function AgentHistory({ publish }: AdminPublisher) {
  const { t: agentT } = useTranslation('agents')
  const id = useLocation().pathname.split('/').at(-2)
  const agents = useAgents({ scope: 'all' })
  const { state } = useAdminList()
  const pending = state(agents, agentT('detail.loadFailed'))
  const agent = agents.data?.find(entry => entry.id === id)
  if (!pending && agent && !agents.isPlaceholderData) {
    return <History key={agent.id} publish={publish} agentId={agent.id} title={agentDisplayName(agent, agentT)} />
  }
  return <AdminContent title={agentT('detail.title')} publish={publish}
    items={pending ?? [{ kind: 'empty', id: 'missing', label: agentT('detail.notFound') }]} />
}

function History({ agentId, title, publish }: AdminPublisher & { agentId: string; title: string }) {
  const items = useConversationItems(agentId, title)
  return <AdminContent publish={publish} title={title} items={items} />
}

export function useConversationItems(agentId: string, title: string, activity = false) {
  const { t, i18n } = useTranslation('agentConversations')
  const { t: inbox } = useTranslation('inbox')
  const [expanded, setExpanded] = useState(false)
  const [search, setSearch] = useState('')
  const open = useOpenRoute()
  const bulk = useBulkRead()
  const pageSize = activity ? undefined : AGENT_CONVERSATION_BROWSER_PAGE_SIZE
  const { conversations, query, ongoing, searching, folds } = useAgentConversationRows({
    activeThreadId: null, agentId, hideEmptyRooms: !activity, roomId: null, pageSize, search,
    shape: { kind: activity ? 'all' : 'dm' }, refetchInterval: activity ? undefined : openListCadence,
  })
  const enabled = useSectionFeatures().enabled('admin')
  const exchanges = useAgentCommunications(agentId, { enabled, pageSize, search })
  const [opened, expand] = useState<Record<string, boolean>>({})
  const items: AdminItem[] = activity ? [] : [
    { kind: 'field', id: 'keywords', label: t('browser.searchLabel', { name: title }), value: search,
      form: 'search', placeholder: t('browser.searchPlaceholder'), limit: CONVERSATION_SEARCH_MAX_CHARS },
    { kind: 'submit', id: 'search', form: 'search', label: t('browser.searchPlaceholder'), run: values => {
      setExpanded(false)
      setSearch(values.keywords ?? '')
    } },
  ]
  const chatRow = (chat: AgentConversationRecord): AdminItem => ({
    kind: 'row', id: chat.id, label: conversationDisplayTitle(chat),
    detail: activity ? conversationBodyLine(chat, t('body.noMessagesYet'))
      : [chat.source && t(`source.${chat.source.kind}`), conversationRoomLabel(chat.channel)].filter(Boolean).join(' · '),
    meta: chat.unreadCount ? String(chat.unreadCount) : undefined,
    run: () => void open(conversationPath(chat)),
    choices: chat.unreadCount && !bulk.isPending ? [{ id: 'read', label: inbox('markAllRead'),
      run: () => bulk.markAllRead({ kind: 'messages', channelIds: [chat.channel.id], threadId: chat.id }) }] : [],
  })
  const addStatus = (id: string, source: { isPending: boolean; isError: boolean; refetch: () => unknown }) => {
    if (source.isPending) items.push({ kind: 'loading', id, label: t('list.loading') })
    if (source.isError) items.push({ kind: 'notice', id: id + '-error', tone: 'danger', label: t('list.loadFailed') },
      { kind: 'button', id: id + '-retry', label: t('list.tryAgain'), run: () => { void source.refetch() } })
  }
  if (ongoing) {
    const list = ongoing.query
    const shown = ongoingWindow({ rows: ongoing.rows, activeThreadId: null, expanded, hasNextPage: list.hasNextPage })
    if (shown.rows.length) items.push({ id: 'ongoing', kind: 'row', label: t('list.ongoing') },
      ...shown.rows.map(chatRow))
    addStatus('ongoing-status', list)
    if (shown.hasMore) items.push({ id: 'ongoing-more', kind: 'button',
      label: t(list.isFetchingNextPage ? 'list.loading' : 'list.showMore'), disabled: list.isFetchingNextPage,
      run: () => {
        const step = ongoingShowMore({ expanded, loaded: ongoing.rows.length, shown: shown.rows.length,
          hasNextPage: list.hasNextPage })
        setExpanded(step.expanded)
        if (step.fetchNextPage) void list.fetchNextPage()
      } })
  }
  const ordinary = conversations.map(row => ({ at: row.lastActivityAt, item: chatRow(row) }))
  if (enabled) {
    const format = new Intl.ListFormat(i18n.language, { style: 'short', type: 'conjunction' })
    for (const entry of exchanges.items) {
      const names = format.format(entry.participants.filter(agent => agent.id !== agentId).map(agent => agent.name))
      ordinary.push({ at: entry.lastActivityAt, item: { kind: 'row', id: entry.id,
        detail: activity ? agentMessageDisplayText({ content: entry.lastMessagePreview,
          ...(entry.lastMessageNotice ? { metadata: { agentPresentationNotice: entry.lastMessageNotice } } : {}),
        }) : entry.channel.label,
        label: [names, entry.title].filter(Boolean).join(' · '),
        run: () => void open(communicationPath(agentId, entry.id)) } })
    }
  }
  if (ordinary.length && ongoing?.rows.length) items.push({ id: 'chats', kind: 'row', label: t('list.chats') })
  ordinary.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || a.item.id.localeCompare(b.item.id))
  items.push(...ordinary.map(row => row.item))
  addStatus('chats-status', query)
  if (enabled) addStatus('exchange-status', exchanges)
  const busy = query.isFetchingNextPage || exchanges.isFetchingNextPage
  if (query.hasNextPage || (enabled && exchanges.hasNextPage)) items.push({ kind: 'button', id: 'more',
    label: t(busy ? 'list.loading' : 'list.loadMore'), disabled: busy, run: () => {
      if (query.hasNextPage) void query.fetchNextPage()
      if (enabled && exchanges.hasNextPage) void exchanges.fetchNextPage()
    } })
  for (const fold of folds) {
    const { kind, rows, query: source } = fold
    addStatus('fold-' + kind, source)
    if (!rows.length) continue
    items.push({ id: 'show-' + kind, kind: 'row', label: t('list.' + kind + 's'),
      meta: String(rows.length) + (source.hasNextPage ? '+' : ''),
      run: () => expand(old => ({ ...old, [kind]: !old[kind] })) })
    if (!opened[kind]) continue
    items.push(...rows.map(chatRow))
    if (source.hasNextPage) items.push({ id: 'more-' + kind, kind: 'button', label: t('list.showMore'),
      disabled: source.isFetchingNextPage, run: () => void source.fetchNextPage() })
  }
  if (items.length === (activity ? 0 : 2)) items.push({ kind: 'empty', id: 'empty', label: t(searching ? 'list.noMatches' : 'list.empty') })
  return items
}
