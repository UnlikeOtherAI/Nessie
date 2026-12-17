import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentConversationSummary } from '@nessie/schemas'

import { useBulkRead } from '../../../facades/threads/bulk-read'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useStartAgentConversation } from '../../../facades/agents/hooks'
import { parseThreadIdFromPath } from '../../../lib/channel-route'
import { menuReturnState } from '../../../navigation/menu-return'
import type {
  SidebarBranchAdapter,
  SidebarMenuItem,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { conversationPath } from '../../../lib/conversation-path'
import { focusComposerState } from '../../../facades/agents/conversations/conversation-intent'
import {
  conversationDisplayTitle, conversationRoomLabel, formatConversationTime,
} from '../../../facades/agents/conversations/conversation-presentation'
import {
  initialTreeReveal,
  loadMoreStep,
  SIDEBAR_TREE_PAGE_SIZE,
} from '../../../facades/agents/conversations/sidebar-tree-window'
import { useSidebarConversationRows } from '../../../facades/agents/conversations/useAgentConversationRows'
import { splitListState } from '../../../facades/agents/conversations/conversation-list-state'
import { ongoingShowMore, ongoingWindow } from '../../../facades/agents/conversations/ongoing-window'
import { CONVERSATION_SOURCE_ICONS } from '../../../components/features/agents/conversations/conversation-source-icon'

export type SidebarConversationsParams = {
  agentId: string
  agentName: string
  channelId: string
  /** The DM is the room on screen, so a conversation in it may be the one open. */
  selected: boolean
  openFromMenu: (to: string, state: Record<string, unknown>) => void
}

/**
 * An agent DM's conversations, as the rows under its row in the Channels menu
 * for a reader who prefers Tree (`navigationStyle`; in Classic the agent's row
 * has no children and the DM lists them in its own column instead).
 *
 * The same list as the DM's own column, narrowed to the DM itself. The
 * conversations a source reports into come first, under **Ongoing**, five
 * then "Show more" (`ongoingWindow`); the chats follow under **Chats**. They
 * open with what was said in the last two days, never fewer than three rows
 * and never more than fifteen (`initialTreeReveal`), and when more exist a
 * **Load more** row adds ten to whatever is shown, as often as it is pressed.
 *
 * Until the DM holds a conversation the list shows "No conversations yet".
 * "New conversation" opens the DM's home and its suggestions for a first
 * message. Standing on the home already, the press goes nowhere.
 *
 * It is mounted while the row is open, so the list is asked for when the
 * reader opens it and not before, and what was pressed to reveal is forgotten
 * when it closes.
 */
export const SidebarConversationsBranch: SidebarBranchAdapter<SidebarConversationsParams> = ({
  children,
  params: { agentId, agentName, channelId, selected, openFromMenu },
}) => {
  const { t } = useTranslation('agentConversations')
  const { t: inbox } = useTranslation('inbox')
  const bulkRead = useBulkRead()
  const { pathname } = useLocation()
  const start = useStartAgentConversation()
  const [error, setError] = useState<string | null>(null)
  // "The last two days" is measured from when the list was opened, so a list
  // left open does not lose a row to the clock while it is being read.
  const [openedAt] = useState(() => Date.now())
  // Null until Load more is pressed; from then on, how many rows are shown.
  const [revealed, setRevealed] = useState<number | null>(null)
  const [ongoingExpanded, setOngoingExpanded] = useState(false)
  const home = `/channels/${encodeURIComponent(channelId)}`
  const activeThreadId = selected ? parseThreadIdFromPath(pathname) ?? null : null
  const list = useSidebarConversationRows({
    activeThreadId,
    agentId,
    // Until pressed the window follows what the list holds, so a fresh answer
    // (a conversation started since the cached one) counts as soon as it lands.
    limit: (loaded) => revealed ?? initialTreeReveal(loaded, openedAt),
    pageSize: SIDEBAR_TREE_PAGE_SIZE,
    channelId,
  })
  const ongoingQuery = list.ongoing.query
  const ongoing = ongoingWindow({
    activeThreadId, expanded: ongoingExpanded, hasNextPage: ongoingQuery.hasNextPage, rows: list.ongoing.rows,
  })
  // Ongoing and the chats stand on their own: a half that failed with no
  // answer yet keeps its retry note while the other half is drawn. A refetch
  // error still has the last successful page, which can be empty; only an
  // error with no previous answer leaves that half unknown.
  const half = (query: typeof ongoingQuery, rowCount: number) => ({
    hasNextPage: query.hasNextPage, isError: query.isLoadingError, isPending: query.isPending, rowCount,
  })
  const state = splitListState([half(ongoingQuery, list.ongoing.rows.length), half(list.query, list.loaded)])
  const nothingYet = state === 'empty' && !ongoingQuery.isLoadingError && !list.query.isLoadingError
  const loadingMore = list.query.isFetchingNextPage

  const startConversation = async () => {
    if (start.isPending) return
    setError(null)
    if (nothingYet) {
      if (pathname !== home) openFromMenu(home, menuReturnState())
      return
    }
    try {
      const result = await start.mutateAsync({ agentId, channelId })
      openFromMenu(conversationPath(result.conversation), {
        ...menuReturnState(), ...focusComposerState(),
      })
    } catch (cause) {
      setError(formErrorMessage(cause, t('sidebar.startFailed')))
    }
  }

  // Ten more than are shown now. Rows already loaded appear at once; when the
  // ten reach past them the next page is asked for, and the row says so.
  const loadMore = () => {
    if (loadingMore) return
    const step = loadMoreStep({
      hasNextPage: list.query.hasNextPage,
      limit: list.limit ?? 0,
      loaded: list.loaded,
    })
    setRevealed(step.target)
    if (step.fetchNextPage) void list.query.fetchNextPage()
  }

  // Every loaded Ongoing row, and the next page once those are all shown.
  const showMoreOngoing = () => {
    if (ongoingQuery.isFetchingNextPage) return
    const step = ongoingShowMore({
      expanded: ongoingExpanded, hasNextPage: ongoingQuery.hasNextPage,
      loaded: list.ongoing.rows.length, shown: ongoing.rows.length,
    })
    setOngoingExpanded(step.expanded)
    if (step.fetchNextPage) void ongoingQuery.fetchNextPage()
  }

  // An Ongoing row carries the mark of what reports into it.
  const row = (conversation: AgentConversationSummary, inOngoing = false): SidebarMenuRow => {
    const title = conversationDisplayTitle(conversation)
    const to = conversationPath(conversation)
    const source = inOngoing ? conversation.source : null
    // Ongoing rows often share a label ("Scheduled updates"); when each last spoke tells them apart.
    const age = inOngoing ? formatConversationTime(conversation.lastActivityAt) : null
    return {
      contextAction: {
        disabled: bulkRead.isPending || !conversation.unreadCount,
        icon: 'check',
        id: 'mark-all-read',
        label: inbox('markAllRead'),
        onPress: () => bulkRead.markAllRead({ kind: 'messages', channelIds: [channelId], threadId: conversation.id }),
      },
      ...(age ? { hint: age } : {}),
      id: `conversation:${conversation.id}`,
      kind: 'row',
      label: title,
      // An empty box, so every title starts where "New conversation" does.
      // No run dot: in this menu a green dot is the agent's own "its local
      // model is online", and a conversation must not wear it.
      leading: source ? { icon: CONVERSATION_SOURCE_ICONS[source.kind] } : <span />,
      onSelect: () => openFromMenu(to, menuReturnState()),
      prewarm: to,
      selection: conversation.id === activeThreadId ? 'current' : undefined,
      testId: inOngoing ? 'agent-session-sidebar-ongoing-row' : 'agent-session-sidebar-row',
      title: `${title} · ${conversationRoomLabel(conversation.channel)}`,
      unread: conversation.unreadCount,
    }
  }

  const fixedItems: SidebarMenuItem[] = [
    {
      ariaLabel: t('sidebar.newWith', { name: agentName }),
      disabled: start.isPending,
      id: 'new',
      kind: 'row',
      label: start.isPending ? t('starting') : t('newConversation'),
      leading: { icon: 'plus' },
      onSelect: () => void startConversation(),
      tone: 'quiet',
    },
    ...(error ? [{ id: 'start-failed', kind: 'note' as const, text: error, tone: 'error' as const }] : []),
  ]

  if (state === 'pending') {
    return children({ items: fixedItems, label: t('list.loading'), status: 'loading' })
  }
  if (state === 'error') return children({
    items: fixedItems, message: t('list.loadFailed'), onRetry: () => {
      void list.query.refetch()
      void ongoingQuery.refetch()
    },
    retryLabel: t('list.tryAgain'), status: 'error',
  })

  // A half still loading while the other is drawn says so where its rows will be.
  const loadingNote = (id: string, query: typeof ongoingQuery): SidebarMenuItem[] => !query.isPending ? [] : [{
    id, kind: 'note', text: t('list.loading'), tone: 'quiet',
  }]

  // A half that failed says so where its rows would be, and retries itself.
  const failedNote = (id: string, query: typeof ongoingQuery): SidebarMenuItem[] => !query.isError ? [] : [{
    action: { label: t('list.tryAgain'), onPress: () => void query.refetch() },
    id,
    kind: 'note',
    text: t('list.loadFailed'),
    tone: 'error',
  }]

  // The section stands only when something reports here; then the chats are named too.
  const ongoingItems: SidebarMenuItem[] = ongoing.rows.length === 0 ? [] : [
    { id: 'ongoing', kind: 'heading', label: t('list.ongoing') },
    ...ongoing.rows.map((conversation) => row(conversation, true)),
    ...(ongoing.hasMore ? [{
      disabled: ongoingQuery.isFetchingNextPage,
      id: 'ongoing-more',
      kind: 'row' as const,
      label: ongoingQuery.isFetchingNextPage ? t('list.loading') : t('list.showMore'),
      leading: <span />,
      onSelect: showMoreOngoing,
      testId: 'agent-conversation-ongoing-more',
      tone: 'quiet' as const,
    }] : []),
    ...(list.conversations.length > 0 || list.query.isPending
      ? [{ id: 'chats', kind: 'heading' as const, label: t('list.chats') }] : []),
  ]

  const items: SidebarMenuItem[] = [
    ...fixedItems,
    ...(nothingYet && list.loaded === 0 ? [{
      id: 'empty',
      kind: 'note' as const,
      text: t('list.empty'),
      tone: 'quiet' as const,
    }] : []),
    ...(nothingYet ? [] : failedNote('ongoing-load-failed', ongoingQuery)),
    ...loadingNote('ongoing-loading', ongoingQuery),
    ...ongoingItems,
    ...(nothingYet ? [] : failedNote('load-failed', list.query)),
    ...loadingNote('chats-loading', list.query),
    ...list.conversations.map((conversation) => row(conversation)),
  ]

  return children({
    items,
    ...(list.hasMore
      ? {
        more: {
          // While a page is on its way the row says so, and its name says so too.
          ...(loadingMore ? {} : { ariaLabel: t('sidebar.loadMoreWith', { name: agentName }) }),
          busy: loadingMore,
          label: loadingMore ? t('list.loading') : t('list.loadMore'),
          onPress: loadMore,
          testId: 'agent-conversation-load-more',
        },
      }
      : {}),
    status: 'ready',
  })
}
