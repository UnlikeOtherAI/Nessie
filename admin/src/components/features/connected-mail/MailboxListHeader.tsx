import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailOrganiseAction, ConnectedMailThreadFilter } from '@nessie/schemas'

import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'

export type MailFilter = ConnectedMailThreadFilter

type MailboxSearch = {
  /** What is typed; it is sent on Enter, never on each key. */
  draft: string
  onApply: () => void
  onChange: (value: string) => void
  onClear: () => void
}

export type MailboxStructuredSearch = {
  from: string
  onApply: () => void
  onChangeField: (field: 'from' | 'to' | 'subject' | 'since', value: string) => void
  onClear: () => void
  onToggleOpen: () => void
  open: boolean
  since: string
  subject: string
  to: string
}

export type MailboxBulkActions = {
  allSelected: boolean
  busy?: boolean
  count: number
  onMove?: () => void
  onOrganise: (action: Exclude<ConnectedMailOrganiseAction, 'move' | 'labels'>) => void
  onToggleAll: () => void
  total: number
}

/**
 * The mailbox's search, structured filters, multi-select bulk bar, and
 * All/Unread/Flagged/Files strip.
 */
export const MailboxListHeader = ({
  bulk,
  filter,
  onFilter,
  search,
  searchInputRef,
  structuredSearch,
}: {
  bulk?: MailboxBulkActions
  filter: MailFilter
  onFilter: (value: MailFilter) => void
  /** Absent when the mailbox cannot be read: there is nothing to search or narrow. */
  search?: MailboxSearch
  searchInputRef?: RefObject<HTMLInputElement | null>
  structuredSearch?: MailboxStructuredSearch
}) => {
  const { t } = useTranslation('mailConnections')
  const hasStructuredValues = Boolean(
    structuredSearch && (
      structuredSearch.from
      || structuredSearch.to
      || structuredSearch.subject
      || structuredSearch.since
    ),
  )
  return (
    <div className="shrink-0 border-b border-[color:var(--sep)]">
      {search ? (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          {bulk && bulk.total > 0 ? (
            <input
              aria-label={t('mail.selectAllThreads')}
              checked={bulk.allSelected}
              className="h-4 w-4 shrink-0 cursor-pointer rounded accent-[var(--accent)]"
              onChange={bulk.onToggleAll}
              title={t('mail.selectAllThreads')}
              type="checkbox"
            />
          ) : null}
          <form
            className="relative min-w-0 flex-1 basis-36"
            onSubmit={(event) => {
              event.preventDefault()
              search.onApply()
            }}
            role="search"
          >
            <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[color:var(--tx3)]">
              <Icon name="search" size="sm" />
            </span>
            <input
              aria-label={t('mail.search')}
              className="admin-input admin-input-compact"
              enterKeyHint="search"
              onChange={(event) => search.onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !search.draft) return
                event.preventDefault()
                event.stopPropagation()
                search.onClear()
              }}
              placeholder={t('mail.search')}
              ref={searchInputRef}
              style={{ paddingLeft: 28, paddingRight: search.draft ? 30 : 10, width: '100%' }}
              type="text"
              value={search.draft}
            />
            {search.draft ? (
              <button
                aria-label={t('mail.clearSearch')}
                className="comms-icon-button absolute right-0.5 top-0.5"
                onClick={search.onClear}
                title={t('mail.clearSearch')}
                type="button"
              >
                <Icon name="x" size="sm" />
              </button>
            ) : null}
          </form>
          {structuredSearch ? (
            <button
              aria-expanded={structuredSearch.open}
              aria-label={t('mail.filters.structuredSearch')}
              className={`comms-icon-button ${structuredSearch.open || hasStructuredValues ? 'text-[color:var(--accent)]' : ''}`}
              onClick={structuredSearch.onToggleOpen}
              title={t('mail.filters.structuredSearch')}
              type="button"
            >
              <Icon name="filter" size="sm" />
            </button>
          ) : null}
          <TabBar
            ariaLabel={t('mail.filter')}
            items={[
              { label: t('mail.all'), value: 'all' },
              { label: t('mail.unread'), value: 'unread' },
              { label: t('mail.filters.flagged'), value: 'flagged' },
              { label: t('mail.filters.files'), value: 'files' },
            ]}
            onChange={onFilter}
            role="radiogroup"
            size="sm"
            value={filter}
          />
        </div>
      ) : null}

      {structuredSearch?.open ? (
        <form
          className="grid gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-3 py-2.5 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            structuredSearch.onApply()
          }}
        >
          <input
            aria-label={t('mail.filters.from')}
            className="admin-input admin-input-compact"
            onChange={(event) => structuredSearch.onChangeField('from', event.target.value)}
            placeholder={t('mail.filters.from')}
            type="text"
            value={structuredSearch.from}
          />
          <input
            aria-label={t('mail.filters.to')}
            className="admin-input admin-input-compact"
            onChange={(event) => structuredSearch.onChangeField('to', event.target.value)}
            placeholder={t('mail.filters.to')}
            type="text"
            value={structuredSearch.to}
          />
          <input
            aria-label={t('mail.filters.subject')}
            className="admin-input admin-input-compact"
            onChange={(event) => structuredSearch.onChangeField('subject', event.target.value)}
            placeholder={t('mail.filters.subject')}
            type="text"
            value={structuredSearch.subject}
          />
          <input
            aria-label={t('mail.filters.since')}
            className="admin-input admin-input-compact"
            onChange={(event) => structuredSearch.onChangeField('since', event.target.value)}
            title={t('mail.filters.since')}
            type="date"
            value={structuredSearch.since}
          />
          <div className="flex items-center justify-end gap-2 sm:col-span-2">
            {hasStructuredValues ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact text-xs"
                onClick={structuredSearch.onClear}
                type="button"
              >
                {t('mail.clearSearch')}
              </button>
            ) : null}
            <button className="admin-button admin-button-primary admin-button-compact text-xs" type="submit">
              {t('mail.filters.apply')}
            </button>
          </div>
        </form>
      ) : null}

      {bulk && bulk.count > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[color:var(--sep)] bg-[color:var(--overlay-weak)] px-3 py-2 text-xs">
          <span className="mr-1 font-medium text-[color:var(--tx)]">
            {t('mail.bulk.selectedCount', { count: bulk.count })}
          </span>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={bulk.busy}
            onClick={() => bulk.onOrganise('mark_read')}
            type="button"
          >
            {t('mail.actions.markRead')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={bulk.busy}
            onClick={() => bulk.onOrganise('mark_unread')}
            type="button"
          >
            {t('mail.actions.markUnread')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={bulk.busy}
            onClick={() => bulk.onOrganise('flag')}
            type="button"
          >
            {t('mail.actions.flag')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={bulk.busy}
            onClick={() => bulk.onOrganise('archive')}
            type="button"
          >
            {t('mail.actions.archive')}
          </button>
          {bulk.onMove ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={bulk.busy}
              onClick={bulk.onMove}
              type="button"
            >
              {t('mail.actions.move')}
            </button>
          ) : null}
          <button
            className="admin-button admin-button-secondary admin-button-compact text-[color:var(--danger-text)]"
            disabled={bulk.busy}
            onClick={() => bulk.onOrganise('trash')}
            type="button"
          >
            {t('mail.actions.trash')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
