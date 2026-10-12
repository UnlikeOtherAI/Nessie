import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CommsConversationStateSchema, type CommsConversationSort } from '@nessie/schemas'

import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { Switch } from '../../primitives/Switch'
import { COMMS_INBOX_ALL_STATES, type CommsInboxState } from './inbox-criteria'
import { COMMS_INBOX_SORTS } from './inbox-sort'

/** Open first, the states in the order a person works them, then every state. */
const STATE_CHOICES: CommsInboxState[] = [
  'open', 'needs_reply', 'waiting_on_customer', 'snoozed', 'needs_routing', 'resolved', 'closed_inactivity',
  COMMS_INBOX_ALL_STATES,
]

/** The queue's name, as the screen's h1 or as a plain label. */
const Title = ({ children, className, tag: Tag }: { children: string; className: string; tag: 'h1' | 'div' }) =>
  <Tag className={className}>{children}</Tag>

export const useInboxStateLabel = () => {
  const { t } = useTranslation('comms')
  return (state: CommsInboxState): string => state === 'open' ? t('filters.open')
    : state === COMMS_INBOX_ALL_STATES ? t('filters.allStates')
      : CommsConversationStateSchema.safeParse(state).success ? t(`states.${state}`) : state
}

/**
 * The Inbox's header (docs/plans/2026-09-28-comms/inbox.md §2), in the two
 * rows Respond.io's list has: the queue's name and view with search on the
 * right, then one "Open, Newest" control whose menu holds the state and the
 * sort, beside an Unreplied switch. Search takes the first row while it is
 * open, and stays open while a search applies.
 */
export const CommsQueueHeader = ({ actions, onSearch, onSort, onState, search, sort, state, titleTag, view }: {
  /** What a person can start from the queue, beside search: a first text on SMS. */
  actions?: ReactNode
  onSearch: (value: string) => void
  onSort: (sort: CommsConversationSort) => void
  onState: (state: CommsInboxState) => void
  search: string
  sort: CommsConversationSort
  state: CommsInboxState
  /**
   * The screen's one h1, when neither the shared header nor the reader owns
   * it; `null` on a phone, whose shared header already reads "Inbox", so the
   * row names only the view.
   */
  titleTag: 'h1' | 'div' | null
  view: string
}) => {
  const { t } = useTranslation('comms')
  const stateLabel = useInboxStateLabel()
  const listMenu = useContextMenu()
  const listButton = useRef<HTMLButtonElement | null>(null)
  const searchButton = useRef<HTMLButtonElement | null>(null)
  const [searching, setSearching] = useState(false)
  const [draft, setDraft] = useState(search)
  const [syncedSearch, setSyncedSearch] = useState(search)
  // The URL is the truth: a search removed by its chip empties the field too.
  if (syncedSearch !== search) {
    setSyncedSearch(search)
    setDraft(search)
  }
  const searchOpen = searching || Boolean(search)
  const listLabel = t('filters.listButton', { state: stateLabel(state), order: t(`sort.${sort}`) })
  // Unreplied is the Needs reply state as a switch: on narrows to it, off
  // returns to the open queue it was pressed from.
  const unreplied = state === 'needs_reply'

  const closeSearch = () => {
    setSearching(false)
    setDraft('')
    if (search) onSearch('')
    window.setTimeout(() => searchButton.current?.focus(), 0)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSearch(draft.trim())
  }

  return (
    <div className="comms-queue-header shrink-0 border-b border-[color:var(--sep)] px-3">
      <div className="flex h-11 items-center gap-1">
        {searchOpen ? (
          <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={submit} role="search">
            <input
              aria-label={t('search.placeholder')}
              autoFocus={searching}
              className="admin-input admin-input-compact comms-search-input min-w-0 flex-1"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                closeSearch()
              }}
              placeholder={t('search.placeholder')}
              type="search"
              value={draft}
            />
            <button aria-label={t('search.close')} className="comms-icon-button" onClick={closeSearch} title={t('search.close')} type="button">
              <X aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
            </button>
          </form>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
              {titleTag === null ? null : <>
                <Title className="text-sm font-semibold text-[color:var(--tx)]" tag={titleTag}>{t('navigation.inbox')}</Title>
                <span aria-hidden="true" className="text-sm text-[color:var(--tx3)]">·</span>
              </>}
              <span className="truncate text-sm text-[color:var(--tx3)]">{view}</span>
            </div>
            {actions}
            <button
              aria-label={t('search.label')}
              className="comms-icon-button shrink-0"
              onClick={() => setSearching(true)}
              ref={searchButton}
              title={t('search.label')}
              type="button"
            >
              <Search aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
            </button>
          </>
        )}
      </div>
      <div className="flex h-9 items-center gap-3 pb-1">
        <button
          aria-expanded={listMenu.anchor !== null}
          aria-haspopup="menu"
          aria-label={listLabel}
          className="comms-compact-button -ml-2 min-w-0"
          onClick={(event) => listMenu.openFor(event.currentTarget)}
          ref={listButton}
          title={listLabel}
          type="button"
        >
          <span className="truncate">{t('filters.listSummary', { state: stateLabel(state), order: t(`sort.${sort}`) })}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        </button>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-[color:var(--tx2)]">
          <Switch
            checked={unreplied}
            label={t('filters.unreplied')}
            onChange={(on) => onState(on ? 'needs_reply' : 'open')}
          />
          <span aria-hidden="true">{t('filters.unreplied')}</span>
        </span>
      </div>
      <ContextMenu
        anchor={listMenu.anchor}
        items={[
          { kind: 'heading', label: t('filters.state') },
          ...STATE_CHOICES.map((choice) => ({
            kind: 'radio' as const, id: `state:${choice}`, label: stateLabel(choice), checked: choice === state,
            onSelect: () => onState(choice),
          })),
          { kind: 'separator' },
          { kind: 'heading', label: t('sort.label') },
          ...COMMS_INBOX_SORTS.map((choice) => ({
            kind: 'radio' as const, id: `sort:${choice}`, label: t(`sort.${choice}`), checked: choice === sort,
            onSelect: () => onSort(choice),
          })),
        ]}
        label={listLabel}
        onClose={listMenu.close}
        returnFocusRef={listButton}
      />
    </div>
  )
}
