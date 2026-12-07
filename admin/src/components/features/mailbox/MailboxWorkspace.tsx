import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { EmailConversationRecord } from '@nessie/schemas'

import type { NavigationLayout } from '../../../navigation/layout'
import { useOptionalColumnFit } from '../../../navigation/useOptionalColumnFit'
import { getStoredJson, setStoredJson } from '../../../lib/storage'
import { Icon } from '../../primitives/icons'
import { ColumnEdgeResizer } from '../../shared/ColumnEdgeResizer'
import { fullDateLabel, queueDateLabel } from '../comms/inbox-format'
import { splitMailSender } from './mail-sender'

type MailboxWorkspaceProps = {
  conversation: ReactNode
  conversationList: ReactNode
  /** The shell owns this decision; the workspace never reads breakpoints itself. */
  layout: NavigationLayout
  /** Paging controls need room for a readable thread row on a phone. */
  hasListPagination?: boolean
}

const LIST_WIDTH_KEY = 'nessie.mail.listWidth'
const MIN_LIST_WIDTH = 128
const MIN_READER_WIDTH = 240

const readListWidth = (): number | null => {
  const value = getStoredJson(LIST_WIDTH_KEY)
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export type MailboxThreadSummary = Pick<
  EmailConversationRecord,
  | 'awaitingApproval'
  | 'hasBounce'
  | 'id'
  | 'lastMessageAt'
  | 'messageCount'
  | 'participants'
  | 'snippet'
  | 'subject'
> & {
  /** Account pill when merging multiple accounts in All Inboxes. */
  accountBadge?: string
  accountScope?: 'personal' | 'shared'
  flagged?: boolean
  forwarded?: boolean
  /** Connected providers can expose this without changing the row renderer. */
  hasAttachments?: boolean
  replied?: boolean
  /** Weight and a dot show it; a word says it to assistive tech and forced colours. */
  unread?: boolean
}

export type MailboxQuickAction =
  | 'archive'
  | 'flag'
  | 'mark_read'
  | 'mark_unread'
  | 'trash'
  | 'unflag'

type MailboxThreadListProps = {
  ariaLabel?: string
  onQuickAction?: (threadId: string, action: MailboxQuickAction) => void
  onSelect: (threadId: string) => void
  onToggleSelect?: (threadId: string) => void
  selectedId?: string
  selectedIds?: ReadonlySet<string>
  threads: readonly MailboxThreadSummary[]
}

/**
 * A fixed-height mail surface with exactly two scroll owners, edge to edge
 * like a mail client: the list, a rule, the reader. It deliberately receives
 * slots rather than fetching: hosted and connected mail use the same renderer
 * while retaining their own entitlement-scoped facades.
 */
export const MailboxWorkspace = ({
  conversation,
  conversationList,
  layout,
  hasListPagination = false,
}: MailboxWorkspaceProps) => {
  const { t } = useTranslation('mailConnections')
  const allocation = useOptionalColumnFit(0)
  const [preferredWidth, setPreferredWidth] = useState(readListWidth)
  const available = allocation.width ?? 0
  const max = Math.max(MIN_LIST_WIDTH, Math.min(560, available - MIN_READER_WIDTH))
  // A narrow allocation clamps the drawing only; the saved preference survives
  // a phone visit, rotation or a temporarily wider navigation sidebar.
  const width = Math.round(Math.min(max, Math.max(MIN_LIST_WIDTH,
    preferredWidth ?? Math.min(340, available * 0.36))))
  const resizable = layout === 'split' && available > MIN_LIST_WIDTH + MIN_READER_WIDTH

  return (
    <div
      className={[
        'grid min-h-0 min-w-0 flex-1 [&>:first-child]:border-[color:var(--sep)]',
        layout === 'single'
          ? hasListPagination
            ? 'grid-rows-[minmax(11rem,1fr)_minmax(0,1fr)] [&>:first-child]:border-b'
            : 'grid-rows-[minmax(11rem,2fr)_minmax(0,3fr)] [&>:first-child]:border-b'
          // The reader owns the majority of a split viewport. The navigation rail
          // leaves roughly 400px at the narrowest split layout, so an 8rem list
          // floor preserves a useful 240px+ reader there; on a wide screen the
          // list stops at the Inbox queue's width rather than growing with it.
          : 'grid-cols-[minmax(8rem,min(36%,21.25rem))_minmax(0,1fr)] [&>:first-child]:border-r',
      ].join(' ')}
      data-layout={layout}
      data-testid="mailbox-workspace"
      ref={allocation.ref}
      style={layout === 'split' && available > 0 ? { gridTemplateColumns: `${width}px minmax(0, 1fr)` } : undefined}
    >
      <div className="relative flex min-h-0 min-w-0 flex-col">
        {conversationList}
        {resizable ? (
          <ColumnEdgeResizer
            edge="end"
            label={t('mail.resizeList')}
            max={max}
            min={MIN_LIST_WIDTH}
            onResize={(next, commit) => {
              setPreferredWidth(next)
              if (commit) setStoredJson(LIST_WIDTH_KEY, next)
            }}
            width={width}
          />
        ) : null}
      </div>
      {conversation}
    </div>
  )
}

/**
 * The listbox is one selectable mailbox thread list, not a row of lookalike
 * buttons. Roving tab stops and arrows make selection usable without a mouse.
 * A row reads as an Inbox row: who, when, what about, and the first line.
 */
export const MailboxThreadList = ({
  ariaLabel,
  onQuickAction,
  onSelect,
  onToggleSelect,
  selectedId,
  selectedIds,
  threads,
}: MailboxThreadListProps) => {
  const { t, i18n } = useTranslation('mailConnections')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const moveSelection = (threadId: string, direction: -1 | 1): void => {
    const current = threads.findIndex((thread) => thread.id === threadId)
    const next = threads[current + direction]
    if (!next) return
    onSelect(next.id)
    requestAnimationFrame(() => document.getElementById(`mailbox-thread-${next.id}`)?.focus())
  }

  return (
    <div aria-label={ariaLabel ?? t('mail.conversations')} className="min-h-0 overflow-y-auto" role="listbox">
      {threads.map((thread, index) => {
        const selected = thread.id === selectedId
        // A listbox has one roving tab stop even before a route selects a
        // thread. Otherwise keyboard users cannot enter a fresh mailbox.
        const tabStop = selected || (!selectedId && index === 0)
        const unread = Boolean(thread.unread)
        const checked = Boolean(selectedIds?.has(thread.id))
        const rowButton = (
          <button
            aria-selected={selected}
            className={[
              'flex min-w-0 flex-1 gap-2 py-2.5 pl-2 pr-3 text-left',
              !onToggleSelect && !onQuickAction ? 'w-full border-b border-[color:var(--sep)]' : '',
              // The Inbox's selected row: the hover surface and an accent edge.
              selected
                ? 'bg-[color:var(--overlay)] shadow-[inset_2px_0_0_var(--accent)]'
                : 'hover:bg-[color:var(--overlay)]',
            ].join(' ')}
            id={`mailbox-thread-${thread.id}`}
            key={onToggleSelect || onQuickAction ? undefined : thread.id}
            onClick={() => onSelect(thread.id)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                moveSelection(thread.id, 1)
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                moveSelection(thread.id, -1)
              }
            }}
            role="option"
            tabIndex={tabStop ? 0 : -1}
            type="button"
          >
            <span
              aria-hidden="true"
              className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${unread ? 'bg-[color:var(--accent)]' : ''}`}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5 leading-5">
                <span
                  className={`min-w-0 truncate text-sm text-[color:var(--tx)] ${unread ? 'font-semibold' : 'font-medium'}`}
                  title={thread.participants.join(', ')}
                >
                  {thread.participants.map((participant) => splitMailSender(participant).name).join(', ')}
                </span>
                {thread.messageCount > 1 ? (
                  <span className="shrink-0 text-xs text-[color:var(--tx3)]">
                    <span aria-hidden="true">({thread.messageCount})</span>
                    <span className="sr-only">{t('mail.messageCount', { count: thread.messageCount })}</span>
                  </span>
                ) : null}
                {thread.flagged ? (
                  <span className="shrink-0 text-[color:var(--warn,#d97706)]" title={t('mail.actions.flagged')}>
                    <Icon name="star" size="xs" />
                  </span>
                ) : null}
                {thread.replied ? (
                  <span className="shrink-0 text-[color:var(--tx3)]" title={t('mail.actions.replied')}>
                    <Icon name="reply" size="xs" />
                  </span>
                ) : null}
                {thread.forwarded ? (
                  <span className="shrink-0 text-[color:var(--tx3)]" title={t('mail.actions.forwarded')}>
                    <Icon name="arrowRight" size="xs" />
                  </span>
                ) : null}
                <time
                  className="ml-auto shrink-0 text-xs text-[color:var(--tx3)]"
                  dateTime={thread.lastMessageAt}
                  title={fullDateLabel(thread.lastMessageAt, locale)}
                >
                  {queueDateLabel(thread.lastMessageAt, locale)}
                </time>
              </span>
              <span className="flex min-w-0 items-center gap-1 leading-5">
                <span
                  className={[
                    'min-w-0 flex-1 truncate text-[13px]',
                    unread ? 'font-semibold text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                  ].join(' ')}
                >
                  {thread.subject || t('mail.noSubject')}
                </span>
                {thread.accountBadge ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[color:var(--surface)] px-1.5 py-0.5 text-[10px] text-[color:var(--tx3)]">
                    {thread.accountScope === 'personal' ? <Icon name="lock" size="xs" /> : null}
                    <span className="max-w-[7rem] truncate">{thread.accountBadge}</span>
                  </span>
                ) : null}
                {thread.hasAttachments
                  ? <Icon className="text-[color:var(--tx3)]" name="paperclip" size="sm" title={t('mail.hasAttachments')} />
                  : null}
              </span>
              {thread.snippet ? (
                <span className="block truncate text-[13px] leading-5 text-[color:var(--tx3)]">{thread.snippet}</span>
              ) : null}
              {unread ? <span className="sr-only">{t('mail.unreadStatus')}</span> : null}
              {thread.awaitingApproval || thread.hasBounce ? (
                <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1">
                  {thread.awaitingApproval
                    ? <MailboxThreadStatus tone="warning">{t('mail.awaitingApproval')}</MailboxThreadStatus>
                    : null}
                  {thread.hasBounce
                    ? <MailboxThreadStatus tone="danger">{t('mail.deliveryProblem')}</MailboxThreadStatus>
                    : null}
                </span>
              ) : null}
            </span>
          </button>
        )

        if (!onToggleSelect && !onQuickAction) return rowButton

        return (
          <div
            className={[
              'group relative flex items-stretch border-b border-[color:var(--sep)]',
              checked ? 'bg-[color:var(--overlay-weak)]' : '',
            ].join(' ')}
            key={thread.id}
          >
            {onToggleSelect ? (
              <label className="flex shrink-0 cursor-pointer items-start pl-2.5 pt-3">
                <input
                  aria-label={t('mail.selectThread', { subject: thread.subject || t('mail.noSubject') })}
                  checked={checked}
                  className="h-4 w-4 cursor-pointer rounded accent-[var(--accent)]"
                  onChange={() => onToggleSelect(thread.id)}
                  type="checkbox"
                />
              </label>
            ) : null}
            {rowButton}
            {onQuickAction ? (
              <div className="hidden shrink-0 items-center gap-0.5 pr-1.5 group-focus-within:flex group-hover:flex">
                <button
                  aria-label={t(thread.flagged ? 'mail.actions.unflag' : 'mail.actions.flag')}
                  className="comms-icon-button"
                  onClick={() => onQuickAction(thread.id, thread.flagged ? 'unflag' : 'flag')}
                  title={t(thread.flagged ? 'mail.actions.unflag' : 'mail.actions.flag')}
                  type="button"
                >
                  <Icon name="star" size="xs" />
                </button>
                <button
                  aria-label={t(unread ? 'mail.actions.markRead' : 'mail.actions.markUnread')}
                  className="comms-icon-button"
                  onClick={() => onQuickAction(thread.id, unread ? 'mark_read' : 'mark_unread')}
                  title={t(unread ? 'mail.actions.markRead' : 'mail.actions.markUnread')}
                  type="button"
                >
                  <Icon name={unread ? 'check' : 'mail'} size="xs" />
                </button>
                <button
                  aria-label={t('mail.actions.archive')}
                  className="comms-icon-button"
                  onClick={() => onQuickAction(thread.id, 'archive')}
                  title={t('mail.actions.archive')}
                  type="button"
                >
                  <Icon name="archive" size="xs" />
                </button>
                <button
                  aria-label={t('mail.actions.trash')}
                  className="comms-icon-button"
                  onClick={() => onQuickAction(thread.id, 'trash')}
                  title={t('mail.actions.trash')}
                  type="button"
                >
                  <Icon name="trash" size="xs" />
                </button>
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

const MailboxThreadStatus = ({ children, tone }: { children: ReactNode; tone: 'danger' | 'warning' }) => (
  <span
    className={[
      'rounded-full border px-2 py-0.5 text-[11px]',
      tone === 'warning'
        ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[color:var(--warning-text)]'
        : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[color:var(--danger-text)]',
    ].join(' ')}
  >
    {children}
  </span>
)
