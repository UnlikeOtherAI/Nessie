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
  /** Connected providers can expose this without changing the row renderer. */
  hasAttachments?: boolean
  /** Weight and a dot show it; a word says it to assistive tech and forced colours. */
  unread?: boolean
}

type MailboxThreadListProps = {
  ariaLabel?: string
  onSelect: (threadId: string) => void
  selectedId?: string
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
  onSelect,
  selectedId,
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
        return (
          <button
            aria-selected={selected}
            className={[
              'flex w-full gap-2 border-b border-[color:var(--sep)] py-2.5 pl-2 pr-3 text-left',
              // The Inbox's selected row: the hover surface and an accent edge.
              selected
                ? 'bg-[color:var(--overlay)] shadow-[inset_2px_0_0_var(--accent)]'
                : 'hover:bg-[color:var(--overlay)]',
            ].join(' ')}
            id={`mailbox-thread-${thread.id}`}
            key={thread.id}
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
              <span className="flex items-baseline gap-2 leading-5">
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
