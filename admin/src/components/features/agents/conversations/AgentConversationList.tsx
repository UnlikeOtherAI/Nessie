import {
  ConversationAccessories, ConversationSummaryBindings, type ConversationSummaryModel,
} from '../../../../lib/interface/catalogue.generated'
import { ScreenSlots } from '../../../shared/interface/ScreenSlots'
import { RowTitle, RowPreview } from '../../../shared/interface/RowParts'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useSectionFeatures } from '../../../../providers/useSectionFeatures'
import { agentMessageDisplayText } from '../../../../i18n/agent-failure-notice'
import { useState, type ComponentPropsWithoutRef } from 'react'

import { useTranslation } from 'react-i18next'
import type { AgentCommunicationSummary, AgentConversationRecord } from '@nessie/schemas'

import { RAIL_POLL_MS, WATCHING_POLL_MS } from '../../../../facades/browser-cloud/hooks'
import { conversationPath } from '../../../../lib/conversation-path'
import { prewarmRowHandlers, usePrewarm } from '../../../../navigation/prewarm'
import { useBulkRead } from '../../../../facades/threads/bulk-read'
import { useContextAction } from '../../../overlays/useContextAction'
import { Icon } from '../../../primitives/icons'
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
import { communicationPath, useAgentCommunications } from '../../../../facades/agents/communications'
import { useAgentConversationRows } from '../../../../facades/agents/conversations/useAgentConversationRows'

/**
 * Each presentation's row id. The column's are its own: an agent DM can show
 * the column and a saved-link rail column at once, and a count of either must
 * not include the other.
 */
const ROW_TEST_IDS = {
  column: 'agent-conversation-column-row',
  panel: 'agent-conversation-row',
} as const

/** Each presentation's fold toggle (Tickets, Documents). */
const FOLD_CLASSES = {
  column: 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[color:var(--tx3)] hover:bg-[color:var(--conversations-row-hover)]',
  panel: 'flex min-h-11 w-full items-center gap-2 border-b border-[color:var(--sep)] px-3 text-left text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)]',
} as const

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
 * A ticket's work threads fold under **Tickets**, after the agent's other
 * conversations (docs/standards/ticket-work.md → "The work thread"): an agent
 * that works twenty tickets would otherwise bury the conversations people
 * started with it. A document trigger's review threads fold the same way
 * under **Documents** (docs/standards/document-triggers.md → "Where a change
 * lands"). A fold opens by itself when the one on screen is in it.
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
}: AgentConversationListProps) => {
  const { t, i18n } = useTranslation('agentConversations')
  const { t: inbox } = useTranslation('inbox')
  const bulkRead = useBulkRead()
  const navigate = useOpenRoute()
  const prewarm = usePrewarm()
  const {
    conversations,
    documents: documentRows,
    documentsOnScreen,
    others: otherRows,
    query,
    searching,
    tickets: ticketRows,
    ticketsOnScreen,
  } = useAgentConversationRows({
    activeThreadId, agentId, hideEmptyRooms, pageSize, refetchInterval, roomId, search,
  })
  const [ticketsOpen, setTicketsOpen] = useState<boolean | null>(null)
  const [documentsOpen, setDocumentsOpen] = useState<boolean | null>(null)

  // An exchange between agents opens in Admin, so only those who have Admin are asked for it.
  const listsExchanges = useSectionFeatures().enabled('admin') && roomId === null
  const communications = useAgentCommunications(agentId, { enabled: listsExchanges, pageSize, search })
  const exchangeRows = listsExchanges ? communications.items : []
  const exchangesPending = listsExchanges && communications.isPending
  const exchangesFailed = listsExchanges && communications.isError

  if (query.isPending || exchangesPending) {
    return <Skeleton className="p-3" count={3} variant="list" />
  }

  if (query.isError || exchangesFailed) {
    return (
      <div className="p-3">
        <Notice role="alert" size="sm" tone="danger">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('list.loadFailed')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => { void query.refetch(); void communications.refetch() }}
              type="button"
            >
              {t('list.tryAgain')}
            </button>
          </div>
        </Notice>
      </div>
    )
  }

  if (conversations.length === 0 && exchangeRows.length === 0
    && !query.hasNextPage && !(roomId === null && communications.hasNextPage)) {
    return (
      <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">
        {searching ? t('list.noMatches') : t('list.empty')}
      </p>
    )
  }

  const renderRow = (conversation: AgentConversationRecord) => {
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
            <span
              className={[
                'min-w-0 flex-1 truncate text-[color:var(--tx)]',
                conversation.unreadCount > 0 ? 'font-semibold' : '',
              ].filter(Boolean).join(' ')}
            >
              <RowTitle value={model[ConversationSummaryBindings.rowTitle]} />
            </span>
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

  const renderExchange = (exchange: AgentCommunicationSummary) => {
    const to = communicationPath(agentId ?? '', exchange.id)
    const elsewhere = showAllRooms || (activeChannelId !== null && exchange.channel.id !== activeChannelId)
    const correspondents = new Intl.ListFormat(i18n.language, { style: 'short', type: 'conjunction' }).format(
      exchange.participants.filter((participant) => participant.id !== agentId).map((participant) => participant.name),
    )
    return (
      <div key={exchange.id} role="listitem">
        <button
          className={presentation === 'column'
            ? 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[color:var(--conversations-row-hover)]'
            : 'flex w-full items-start gap-2 border-b border-[color:var(--sep)] px-3 py-2 text-left hover:bg-[color:var(--main-hover)]'}
          data-testid="agent-communication-row"
          onClick={() => void navigate(to)}
          type="button"
          {...prewarmRowHandlers(prewarm, to)}
        >
          {presentation === 'panel' ? <span aria-hidden className="w-6 flex-shrink-0" /> : null}
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-[color:var(--tx)]">
              {correspondents ? <><span className="font-medium">{correspondents}</span>{' · '}</> : null}
              {exchange.title}
            </span>
            {presentation === 'panel' ? (
              <span className="block truncate text-xs text-[color:var(--tx2)]">{agentMessageDisplayText({
                content: exchange.lastMessagePreview,
                ...(exchange.lastMessageNotice
                  ? { metadata: { agentPresentationNotice: exchange.lastMessageNotice } } : {}),
              })}</span>
            ) : null}
          </span>
          {elsewhere ? (
            <span className="max-w-24 truncate text-xs text-[color:var(--tx3)]">{exchange.channel.label}</span>
          ) : null}
        </button>
      </div>
    )
  }
  const ordinary = [
    ...otherRows.map((row) => ({ at: row.lastActivityAt, id: row.id, render: () => renderRow(row) })),
    ...exchangeRows.map((row) => ({ at: row.lastActivityAt, id: row.id, render: () => renderExchange(row) })),
  ].sort((left, right) => (right.at ?? '').localeCompare(left.at ?? '') || left.id.localeCompare(right.id))

  // Ticket work threads fold under Tickets, document review threads under
  // Documents; everything else lists as before.
  const fold = (input: {
    label: string
    open: boolean
    rows: AgentConversationRecord[]
    setOpen: (open: boolean) => void
    testId: string
  }) => (input.rows.length > 0 ? (
    <div className="flex flex-col" data-testid={input.testId}>
      <button
        aria-expanded={input.open}
        className={FOLD_CLASSES[presentation]}
        onClick={() => input.setOpen(!input.open)}
        type="button"
      >
        <Icon name={input.open ? 'chevronDown' : 'chevronRight'} size="xs" />
        {/* Sized here: `button { font: inherit }` outranks a size on the button. */}
        <span className={presentation === 'column' ? 'flex-1 text-xs' : 'flex-1'}>{input.label}</span>
        {/* Counted over the rows loaded so far: more may sit behind "Show older". */}
        <span
          className="font-normal normal-case tracking-normal"
          title={query.hasNextPage
            ? t('list.loadedSoFar', { value: input.rows.length }) : undefined}
        >
          {input.rows.length}{query.hasNextPage ? '+' : ''}
        </span>
      </button>
      {input.open ? (
        <div className="flex flex-col" role="list">
          {input.rows.map(renderRow)}
        </div>
      ) : null}
    </div>
  ) : null)

  return (
    <div className="flex select-none flex-col">
      <div className="flex flex-col" role="list">
        {ordinary.map((row) => row.render())}
      </div>
      {/* A search opens both folds: a match nobody can see is not a match. */}
      {fold({
        label: t('list.tickets'),
        open: ticketsOpen ?? (searching || ticketsOnScreen),
        rows: ticketRows,
        setOpen: setTicketsOpen,
        testId: 'agent-conversation-tickets',
      })}
      {fold({
        label: t('list.documents'),
        open: documentsOpen ?? (searching || documentsOnScreen),
        rows: documentRows,
        setOpen: setDocumentsOpen,
        testId: 'agent-conversation-documents',
      })}
      {query.hasNextPage || (roomId === null && communications.hasNextPage) ? (
        // The column's pager is one more quiet row, muted like a chat app's
        // "Show more"; it takes its type from the list around it, since the
        // admin's `button { font: inherit }` outranks a size on the button.
        <div className={presentation === 'column' ? '' : 'p-3'}>
          <button
            className={presentation === 'column'
              ? 'flex w-full rounded-lg px-2 py-1.5 text-left text-[color:var(--tx2)] hover:bg-[color:var(--conversations-row-hover)] hover:text-[color:var(--tx)] disabled:text-[color:var(--tx3)]'
              : 'admin-button admin-button-secondary admin-button-compact'}
            data-testid="agent-conversation-list-more"
            disabled={query.isFetchingNextPage || communications.isFetchingNextPage}
            onClick={() => {
              if (query.hasNextPage) void query.fetchNextPage()
              if (roomId === null && communications.hasNextPage) void communications.fetchNextPage()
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
