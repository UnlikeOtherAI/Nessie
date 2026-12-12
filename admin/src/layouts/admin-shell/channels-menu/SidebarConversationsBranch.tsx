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
import { conversationDisplayTitle, conversationRoomLabel } from '../../../facades/agents/conversations/conversation-presentation'
import {
  initialTreeReveal,
  loadMoreStep,
  SIDEBAR_TREE_PAGE_SIZE,
} from '../../../facades/agents/conversations/sidebar-tree-window'
import { useSidebarConversationRows } from '../../../facades/agents/conversations/useAgentConversationRows'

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
 * The same list as the DM's own column, narrowed to the DM itself. It opens
 * with what was said in the last two days, never fewer than three rows and
 * never more than fifteen (`initialTreeReveal`), and when more exist a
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
  // A refetch error still has the last successful page, which can be empty.
  // Only an error with no previous answer leaves the history unknown.
  const nothingYet = (list.query.isSuccess || list.query.isRefetchError)
    && list.query.data.length === 0 && !list.query.hasNextPage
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

  const row = (conversation: AgentConversationSummary): SidebarMenuRow => {
    const title = conversationDisplayTitle(conversation)
    const to = conversationPath(conversation)
    return {
      contextAction: {
        disabled: bulkRead.isPending || !conversation.unreadCount,
        icon: 'check',
        id: 'mark-all-read',
        label: inbox('markAllRead'),
        onPress: () => bulkRead.markAllRead({ kind: 'messages', channelIds: [channelId], threadId: conversation.id }),
      },
      id: `conversation:${conversation.id}`,
      kind: 'row',
      label: title,
      // An empty box, so every title starts where "New conversation" does.
      // No run dot: in this menu a green dot is the agent's own "its local
      // model is online", and a conversation must not wear it.
      leading: <span />,
      onSelect: () => openFromMenu(to, menuReturnState()),
      prewarm: to,
      selection: conversation.id === activeThreadId ? 'current' : undefined,
      testId: 'agent-session-sidebar-row',
      title: `${title} · ${conversationRoomLabel(conversation.channel)}`,
      unread: conversation.unreadCount,
    }
  }

  // Counted over the rows listed so far: more may sit behind Load more.
  const folded = (rows: AgentConversationSummary[]) => ({
    label: list.hasMore ? t('list.loadedSoFar', { value: rows.length }) : String(rows.length),
    text: `${rows.length}${list.hasMore ? '+' : ''}`,
  })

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

  if (list.query.isPending) return children({ items: fixedItems, label: t('list.loading'), status: 'loading' })
  if (list.query.isLoadingError) return children({
    items: fixedItems, message: t('list.loadFailed'), onRetry: () => void list.query.refetch(),
    retryLabel: t('list.tryAgain'), status: 'error',
  })

  const items: SidebarMenuItem[] = [
    ...fixedItems,
    ...(nothingYet && list.loaded === 0 ? [{
      id: 'empty',
      kind: 'note' as const,
      text: t('list.empty'),
      tone: 'quiet' as const,
    }] : []),
    ...(list.query.isError && !nothingYet ? [{
      action: { label: t('list.tryAgain'), onPress: () => void list.query.refetch() },
      id: 'load-failed',
      kind: 'note' as const,
      text: t('list.loadFailed'),
      tone: 'error' as const,
    }] : []),
    ...list.others.map(row),
    ...(list.tickets.length > 0 ? [{
      children: { items: list.tickets.map(row), status: 'ready' as const },
      count: folded(list.tickets),
      id: `fold:tickets:${agentId}`,
      kind: 'fold' as const,
      label: t('list.tickets'),
      startsOpen: list.ticketsOnScreen,
      testId: 'agent-conversation-tickets',
    }] : []),
    ...(list.documents.length > 0 ? [{
      children: { items: list.documents.map(row), status: 'ready' as const },
      count: folded(list.documents),
      id: `fold:documents:${agentId}`,
      kind: 'fold' as const,
      label: t('list.documents'),
      startsOpen: list.documentsOnScreen,
      testId: 'agent-conversation-documents',
    }] : []),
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
