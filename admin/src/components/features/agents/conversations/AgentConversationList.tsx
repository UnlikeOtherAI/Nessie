import {
  ConversationAccessories, ConversationSummaryBindings, type ConversationSummaryModel,
} from '../../../../lib/interface/catalogue.generated'
import { ScreenSlots } from '../../../shared/interface/ScreenSlots'
import { RowTitle, RowPreview } from '../../../shared/interface/RowParts'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useSectionFeatures } from '../../../../providers/useSectionFeatures'
import { useState, type ComponentPropsWithoutRef } from 'react'

import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord } from '@nessie/schemas'

import { RAIL_POLL_MS, WATCHING_POLL_MS } from '../../../../facades/browser-cloud/hooks'
import { conversationPath } from '../../../../lib/conversation-path'
import { prewarmRowHandlers, usePrewarm } from '../../../../navigation/prewarm'
import { useBulkRead } from '../../../../facades/threads/bulk-read'
import { useContextAction } from '../../../overlays/useContextAction'
import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Skeleton } from '../../../primitives/Skeleton'
import { UnreadBadge } from '../../../primitives/UnreadBadge'
import {
  conversationRoomLabel,
  conversationDisplayTitle,
  formatConversationTime,
} from '../../../../facades/agents/conversations/conversation-presentation'
import { conversationBodyLine, conversationListCadence } from './conversation-status'
import { useAgentCommunications } from '../../../../facades/agents/communications'
import {
  useAgentConversationRows, type ConversationListShape, type WorkFold, type WorkFoldKind,
} from '../../../../facades/agents/conversations/useAgentConversationRows'
import { conversationListLayout } from '../../../../facades/agents/conversations/conversation-list-state'
import { AgentCommunicationRow } from './AgentCommunicationRow'
import { ConversationHalfNote } from './ConversationHalfNote'
import {
  AgentOngoingConversations, COLUMN_HEADING_CLASS, COLUMN_MORE_CLASS,
} from './AgentOngoingConversations'

/**
 * Each presentation's row id. The column's are its own: an agent DM can show
 * the column and a saved-link rail column at once, and a count of either must
 * not include the other.
 */
const ROW_TEST_IDS = {
  column: 'agent-conversation-column-row',
  panel: 'agent-conversation-row',
} as const

/** The fold toggle (Tickets, Documents, Events) on the Activity page and the rail's panel. */
const FOLD_CLASS = 'flex min-h-11 w-full items-center gap-2 border-b border-[color:var(--sep)] px-3 text-left text-xs '
  + 'font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)]'

/** How often an open list asks again: closely only while a listed row is running. */
export const openListCadence = (conversations: readonly { activeRun: unknown }[]): number =>
  conversationListCadence({ conversations, railPollMs: RAIL_POLL_MS, watchingPollMs: WATCHING_POLL_MS })

type AgentConversationListProps = {
  agentId: string | undefined
  /**
   * The conversation on screen. Its row is `aria-current` and takes the
   * selected background; absent on the agent page, where no thread is open.
   * One nothing has been said in yet is listed only here, as the first row,
   * for as long as the reader stands in it.
   */
  activeThreadId?: string | null
  /**
   * The room on screen. A row from anywhere else carries a chip saying where
   * it goes — a list is only honest about "switch between them" if a row that
   * leaves the room admits it.
   */
  activeChannelId?: string | null
  /**
   * The conversation to point the eye at, and which press asked for it.
   *
   * The panel sets it when the server hands back an empty conversation instead
   * of opening another (`startAgentConversation` → `reused`): that row blinks
   * so the notice above the list has something to be about. `press` is what
   * makes a second press blink again — it re-keys the row, and a CSS animation
   * only plays when the element it is on is new.
   */
  flash?: { conversationId: string; press: number } | null
  /** How often the list refreshes while it is visible; the caller decides. */
  refetchInterval?: number | ((conversations: AgentConversationRecord[]) => number)
  /** Selected after the navigation — the panel focuses its composer with it. */
  onSelect?: (conversation: AgentConversationRecord) => void
  /**
   * `panel` for the rail's column and the agent page, `column` for an agent
   * DM's own column and its Conversations section: titles alone as quiet
   * rounded rows with no rule between them, paged by a quiet "Show more" row.
   */
  presentation?: 'column' | 'panel'
  /** A reading surface omits bound General rooms until someone has spoken. */
  hideEmptyRooms?: boolean
  /** A history with no current room names each destination room. */
  showAllRooms?: boolean
  /** Explicitly narrow to one room; the DM sidebar asks for this. */
  roomId?: string | null
  /** Within `roomId`: what the reader typed into its search; the server narrows by it. */
  search?: string
  /** Within `roomId`: rows per page, when the caller pages in steps of its own. */
  pageSize?: number
  /**
   * Which list this is (`ConversationListShape`): an agent DM's own, with
   * Ongoing above its chats; every conversation, with workspace folds; or one
   * project's ticket work. Absent, every conversation.
   */
  shape?: ConversationListShape
}

const ConversationRowButton = ({
  action, menuLabel, onPointerDown, ...button
}: ComponentPropsWithoutRef<'button'> & {
  action: Parameters<typeof useContextAction>[1]
  menuLabel: string
}) => {
  const context = useContextAction(menuLabel, action)
  return (
    <>
      <button
        {...button}
        {...context.gestures}
        onPointerDown={(event) => {
          context.gestures?.onPointerDown?.(event)
          onPointerDown?.(event)
        }}
        type="button"
      />
      {context.menu}
    </>
  )
}

/**
 * Every conversation an agent is in that the reader may see — or, with
 * `roomId`, one room's.
 *
 * One component in the chat column, the agent page and an agent DM's own
 * column (`AgentConversationBrowser`). In Tree the Channels menu lists the DM's
 * own conversations as rows of its own (`SidebarConversationsBranch`); what is
 * listed and in what order is one hook's for both (`useAgentConversationRows`).
 *
 * Rows are buttons rather than links because the row is a switch between
 * conversations rather than a document to open in a new tab; the destination
 * is one function (`conversationPath`) so nothing hand-builds it.
 *
 * In an agent DM's own list (`shape: dm`) the conversations a source
 * reports into stand above the chats as **Ongoing**, five then "Show more",
 * and the chats page on their own below. Across every room (`shape: all`, the
 * agent's Activity page) a ticket's work threads fold under **Tickets**, a
 * document trigger's review threads under **Documents** and event subjects
 * under **Events**, each read, filtered and paged by the server; a fold opens
 * by itself when the one on screen is in it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2, Doors).
 */
export const AgentConversationList = ({
  activeChannelId = null,
  activeThreadId = null,
  agentId,
  flash = null,
  hideEmptyRooms = false,
  showAllRooms = false,
  onSelect,
  pageSize,
  presentation = 'panel',
  refetchInterval,
  roomId = null,
  search = '',
  shape,
}: AgentConversationListProps) => {
  const { t } = useTranslation('agentConversations')
  const { t: inbox } = useTranslation('inbox')
  const bulkRead = useBulkRead()
  const navigate = useOpenRoute()
  const prewarm = usePrewarm()
  const {
    conversations,
    folds,
    ongoing,
    query,
    searching,
  } = useAgentConversationRows({
    activeThreadId, agentId, hideEmptyRooms, pageSize, refetchInterval, roomId, search, ...(shape ? { shape } : {}),
  })
  const [foldOpen, setFoldOpen] = useState<Partial<Record<WorkFoldKind, boolean>>>({})
  const ticketsOnly = shape?.kind === 'tickets'

  // Exchanges with other agents are conversations too; one project's ticket work is not.
  const withExchanges = useSectionFeatures().enabled('admin') && roomId === null && !ticketsOnly
  const communications = useAgentCommunications(agentId, {
    enabled: withExchanges, pageSize, search,
  })
  const exchangeRows = withExchanges ? communications.items : []
  // Each part is its own query — chats, exchanges and the Activity page's
  // folds (`conversationListLayout`). An agent DM's Ongoing, chats and
  // exchanges stand on their own, as in Tree: one loading or failed keeps a
  // loading row or its own retry note, and the others are drawn. There a part
  // fails only with no answer yet; a refetch error keeps its last page.
  const layout = conversationListLayout({
    ongoing: ongoing ? { isPending: ongoing.query.isPending, isError: ongoing.query.isLoadingError,
      hasNextPage: ongoing.query.hasNextPage, rowCount: ongoing.rows.length } : null,
    chats: { isPending: query.isPending, isError: ongoing ? query.isLoadingError : query.isError,
      hasNextPage: query.hasNextPage, rowCount: conversations.length },
    exchanges: withExchanges ? { isPending: communications.isPending,
      isError: ongoing ? communications.isLoadingError : communications.isError,
      hasNextPage: communications.hasNextPage, rowCount: exchangeRows.length } : null,
    folds: folds.map((fold) => ({ isPending: fold.query.isPending, isError: fold.query.isError,
      hasNextPage: fold.query.hasNextPage, rowCount: fold.rows.length })),
  })
  const { state } = layout
  const retryChats = () => {
    void query.refetch()
    if (withExchanges) void communications.refetch()
  }

  if (state === 'pending') {
    return <Skeleton className="p-3" count={3} variant="list" />
  }

  if (state === 'error') {
    return (
      <div className="p-3">
        <Notice role="alert" size="sm" tone="danger">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('list.loadFailed')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => {
                retryChats()
                if (ongoing) void ongoing.query.refetch()
                for (const fold of folds) void fold.query.refetch()
              }}
              type="button"
            >
              {t('list.tryAgain')}
            </button>
          </div>
        </Notice>
      </div>
    )
  }

  if (state === 'empty') {
    return (
      <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">
        {searching ? t('list.noMatches') : ticketsOnly ? t('list.noTicketWork') : t('list.empty')}
      </p>
    )
  }

  // `leading` is an Ongoing row's mark: what reports into it.
  const renderRow = (
    conversation: AgentConversationRecord, leading: { icon: IconName; label: string } | null = null,
  ) => {
    const current = conversation.id === activeThreadId
    // The press that asked for this row's blink, or null: it is the key
    // suffix as much as the flag, so pressing twice plays it twice.
    const blink = flash && flash.conversationId === conversation.id ? flash.press : null
    const elsewhere =
      showAllRooms || (activeChannelId !== null && conversation.channel.id !== activeChannelId)
    const model: ConversationSummaryModel = {
      title: conversationDisplayTitle(conversation),
      preview: conversationBodyLine(conversation, t('body.noMessagesYet')),
      unreadCount: conversation.unreadCount,
    }
    const badge = <ScreenSlots layout={ConversationAccessories}>{{
      UnreadBadge: <UnreadBadge value={model[ConversationSummaryBindings.unreadBadge]} />,
    }}</ScreenSlots>
    const age = formatConversationTime(conversation.lastActivityAt)
    const to = conversationPath(conversation)
    const key = blink === null ? conversation.id : `${conversation.id}:${blink}`
    const open = () => {
      void navigate(to)
      onSelect?.(conversation)
    }
    const menuLabel = conversationDisplayTitle(conversation)
    const action = {
      disabled: bulkRead.isPending || !conversation.unreadCount,
      icon: 'check' as const,
      id: 'mark-all-read',
      label: inbox('markAllRead'),
      onPress: () => bulkRead.markAllRead({
        kind: 'messages', channelIds: [conversation.channel.id], threadId: conversation.id,
      }),
    }
    if (presentation === 'column') {
      // A chat app's history row: the title alone, the unread count after it,
      // and no rule between rows — the fill is the selection.
      return (
        <div key={key} role="listitem">
          <ConversationRowButton
            action={action}
            aria-current={current ? 'true' : undefined}
            className={[
              'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left',
              current
                ? 'bg-[color:var(--conversations-row-active)]'
                : 'hover:bg-[color:var(--conversations-row-hover)] focus-visible:bg-[color:var(--conversations-row-hover)]',
              blink === null ? '' : 'admin-attention-pulse',
            ].filter(Boolean).join(' ')}
            data-testid={ROW_TEST_IDS.column}
            menuLabel={menuLabel}
            onClick={open}
            {...prewarmRowHandlers(prewarm, to)}
          >
            {leading ? (
              <Icon className="text-[color:var(--tx2)]" name={leading.icon} size="sm" title={leading.label} />
            ) : null}
            <span
              className={[
                'min-w-0 flex-1 truncate text-[color:var(--tx)]',
                conversation.unreadCount > 0 ? 'font-semibold' : '',
              ].filter(Boolean).join(' ')}
            >
              <RowTitle value={model[ConversationSummaryBindings.rowTitle]} />
            </span>
            {/* Ongoing rows often share a label ("Scheduled updates"); when each last spoke tells them apart. */}
            {leading && age ? (
              <span className="shrink-0 text-xs text-[color:var(--tx3)]" data-testid="agent-conversation-ongoing-age">
                {age}
              </span>
            ) : null}
            {elsewhere ? (
              <span className="max-w-24 truncate text-xs text-[color:var(--tx3)]">
                {conversationRoomLabel(conversation.channel)}
              </span>
            ) : null}
            {badge}
          </ConversationRowButton>
        </div>
      )
    }
    return (
      <div key={key} role="listitem">
        <ConversationRowButton
          action={action}
          aria-current={current ? 'true' : undefined}
          className={[
            'flex w-full items-start gap-2 px-3 py-2 text-left transition-colors border-b border-[color:var(--sep)]',
            current
              ? 'bg-[color:var(--main-hover)]'
              : 'hover:bg-[color:var(--main-hover)] focus-visible:bg-[color:var(--main-hover)]',
            blink === null ? '' : 'admin-attention-pulse',
          ].filter(Boolean).join(' ')}
          data-testid={ROW_TEST_IDS[presentation]}
          menuLabel={menuLabel}
          onClick={open}
          {...prewarmRowHandlers(prewarm, to)}
        >
          {/*
            The reserved gutter: an unread count or nothing, so every title
            in the list starts at the same x. No run dot — a green dot is
            the agent's "its local model is online", never a conversation's.
          */}
          <span className="flex w-6 flex-shrink-0 justify-center pt-1.5">
            {badge}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold text-[color:var(--tx)]">
              <RowTitle value={model[ConversationSummaryBindings.rowTitle]} />
            </span>
            <span className="truncate text-xs text-[color:var(--tx2)]">
              <RowPreview value={model[ConversationSummaryBindings.rowPreview]} />
            </span>
          </span>
          <span className="flex flex-shrink-0 flex-col items-end gap-1 pt-0.5">
            {age ? (
              <span className="text-[11px] text-[color:var(--tx3)]">{age}</span>
            ) : null}
            {elsewhere ? (
              <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
                {conversationRoomLabel(conversation.channel)}
              </Pill>
            ) : null}
          </span>
        </ConversationRowButton>
      </div>
    )
  }

  // A part's rows join the list once its read has answered.
  const ordinary = [
    ...(layout.chats === 'rows' ? conversations : [])
      .map((row) => ({ at: row.lastActivityAt, id: row.id, render: () => renderRow(row) })),
    ...(layout.exchanges === 'rows' ? exchangeRows : [])
      .map((row) => ({ at: row.lastActivityAt, id: row.id, render: () => (
      <AgentCommunicationRow agentId={agentId} key={row.id} exchange={row} presentation={presentation}
        elsewhere={showAllRooms || (activeChannelId !== null && row.channel.id !== activeChannelId)} />
    ) })),
  ].sort((left, right) => (right.at ?? '').localeCompare(left.at ?? '') || left.id.localeCompare(right.id))

  // On the Activity page ticket work threads fold under Tickets, document
  // review threads under Documents, event subject threads under Events. Each
  // fold counts and pages from its own query.
  const renderFold = (fold: WorkFold) => {
    const more = fold.query.hasNextPage
    // A search opens every fold: a match nobody can see is not a match.
    const open = foldOpen[fold.kind] ?? (searching || fold.onScreen)
    if (fold.rows.length === 0) return null
    return (
      <div className="flex flex-col" data-testid={`agent-conversation-${fold.kind}s`} key={fold.kind}>
        <button
          aria-expanded={open}
          className={FOLD_CLASS}
          onClick={() => setFoldOpen((current) => ({ ...current, [fold.kind]: !open }))}
          type="button"
        >
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size="xs" />
          <span className="flex-1">{t(`list.${fold.kind}s`)}</span>
          {/* Counted over the rows loaded so far: more may sit behind "Show more". */}
          <span
            className="font-normal normal-case tracking-normal"
            title={more ? t('list.loadedSoFar', { value: fold.rows.length }) : undefined}
          >
            {fold.rows.length}{more ? '+' : ''}
          </span>
        </button>
        {open ? (
          <div className="flex flex-col" role="list">
            {fold.rows.map((row) => renderRow(row))}
          </div>
        ) : null}
        {open && more ? (
          <div className="p-3">
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              data-testid={`agent-conversation-${fold.kind}s-more`}
              disabled={fold.query.isFetchingNextPage}
              onClick={() => { void fold.query.fetchNextPage() }}
              type="button"
            >
              {fold.query.isFetchingNextPage ? t('list.loading') : t('list.showMore')}
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  const chatsMore = (layout.chats === 'rows' && query.hasNextPage)
    || (withExchanges && layout.exchanges === 'rows' && communications.hasNextPage)
  const ongoingShown = ongoing !== null && layout.ongoing === 'rows' && ongoing.rows.length > 0
  return (
    <div className="flex select-none flex-col">
      {ongoing && layout.ongoing === 'rows' ? (
        <AgentOngoingConversations activeThreadId={activeThreadId} ongoing={ongoing} renderRow={renderRow} />
      ) : null}
      {ongoing && layout.ongoing !== 'rows' ? (
        <ConversationHalfNote onRetry={() => void ongoing.query.refetch()} slot={layout.ongoing}
          testId="agent-conversation-ongoing-note" />
      ) : null}
      {/* Under Ongoing the chats are named too, so neither reads as part of the other. */}
      {ongoingShown && (layout.note || ordinary.length > 0 || chatsMore) ? (
        <p aria-hidden className={COLUMN_HEADING_CLASS}>{t('list.chats')}</p>
      ) : null}
      {/* A list only when it has rows: an empty one is still announced as "Chats", with nothing in it. */}
      {ordinary.length > 0 ? (
        <div aria-label={ongoingShown ? t('list.chats') : undefined} className="flex flex-col" role="list">
          {ordinary.map((row) => row.render())}
        </div>
      ) : null}
      {/* Under the chat rows: the chats' own note, else the exchanges' while that read has nothing to show. */}
      {layout.note ? (
        <ConversationHalfNote onRetry={retryChats} slot={layout.note} testId="agent-conversation-chats-note" />
      ) : null}
      {folds.map(renderFold)}
      {chatsMore ? (
        // The column's pager is one more quiet row, muted like a chat app's
        // "Show more"; it takes its type from the list around it, since the
        // admin's `button { font: inherit }` outranks a size on the button.
        <div className={presentation === 'column' ? '' : 'p-3'}>
          <button
            className={presentation === 'column'
              ? COLUMN_MORE_CLASS
              : 'admin-button admin-button-secondary admin-button-compact'}
            data-testid="agent-conversation-list-more"
            disabled={query.isFetchingNextPage || communications.isFetchingNextPage}
            onClick={() => {
              if (query.hasNextPage) void query.fetchNextPage()
              if (withExchanges && communications.hasNextPage) void communications.fetchNextPage()
            }}
            type="button"
          >
            {query.isFetchingNextPage || communications.isFetchingNextPage
              ? t('list.loading')
              : presentation === 'column' || roomId === null ? t('list.showMore') : t('list.showOlder')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
