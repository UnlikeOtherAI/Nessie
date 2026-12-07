import type { ReactNode, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailOrganiseAction,
  ConnectedMailSource,
  ConnectedMailThreadFilter,
  ConnectedMailThreadSummary,
} from '@nessie/schemas'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { MailboxThreadList, type MailboxQuickAction } from '../mailbox/MailboxWorkspace'
import { MailboxListHeader } from './MailboxListHeader'
import { asMailboxThread, type StructuredSearchState } from './connected-mail-page-helpers'

export const MailListPane = ({
  accounts,
  activeThreadId,
  activeThreadListQuery,
  applySearch,
  clearSearch,
  cursors,
  degradedAccounts,
  emptyLabel,
  filter,
  hasProblem,
  isAllInboxes,
  onMoveSelected,
  onOpenSettings,
  onOrganiseBulk,
  onPageSizeChange,
  onQuickAction,
  onSelectThread,
  onToggleSelectAll,
  onToggleThreadSelection,
  organiseBusy,
  pageSize,
  problemPanel,
  searchDraft,
  searchInputRef,
  selectedThreadIds,
  setCursors,
  setFilter,
  setStructuredDraft,
  single,
  structuredDraft,
  threads,
  updateSearchDraft,
}: {
  accounts?: ConnectedMailAccountRecord[]
  activeThreadId?: string
  activeThreadListQuery: {
    data?: { nextCursor?: string | null }
    error?: unknown
    isError: boolean
    isFetching: boolean
    isLoading: boolean
    refetch: () => unknown
  }
  applySearch: () => void
  clearSearch: () => void
  cursors: string[]
  degradedAccounts: Array<{ accountId: string; label: string; reason: string; source: ConnectedMailSource }>
  emptyLabel: string
  filter: ConnectedMailThreadFilter
  hasProblem: boolean
  isAllInboxes: boolean
  onMoveSelected?: () => void
  onOpenSettings: (account: ConnectedMailAccountRecord) => void
  onOrganiseBulk: (action: Exclude<ConnectedMailOrganiseAction, 'move' | 'labels'>) => void
  onPageSizeChange: (size: number) => void
  onQuickAction: (threadId: string, action: MailboxQuickAction) => void
  onSelectThread: (id: string) => void
  onToggleSelectAll: () => void
  onToggleThreadSelection: (id: string) => void
  organiseBusy: boolean
  pageSize: number
  problemPanel: ReactNode
  searchDraft: string
  searchInputRef: RefObject<HTMLInputElement | null>
  selectedThreadIds: Set<string>
  setCursors: (updater: (current: string[]) => string[]) => void
  setFilter: (next: ConnectedMailThreadFilter) => void
  setStructuredDraft: (updater: (prev: StructuredSearchState) => StructuredSearchState) => void
  single: boolean
  structuredDraft: StructuredSearchState
  threads: ConnectedMailThreadSummary[]
  updateSearchDraft: (next: string) => void
}) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  return (
    <aside
      className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      data-testid="connected-mail-thread-list"
    >
      <MailboxListHeader
        bulk={!hasProblem ? {
          allSelected: threads.length > 0 && selectedThreadIds.size >= threads.length,
          busy: organiseBusy,
          count: selectedThreadIds.size,
          onMove: onMoveSelected,
          onOrganise: onOrganiseBulk,
          onToggleAll: onToggleSelectAll,
          total: threads.length,
        } : undefined}
        filter={filter}
        onFilter={setFilter}
        search={hasProblem ? undefined : {
          draft: searchDraft, onApply: applySearch, onChange: updateSearchDraft, onClear: clearSearch,
        }}
        searchInputRef={searchInputRef}
        structuredSearch={hasProblem ? undefined : {
          from: structuredDraft.from,
          onApply: applySearch,
          onChangeField: (field, value) => setStructuredDraft((prev) => ({ ...prev, [field]: value })),
          onClear: clearSearch,
          onToggleOpen: () => setStructuredDraft((prev) => ({ ...prev, open: !prev.open })),
          open: structuredDraft.open,
          since: structuredDraft.since,
          subject: structuredDraft.subject,
          to: structuredDraft.to,
        }}
      />

      {degradedAccounts.length > 0 ? (
        <div className="border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-xs text-[color:var(--warning-text)]">
          <p className="font-semibold">{t('inbox.degradedBannerHeading')}</p>
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {degradedAccounts.map((item) => {
              const target = accounts?.find((a) => a.id === item.accountId && a.source === item.source)
              const reasonText =
                item.reason === 'needs_reauthorization'
                  ? t('inbox.degradedReasons.needs_reauthorization')
                  : item.reason === 'disabled'
                    ? t('inbox.degradedReasons.disabled')
                    : item.reason === 'no_read_access'
                      ? t('inbox.degradedReasons.no_read_access')
                      : item.reason === 'rate_limited'
                        ? t('inbox.degradedReasons.rate_limited')
                        : item.reason === 'timeout'
                          ? t('inbox.degradedReasons.timeout')
                          : item.reason === 'stale_cursor'
                            ? t('inbox.degradedReasons.stale_cursor')
                            : item.reason === 'unsupported_filter'
                              ? t('inbox.degradedReasons.unsupported_filter')
                              : item.reason === 'unavailable'
                                ? t('inbox.degradedReasons.unavailable')
                                : item.reason === 'upstream_error'
                                  ? t('inbox.degradedReasons.upstream_error')
                                  : t('inbox.degradedReasons.unknown')
              return (
                <li className="inline-flex items-center gap-1.5" key={`${item.source}:${item.accountId}`}>
                  <span>{item.label}: {reasonText}</span>
                  {target && item.reason === 'needs_reauthorization' ? (
                    <button
                      className="underline"
                      onClick={() => onOpenSettings(target)}
                      type="button"
                    >
                      {t('mail.reconnect')}
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {/* Beside the reader the problem is said once, in the reader's lane; on
          a phone the list is the only lane, so it says it there. */}
      {problemPanel ? (single ? problemPanel : null) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <QueryState
            className="px-4 py-8"
            emptyLabel={emptyLabel}
            errorLabel={t('mail.loadMailboxError')}
            isEmpty={threads.length === 0}
            loadingLabel={t('mail.loadingMail')}
            query={activeThreadListQuery}
          >
            {() => (
              <MailboxThreadList
                ariaLabel={t('mail.conversations')}
                onQuickAction={onQuickAction}
                onSelect={onSelectThread}
                onToggleSelect={onToggleThreadSelection}
                selectedId={activeThreadId}
                selectedIds={selectedThreadIds}
                threads={threads.map((row) => asMailboxThread(row, isAllInboxes))}
              />
            )}
          </QueryState>
        </div>
      )}
      {!problemPanel ? (
        <div className="shrink-0 px-3">
          <PaginationFooter
            compact
            canNext={Boolean(activeThreadListQuery.data?.nextCursor) && !activeThreadListQuery.isFetching}
            canPrevious={cursors.length > 0}
            label={commonT('pagination.onPage', { count: threads.length })}
            onPageChange={(nextPage) => {
              if (nextPage < cursors.length) {
                setCursors((current) => current.slice(0, -1))
                return
              }
              const next = activeThreadListQuery.data?.nextCursor
              if (next) setCursors((current) => [...current, next])
            }}
            onPageSizeChange={onPageSizeChange}
            page={cursors.length}
            pageCount={cursors.length + (activeThreadListQuery.data?.nextCursor ? 2 : 1)}
            pageSize={pageSize}
          />
        </div>
      ) : null}
    </aside>
  )
}
