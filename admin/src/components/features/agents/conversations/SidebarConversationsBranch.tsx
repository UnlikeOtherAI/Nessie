import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord } from '@nessie/schemas'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useStartAgentConversation } from '../../../../facades/agents/hooks'
import { parseThreadIdFromPath } from '../../../../lib/channel-route'
import type {
  SidebarBranchAdapter,
  SidebarMenuItem,
  SidebarMenuRow,
} from '../../../shared/sidebar-menu'
import { conversationPath } from './AgentConversationList'
import { focusComposerState } from './conversation-intent'
import { conversationDisplayTitle, conversationRoomLabel } from './conversation-presentation'
import { useAgentConversationRows } from './useAgentConversationRows'

/** How many of a DM's conversations the menu shows; the rest are on its home. */
export const SIDEBAR_CONVERSATION_LIMIT = 5

export type SidebarConversationsParams = {
  agentId: string
  agentName: string
  channelId: string
  /** The DM is the room on screen, so a conversation in it may be the one open. */
  selected: boolean
}

/**
 * An agent DM's newest conversations, as the rows under its row in the
 * Channels menu: the same list as the DM's home, narrowed to the DM itself and
 * cut at five, with the rest one "Show more" away on that home.
 *
 * Until the DM holds a conversation the list is "New conversation" alone, and
 * that row leads to the DM's home rather than opening an empty thread: the
 * home is where a first conversation starts, with its suggestions to start
 * from. Standing on the home already, the press goes nowhere.
 *
 * It is mounted while the row is open, so the list is asked for when the
 * reader opens it and not before.
 */
export const SidebarConversationsBranch: SidebarBranchAdapter<SidebarConversationsParams> = ({
  children,
  params: { agentId, agentName, channelId, selected },
}) => {
  const { t } = useTranslation('agentConversations')
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const start = useStartAgentConversation()
  const [error, setError] = useState<string | null>(null)
  const home = `/channels/${encodeURIComponent(channelId)}`
  const activeThreadId = selected ? parseThreadIdFromPath(pathname) ?? null : null
  const list = useAgentConversationRows({
    activeThreadId,
    agentId,
    preview: { limit: SIDEBAR_CONVERSATION_LIMIT, moreHref: home },
    roomId: channelId,
    search: '',
  })
  // Only a settled, empty answer counts: while it is unknown, or if it failed,
  // the row starts a conversation as it always has.
  const nothingYet = list.query.isSuccess && list.query.data.length === 0

  const startConversation = async () => {
    if (start.isPending) return
    setError(null)
    if (nothingYet) {
      if (pathname !== home) void navigate(home)
      return
    }
    try {
      const result = await start.mutateAsync({ agentId, channelId })
      void navigate(conversationPath(result.conversation), { state: focusComposerState() })
    } catch (cause) {
      setError(formErrorMessage(cause, t('sidebar.startFailed')))
    }
  }

  const row = (conversation: AgentConversationRecord): SidebarMenuRow => {
    const title = conversationDisplayTitle(conversation)
    const to = conversationPath(conversation)
    return {
      id: `conversation:${conversation.id}`,
      kind: 'row',
      label: title,
      // The box every title starts after: a run's dot, or nothing.
      leading: conversation.activeRun === null ? <span /> : (
        <>
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[color:var(--success)]" />
          <span className="sr-only">{t('list.runningNow')}</span>
        </>
      ),
      onSelect: () => void navigate(to),
      prewarm: to,
      selection: conversation.id === activeThreadId ? 'current' : undefined,
      testId: 'agent-session-sidebar-row',
      title: `${title} · ${conversationRoomLabel(conversation.channel)}`,
      unread: conversation.unreadCount,
    }
  }

  // Counted over the rows loaded so far: more may sit behind "Show more".
  const folded = (rows: AgentConversationRecord[]) => ({
    label: list.hasMore ? t('list.loadedSoFar', { value: rows.length }) : String(rows.length),
    text: `${rows.length}${list.hasMore ? '+' : ''}`,
  })

  const items: SidebarMenuItem[] = [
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
    ...(list.query.isError ? [{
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
      ? { more: { label: t('list.showMore'), testId: 'agent-conversation-show-more', to: home } }
      : {}),
    status: 'ready',
  })
}
