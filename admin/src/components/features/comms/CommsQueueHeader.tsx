import { useRef, useState, type FormEvent } from 'react'
import { ArrowDownUp, ChevronDown, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CommsConversationStateSchema, type CommsConversationSort } from '@nessie/schemas'

import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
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
 * The Inbox's one header row (docs/plans/2026-09-28-comms/inbox.md §2): its
 * name and view, the state menu, the sort menu and search. Search takes the
 * row's right side while it is open, and stays open while a search applies.
 */
export const CommsQueueHeader = ({ onSearch, onSort, onState, search, sort, state, titleTag, view }: {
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
  const stateMenu = useContextMenu()
  const sortMenu = useContextMenu()
  const stateButton = useRef<HTMLButtonElement | null>(null)
  const sortButton = useRef<HTMLButtonElement | null>(null)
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
  const sortLabel = t('sort.button', { order: t(`sort.${sort}`) })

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
    <div className="comms-queue-header flex h-11 shrink-0 items-center gap-1 border-b border-[color:var(--sep)] px-3">
      <div className="flex min-w-0 shrink-0 items-baseline gap-1.5">
        {titleTag === null ? null : <>
          <Title className="text-sm font-semibold text-[color:var(--tx)]" tag={titleTag}>{t('navigation.inbox')}</Title>
          <span aria-hidden="true" className="text-sm text-[color:var(--tx3)]">·</span>
        </>}
        <span className="truncate text-sm text-[color:var(--tx3)]">{view}</span>
      </div>
      {searchOpen ? (
        <form className="ml-2 flex min-w-0 flex-1 items-center gap-1" onSubmit={submit} role="search">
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
        <div className="ml-auto flex min-w-0 items-center gap-0.5">
          <button
            aria-expanded={stateMenu.anchor !== null}
            aria-haspopup="menu"
            aria-label={t('filters.stateButton', { state: stateLabel(state) })}
            className="comms-compact-button min-w-0"
            onClick={(event) => stateMenu.openFor(event.currentTarget)}
            ref={stateButton}
            type="button"
          >
            <span className="truncate">{stateLabel(state)}</span>
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          </button>
          <button
            aria-expanded={sortMenu.anchor !== null}
            aria-haspopup="menu"
            aria-label={sortLabel}
            className="comms-icon-button"
            onClick={(event) => sortMenu.openFor(event.currentTarget)}
            ref={sortButton}
            title={sortLabel}
            type="button"
          >
            <ArrowDownUp aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
          </button>
          <button
            aria-label={t('search.label')}
            className="comms-icon-button"
            onClick={() => setSearching(true)}
            ref={searchButton}
            title={t('search.label')}
            type="button"
          >
            <Search aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}
      <ContextMenu
        anchor={stateMenu.anchor}
        items={STATE_CHOICES.map((choice) => ({
          kind: 'radio', id: choice, label: stateLabel(choice), checked: choice === state,
          onSelect: () => onState(choice),
        }))}
        label={t('filters.state')}
        onClose={stateMenu.close}
        returnFocusRef={stateButton}
      />
      <ContextMenu
        anchor={sortMenu.anchor}
        items={COMMS_INBOX_SORTS.map((choice) => ({
          kind: 'radio', id: choice, label: t(`sort.${choice}`), checked: choice === sort,
          onSelect: () => onSort(choice),
        }))}
        label={t('sort.label')}
        onClose={sortMenu.close}
        returnFocusRef={sortButton}
      />
    </div>
  )
}
