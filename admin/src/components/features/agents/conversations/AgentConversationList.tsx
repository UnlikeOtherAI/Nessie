import { useState } from 'react'
import { faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord } from '@nessie/schemas'

import { useAgentConversations } from '../../../../facades/agents/hooks'
import { useConversation } from '../../../../facades/threads/conversation'
import { RAIL_POLL_MS, WATCHING_POLL_MS } from '../../../../facades/browser-cloud/hooks'
import { prewarmRowHandlers, usePrewarm } from '../../../../navigation/prewarm'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Skeleton } from '../../../primitives/Skeleton'
import { UnreadBadge } from '../../../primitives/UnreadBadge'
import {
  conversationRoomLabel,
  conversationDisplayTitle,
  formatConversationTime,
} from './conversation-presentation'
import { conversationBodyLine, conversationListCadence } from './conversation-status'
import { unlistedStandingConversation } from './standing-conversation'

/**
 * Each presentation's row id. The column's are its own: an agent DM can show
 * the column and a saved-link rail column at once, and a count of either must
 * not include the other.
 */
const ROW_TEST_IDS = {
  column: 'agent-conversation-column-row',
  panel: 'agent-conversation-row',
  sidebar: 'agent-session-sidebar-row',
} as const

/** Each presentation's fold toggle (Tickets, Documents). */
const FOLD_CLASSES = {
  column: 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[color:var(--tx3)] hover:bg-[color:var(--conversations-row-hover)]',
  panel: 'flex min-h-11 w-full items-center gap-2 border-b border-[color:var(--sep)] px-3 text-left text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)]',
  sidebar: 'admin-sb-item sidebar-child group text-xs text-[color:var(--tx3)]',
} as const

/** How often an open list asks again: closely only while a listed row is running. */
export const openListCadence = (conversations: readonly { activeRun: unknown }[]): number =>
  conversationListCadence({ conversations, railPollMs: RAIL_POLL_MS, watchingPollMs: WATCHING_POLL_MS })

/** Where a conversation lives — one spelling of the route, for every caller. */
export const conversationPath = (conversation: AgentConversationRecord): string =>
  `/channels/${encodeURIComponent(conversation.channel.id)}`
  + `/threads/${encodeURIComponent(conversation.id)}`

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
   * `panel` for the rail's column and the agent page, `sidebar` for the
   * channel tree's compact children, `column` for an agent DM's own column and
   * its Conversations section: titles alone as quiet rounded rows with no rule
   * between them, paged by a quiet "Show more" row.
   */
  presentation?: 'column' | 'panel' | 'sidebar'
  /**
   * List one room's conversations only — an agent DM's own. The rooms the
   * agent merely works in are not conversations in the DM, so the DM's sidebar
   * entry and its own column ask for this; absent, every room is listed.
   */
  roomId?: string | null
  /**
   * The newest `limit` rows and, when there are more, a "Show more" row that
   * goes to `moreHref` instead of paging in place: the sidebar's shape, where
   * the full list is the agent's DM.
   */
  preview?: { limit: number; moreHref: string } | null
  /** Within `roomId`: what the reader typed into its search; the server narrows by it. */
  search?: string
  /** Within `roomId`: rows per page, when the caller pages in steps of its own. */
  pageSize?: number
}

/**
 * Every conversation an agent is in that the reader may see — or, with
 * `roomId`, one room's.
 *
 * One component in the chat column, the agent page, an agent DM's own column
 * (`AgentConversationBrowser`) and the Channels sidebar. The sidebar uses
 * compact tree rows and lists only the DM's own newest five (`preview`), with
 * the rest in the DM's column; order and access scope stay shared.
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
  onSelect,
  pageSize,
  presentation = 'panel',
  preview = null,
  refetchInterval,
  roomId = null,
  search = '',
}: AgentConversationListProps) => {
  const { t } = useTranslation('agentConversations')
  const navigate = useNavigate()
  const prewarm = usePrewarm()
  const query = useAgentConversations(agentId, {
    ...(refetchInterval === undefined ? {} : { refetchInterval }),
    room: roomId
      ? { channelId: roomId, pageSize: preview?.limit ?? pageSize ?? null, search }
      : null,
  })
  const searching = search.trim().length > 0
  const compact = presentation === 'sidebar'
  // The conversation on screen is listed by the server once something has
  // been said in it. Until then it is only this reader's, and only while they
  // stand in it — its record is the one the conversation header already read,
  // so asking costs nothing when it is cached (`standing-conversation.ts`).
  const activeListed = activeThreadId !== null
    && query.data.some((conversation) => conversation.id === activeThreadId)
  const standingRecord = useConversation(activeThreadId ?? undefined, {
    enabled: activeThreadId !== null && query.isSuccess && !activeListed && !searching,
  }).data
  const standing = searching ? null : unlistedStandingConversation({
    activeThreadId,
    agentId,
    listed: query.data,
    record: standingRecord,
    roomId,
  })
  const rows = standing ? [standing, ...query.data] : query.data
  const conversations = preview ? rows.slice(0, preview.limit) : rows
  const hasMore = preview !== null && (rows.length > preview.limit || query.hasNextPage)
  const moreHref = preview?.moreHref
  const [ticketsOpen, setTicketsOpen] = useState<boolean | null>(null)
  const [documentsOpen, setDocumentsOpen] = useState<boolean | null>(null)

  if (query.isPending) {
    return compact ? null : <Skeleton className="p-3" count={3} variant="list" />
  }

  if (query.isError) {
    return (
      <div className="p-3">
        <Notice role="alert" size="sm" tone="danger">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('list.loadFailed')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => void query.refetch()}
              type="button"
            >
              {t('list.tryAgain')}
            </button>
          </div>
        </Notice>
      </div>
    )
  }

  if (conversations.length === 0) {
    if (compact) return null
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
    const running = conversation.activeRun !== null
    const elsewhere =
      activeChannelId !== null && conversation.channel.id !== activeChannelId
    const age = formatConversationTime(conversation.lastActivityAt)
    const to = conversationPath(conversation)
    const key = blink === null ? conversation.id : `${conversation.id}:${blink}`
    const open = () => {
      void navigate(to)
      onSelect?.(conversation)
    }
    if (presentation === 'column') {
      // A chat app's history row: the title alone, the run dot or unread count
      // after it, and no rule between rows — the fill is the selection.
      return (
        <div key={key} role="listitem">
          <button
            aria-current={current ? 'true' : undefined}
            className={[
              'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left',
              current
                ? 'bg-[color:var(--conversations-row-active)]'
                : 'hover:bg-[color:var(--conversations-row-hover)] focus-visible:bg-[color:var(--conversations-row-hover)]',
              blink === null ? '' : 'admin-attention-pulse',
            ].filter(Boolean).join(' ')}
            data-testid={ROW_TEST_IDS.column}
            onClick={open}
            type="button"
            {...prewarmRowHandlers(prewarm, to)}
          >
            <span
              className={[
                'min-w-0 flex-1 truncate text-[color:var(--tx)]',
                conversation.unreadCount > 0 ? 'font-semibold' : '',
              ].filter(Boolean).join(' ')}
            >
              {conversationDisplayTitle(conversation)}
            </span>
            {running ? (
              <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full bg-[color:var(--success)]" />
            ) : (
              <UnreadBadge value={conversation.unreadCount} />
            )}
            {running ? <span className="sr-only">{t('list.runningNow')}</span> : null}
          </button>
        </div>
      )
    }
    return (
      <div key={key} role="listitem">
        <button
          aria-current={current ? 'true' : undefined}
          className={[
            compact
              ? 'admin-sb-item sidebar-child group'
              : 'flex w-full items-start gap-2 px-3 py-2 text-left transition-colors border-b border-[color:var(--sep)]',
            current
              ? compact ? 'active' : 'bg-[color:var(--main-hover)]'
              : compact ? '' : 'hover:bg-[color:var(--main-hover)] focus-visible:bg-[color:var(--main-hover)]',
            blink === null ? '' : 'admin-attention-pulse',
          ].filter(Boolean).join(' ')}
          data-testid={ROW_TEST_IDS[presentation]}
          title={compact ? `${conversationDisplayTitle(conversation)} · ${conversationRoomLabel(conversation.channel)}` : undefined}
          onClick={open}
          type="button"
          {...prewarmRowHandlers(prewarm, to)}
        >
          {/*
            The reserved gutter: a run dot, an unread count, or nothing,
            so every title in the list starts at the same x. It is as wide
            as the widest of the three rather than as wide as the dot —
            a badge that grew the slot would undo the alignment the slot
            exists for.
          */}
          <span className={compact ? 'flex w-3 flex-shrink-0 justify-center' : 'flex w-6 flex-shrink-0 justify-center pt-1.5'}>
            {running ? (
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[color:var(--success)]"
              />
            ) : (
              <UnreadBadge value={conversation.unreadCount} />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={compact ? 'truncate' : 'truncate text-sm font-semibold text-[color:var(--tx)]'}>
              {conversationDisplayTitle(conversation)}
            </span>
            {compact ? null : <span className="truncate text-xs text-[color:var(--tx2)]">
              {conversationBodyLine(conversation, t('body.noMessagesYet'))}
            </span>}
          </span>
          {compact ? null : <span className="flex flex-shrink-0 flex-col items-end gap-1 pt-0.5">
            {age ? (
              <span className="text-[11px] text-[color:var(--tx3)]">{age}</span>
            ) : null}
            {elsewhere ? (
              <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
                {conversationRoomLabel(conversation.channel)}
              </Pill>
            ) : null}
          </span>}
          {running ? <span className="sr-only">{t('list.runningNow')}</span> : null}
        </button>
      </div>
    )
  }

  // Ticket work threads fold under Tickets, document review threads under
  // Documents; everything else lists as before.
  const ticketRows = conversations.filter((conversation) => conversation.ticket)
  const documentRows = conversations.filter((conversation) => !conversation.ticket && conversation.document)
  const otherRows = conversations.filter((conversation) => !conversation.ticket && !conversation.document)
  const onScreen = (rows: AgentConversationRecord[]) => rows.some((conversation) => conversation.id === activeThreadId)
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
        <FontAwesomeIcon aria-hidden className="h-2.5 w-2.5" icon={input.open ? faChevronDown : faChevronRight} />
        {/* Sized here: `button { font: inherit }` outranks a size on the button. */}
        <span className={presentation === 'column' ? 'flex-1 text-xs' : 'flex-1'}>{input.label}</span>
        {/* Counted over the rows loaded so far: more may sit behind "Show older". */}
        <span
          className="font-normal normal-case tracking-normal"
          title={hasMore || query.hasNextPage
            ? t('list.loadedSoFar', { value: input.rows.length }) : undefined}
        >
          {input.rows.length}{hasMore || query.hasNextPage ? '+' : ''}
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
    <div className="flex flex-col">
      <div className="flex flex-col" role="list">
        {otherRows.map(renderRow)}
      </div>
      {/* A search opens both folds: a match nobody can see is not a match. */}
      {fold({
        label: t('list.tickets'),
        open: ticketsOpen ?? (searching || onScreen(ticketRows)),
        rows: ticketRows,
        setOpen: setTicketsOpen,
        testId: 'agent-conversation-tickets',
      })}
      {fold({
        label: t('list.documents'),
        open: documentsOpen ?? (searching || onScreen(documentRows)),
        rows: documentRows,
        setOpen: setDocumentsOpen,
        testId: 'agent-conversation-documents',
      })}
      {moreHref && hasMore ? (
        <button
          className={compact
            ? 'admin-sb-item sidebar-child group text-[color:var(--tx3)]'
            : 'admin-button admin-button-secondary admin-button-compact m-3'}
          data-testid="agent-conversation-show-more"
          onClick={() => void navigate(moreHref)}
          type="button"
          {...prewarmRowHandlers(prewarm, moreHref)}
        >
          {/* The rows' status gutter, so "Show more" lines up with their titles. */}
          {compact ? <span aria-hidden="true" className="w-3 flex-shrink-0" /> : null}
          <span>{t('list.showMore')}</span>
        </button>
      ) : null}
      {!preview && query.hasNextPage ? (
        // The column's pager is one more quiet row, muted like a chat app's
        // "Show more"; it takes its type from the list around it, since the
        // admin's `button { font: inherit }` outranks a size on the button.
        <div className={presentation === 'column' ? '' : 'p-3'}>
          <button
            className={presentation === 'column'
              ? 'flex w-full rounded-lg px-2 py-1.5 text-left text-[color:var(--tx2)] hover:bg-[color:var(--conversations-row-hover)] hover:text-[color:var(--tx)] disabled:text-[color:var(--tx3)]'
              : 'admin-button admin-button-secondary admin-button-compact'}
            data-testid="agent-conversation-list-more"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
            type="button"
          >
            {query.isFetchingNextPage
              ? t('list.loading')
              : presentation === 'column' ? t('list.showMore') : t('list.showOlder')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
