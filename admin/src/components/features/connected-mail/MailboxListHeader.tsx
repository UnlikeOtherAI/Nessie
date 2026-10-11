import type { ConnectedMailAccountRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { MailProviderMark } from '../mailbox/MailProviderMark'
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
 * The top of the mail list, one block as in the Inbox: the mailbox it is
 * (its service's mark and name) with its two actions, then search and the
 * All | Unread switch. On a phone the shared header already names the
 * mailbox and holds the actions, so only the second row is drawn. It sits in
 * the list's `@container`, so a narrow list wraps rather than clips.
 */
export const MailboxListHeader = ({
  account, filter, onCompose, onFilter, onRefresh, search, titleTag,
}: {
  account: ConnectedMailAccountRecord
  filter: MailFilter
  /** Absent while there is nothing to write from: no permission, or a mailbox that cannot be read. */
  onCompose?: () => void
  onFilter: (value: MailFilter) => void
  onRefresh?: () => void
  /** Absent when the mailbox cannot be read: there is nothing to search or narrow. */
  search?: MailboxSearch
  /** `null` on a phone; otherwise the screen's h1 unless the reader holds it. */
  titleTag: 'div' | 'h1' | null
}) => {
  const { t } = useTranslation('mailConnections')
  const Title = titleTag ?? 'div'
  return (
    <div className="shrink-0 border-b border-[color:var(--sep)]">
      {titleTag ? (
        <div className="flex h-12 items-center gap-2 px-3">
          <MailProviderMark address={account.address} labelled size={18} source={account.source} />
          <Title className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]" title={account.address}>
            {account.label}
          </Title>
          {onRefresh ? (
            // Below the width a name needs, the name keeps the room; the list
            // also refreshes when the window regains focus.
            <button
              aria-label={t('mail.refresh')}
              className="comms-icon-button hidden! @[19rem]:inline-flex!"
              onClick={onRefresh}
              title={t('mail.refresh')}
              type="button"
            >
              <Icon name="refresh" size="md" />
            </button>
          ) : null}
          {onCompose ? (
            // In a list as narrow as a tablet leaves it, the pencil carries the button.
            <button
              aria-label={t('mail.newEmail')}
              className="admin-button admin-button-primary admin-button-compact shrink-0"
              onClick={onCompose}
              title={t('mail.newEmail')}
              type="button"
            >
              <Icon name="pencil" size="sm" />
              <span className="hidden @[19rem]:inline">{t('mail.newEmail')}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {search ? (
        <div className={`flex flex-wrap items-center gap-2 px-3 pb-2.5 ${titleTag ? '' : 'pt-2.5'}`}>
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
