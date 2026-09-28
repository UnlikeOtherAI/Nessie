import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  CommsConversationStateSchema,
  type CommsConversationStateFilter,
  type CommsConversationView,
  type CommsEndpoint,
} from '@nessie/schemas'

import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../shared/ColumnEdgeResizer'
import { QueryState } from '../../shared/QueryState'
import {
  type CommsConversation,
  useCommsConversations,
  useCommsEndpoints,
  useSyncCommsEndpoint,
} from '../../../facades/comms/hooks'
import { useCommsOverviewTeam } from '../../../facades/comms/overview'
import { useCommsTeams } from '../../../facades/comms/teams'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import {
  commsInboxCriteria,
  type CommsInboxCriterion,
} from './inbox-criteria'
import { CommsInboxChips } from './CommsInboxChips'
import { CommsProviderMark } from './CommsProviderMark'
import { CustomerIdentityTile } from './CustomerIdentityTile'

const VIEWS: CommsConversationView[] = ['mine', 'unassigned', 'assigned', 'all']
const STATES = CommsConversationStateSchema.options
const STATE_FILTERS: CommsConversationStateFilter[] = ['open', ...STATES]

const readView = (value: string | undefined): CommsConversationView =>
  VIEWS.find((view) => view === value) ?? 'all'
const readState = (value: string | undefined): CommsConversationStateFilter | '' =>
  STATE_FILTERS.find((state) => state === value) ?? ''

const dateLabel = (value: string | null): string =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''

const queueDateLabel = (value: string | null): string => {
  if (!value) return ''
  const date = new Date(value)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(date)
  }
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) {
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-1, 'day')
  }
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date)
}

/**
 * The Inbox queue. Its criteria are the URL — view, state (or the `open`
 * pseudo-state), account, team, assignee and search — so a count anywhere in
 * Clients opens exactly the rows it counted, with every narrowing on screen.
 * `resize` is present when the page measured that a reader fits beside the
 * queue: the queue is then a drag-resizable column. Without it the queue
 * takes the whole allocation.
 */
export const CommsQueue = ({ resize, selectedId }: { resize?: ColumnEdgeResize; selectedId?: string }) => {
  const { t } = useTranslation('comms')
  const [params, setParams] = useSearchParams()
  const criteria = commsInboxCriteria(params.toString())
  const view = readView(criteria.view)
  const state = readState(criteria.state)
  const endpointId = criteria.endpoint ?? ''
  const teamId = criteria.team ?? ''
  const assignee = criteria.assignee ?? ''
  const search = criteria.search ?? ''
  const [searchInput, setSearchInput] = useState(search)
  useEffect(() => setSearchInput(search), [search])
  const filters = useMemo(() => ({
    view,
    ...(state ? { state } : {}),
    ...(endpointId ? { endpointId } : {}),
    ...(teamId ? { teamId } : {}),
    ...(assignee ? { assignee } : {}),
    ...(search ? { search } : {}),
  }), [assignee, endpointId, search, state, teamId, view])
  const conversations = useCommsConversations(filters)
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? []
  const endpoints = useCommsEndpoints()
  const { teams } = useCommsTeams()
  const roster = useCommsOverviewTeam(teamId, Boolean(assignee))
  const sync = useSyncCommsEndpoint()
  const selectedEndpoint = endpoints.data?.endpoints.find((item) => item.id === endpointId)
  const setFilter = (key: CommsInboxCriterion, value: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  }
  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    setFilter('search', searchInput.trim())
  }
  const queryString = params.toString()
  // The screen's one h1: the shared header owns it on a phone, and the reader
  // does once a conversation is open beside the queue.
  const layout = useNavigationLayout()
  const Title = !selectedId && layout === 'split' ? 'h1' : 'div'

  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <div className="shrink-0 space-y-3 border-b border-[color:var(--sep)] px-3 py-3">
        <div className="flex items-baseline gap-1.5">
          <Title className="text-sm font-semibold text-[color:var(--tx)]">{t('navigation.inbox')}</Title>
          <span aria-hidden="true" className="text-sm text-[color:var(--tx3)]">·</span>
          <span className="text-sm text-[color:var(--tx3)]">{t(`views.${view}`)}</span>
        </div>
        <form className="flex gap-2" onSubmit={submitSearch}>
          <input
            aria-label={t('search.label')}
            className="admin-input min-w-0 flex-1"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('search.placeholder')}
            type="search"
            value={searchInput}
          />
          <button className="admin-button admin-button-secondary admin-button-compact" type="submit">{t('search.action')}</button>
        </form>
        <div className="flex gap-2">
          <select
            aria-label={t('filters.state')}
            className="admin-input min-w-0 flex-1"
            onChange={(event) => setFilter('state', event.target.value)}
            value={state}
          >
            <option value="">{t('filters.allStates')}</option>
            <option value="open">{t('filters.open')}</option>
            {STATES.map((item) => <option key={item} value={item}>{t(`states.${item}`)}</option>)}
          </select>
          <select
            aria-label={t('filters.endpoint')}
            className="admin-input min-w-0 flex-1"
            onChange={(event) => setFilter('endpoint', event.target.value)}
            value={endpointId}
          >
            <option value="">{t('filters.allAccounts')}</option>
            {(endpoints.data?.endpoints ?? []).filter((item) => item.canRead).map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>
        <CommsInboxChips
          criteria={criteria}
          onRemove={(criterion) => setFilter(criterion, '')}
          sources={{
            endpoints: endpoints.data?.endpoints ?? [],
            members: roster.data?.members ?? [],
            teams,
          }}
        />
        {selectedEndpoint?.canSync ? (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]">{selectedEndpoint.address}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={sync.isPending}
              onClick={() => sync.mutate(selectedEndpoint.id)}
              type="button"
            >
              {sync.isPending ? t('sync.running') : t('sync.action')}
            </button>
          </div>
        ) : null}
        {sync.isError ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">{t('sync.error')}</p> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        <QueryState
          emptyLabel={t('queue.empty')}
          errorLabel={t('queue.error')}
          isEmpty={rows.length === 0}
          loadingLabel={t('queue.loading')}
          query={conversations}
        >
          {() => <>
            {rows.map((conversation) => (
              <CommsQueueRow
                conversation={conversation}
                endpoint={endpoints.data?.endpoints.find((item) => item.id === conversation.endpointId)}
                key={conversation.id}
                queryString={queryString}
                selected={selectedId === conversation.id}
              />
            ))}
            {conversations.hasNextPage ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact mx-3 my-3"
                disabled={conversations.isFetchingNextPage}
                onClick={() => void conversations.fetchNextPage()}
                type="button"
              >
                {conversations.isFetchingNextPage ? t('queue.loading') : t('queue.more')}
              </button>
            ) : null}
          </>}
        </QueryState>
      </div>
      {resize ? <ColumnEdgeResizer edge="end" label={t('queue.resize')} {...resize} /> : null}
    </aside>
  )
}

const CommsQueueRow = ({ conversation, endpoint, queryString, selected }: {
  conversation: CommsConversation
  endpoint?: CommsEndpoint
  queryString: string
  selected: boolean
}) => {
  const { t } = useTranslation('comms')
  const target = `/comms/conversations/${encodeURIComponent(conversation.id)}${queryString ? `?${queryString}` : ''}`
  return (
    <Link
      aria-current={selected ? 'page' : undefined}
      className={`block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)] ${selected ? 'bg-[color:var(--overlay)]' : ''}`}
      to={target}
    >
      <div className="flex items-start gap-2">
        <CustomerIdentityTile
          name={conversation.customerLabel || t('queue.unknownCustomer')}
          seed={conversation.customerLabel}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="truncate text-sm font-semibold text-[color:var(--tx)]">
              {conversation.customerLabel || t('queue.unknownCustomer')}
            </span>
            <time
              className="shrink-0 text-xs text-[color:var(--tx3)]"
              dateTime={conversation.latestMessageAt ?? undefined}
              title={dateLabel(conversation.latestMessageAt)}
            >
              {queueDateLabel(conversation.latestMessageAt)}
            </time>
          </div>
          <div className="mt-1 truncate text-sm text-[color:var(--tx)]">{conversation.topic}</div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[color:var(--tx3)]">
            <span className="flex min-w-0 items-center gap-1.5">
              {endpoint ? <CommsProviderMark provider={endpoint.provider} size={12} /> : null}
              <span className="truncate">{endpoint?.label ?? t('queue.accountUnavailable')}</span>
            </span>
            <span className="truncate">{conversation.assignedUserLabel ?? t('reader.unassigned')}</span>
          </div>
        </div>
      </div>
    </Link>
  )
}
