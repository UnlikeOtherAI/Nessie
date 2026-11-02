import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'

export type MailFilter = 'all' | 'unread'

type MailboxSearch = {
  /** What is typed; it is sent on Enter, never on each key. */
  draft: string
  onApply: () => void
  onChange: (value: string) => void
  onClear: () => void
}

/**
 * The mailbox's search and All/Unread filter. The shared screen header owns
 * its title and actions at every width; the list's controls wrap to fit its column.
 */
export const MailboxListHeader = ({
  filter, onFilter, search,
}: {
  filter: MailFilter
  onFilter: (value: MailFilter) => void
  /** Absent when the mailbox cannot be read: there is nothing to search or narrow. */
  search?: MailboxSearch
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="shrink-0 border-b border-[color:var(--sep)]">
      {search ? (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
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
              // The compact input rule sets width and padding unlayered, so a
              // utility cannot widen it or make room for the two marks.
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
          <TabBar
            ariaLabel={t('mail.filter')}
            items={[{ label: t('mail.all'), value: 'all' }, { label: t('mail.unread'), value: 'unread' }]}
            onChange={onFilter}
            role="radiogroup"
            size="sm"
            value={filter}
          />
        </div>
      ) : null}
    </div>
  )
}
