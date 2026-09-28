import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { CustomerIdentityTile } from '../components/features/comms/CustomerIdentityTile'
import { CommsConversationComposer } from '../components/features/comms/CommsConversationComposer'
import { CustomerContextPanel } from '../components/features/comms/CustomerContextPanel'
import {
  type CommsConversation,
  type CommsState,
  type CommsView,
  useCommsAssignees,
  useCommsConversation,
  useCommsConversations,
  useCommsEndpoints,
  useCommsMutation,
  useSyncCommsEndpoint,
} from '../facades/comms/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'

const VIEWS: CommsView[] = ['mine', 'unassigned', 'all']
const STATES: CommsState[] = [
  'needs_reply', 'waiting_on_customer', 'snoozed', 'resolved', 'closed_inactivity', 'needs_routing',
]

const readView = (value: string | null): CommsView =>
  VIEWS.find((view) => view === value) ?? 'all'
const readState = (value: string | null): CommsState | '' =>
  STATES.find((state) => state === value) ?? ''

const dateLabel = (value: string | null): string =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''

const messageDateLabel = (value: string): string =>
  new Intl.DateTimeFormat(undefined, {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(value))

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

const CommsQueue = ({ selectedId }: { selectedId?: string }) => {
  const { t } = useTranslation('comms')
  const [params, setParams] = useSearchParams()
  const view = readView(params.get('view'))
  const state = readState(params.get('state'))
  const endpointId = params.get('endpoint') ?? ''
  const search = params.get('search') ?? ''
  const [searchInput, setSearchInput] = useState(search)
  useEffect(() => setSearchInput(search), [search])
  const filters = useMemo(() => ({
    view,
    ...(state ? { state } : {}),
    ...(endpointId ? { endpointId } : {}),
    ...(search ? { search } : {}),
  }), [endpointId, search, state, view])
  const conversations = useCommsConversations(filters)
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? []
  const endpoints = useCommsEndpoints()
  const sync = useSyncCommsEndpoint()
  const selectedEndpoint = endpoints.data?.endpoints.find((item) => item.id === endpointId)
  const setFilter = (key: string, value: string) => {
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

  return (
    <aside className="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] md:w-[260px] md:shrink-0">
      <div className="shrink-0 space-y-3 border-b border-[color:var(--sep)] px-3 py-3">
        <form className="flex gap-2" onSubmit={submitSearch}>
          <input
            aria-label={t('search.label')}
            className="admin-input min-w-0 flex-1"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('search.placeholder')}
            type="search"
            value={searchInput}
          />
          <button className="admin-btn-secondary" type="submit">{t('search.action')}</button>
        </form>
        <div className="flex gap-2">
          <select
            aria-label={t('filters.state')}
            className="admin-input min-w-0 flex-1"
            onChange={(event) => setFilter('state', event.target.value)}
            value={state}
          >
            <option value="">{t('filters.allStates')}</option>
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
        {selectedEndpoint?.canSync ? (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]">{selectedEndpoint.address}</span>
            <button
              className="admin-btn-secondary"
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
                endpointLabel={endpoints.data?.endpoints.find((item) => item.id === conversation.endpointId)?.label}
                key={conversation.id}
                queryString={queryString}
                selected={selectedId === conversation.id}
              />
            ))}
            {conversations.hasNextPage ? (
              <button
                className="admin-btn-secondary mx-3 my-3"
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
    </aside>
  )
}

const CommsQueueRow = ({ conversation, endpointLabel, queryString, selected }: {
  conversation: CommsConversation
  endpointLabel?: string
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
        <CustomerIdentityTile name={conversation.customerLabel || t('queue.unknownCustomer')} />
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
            <span className="truncate">{endpointLabel ?? t('queue.accountUnavailable')}</span>
            <span className="truncate">{conversation.assignedUserLabel ?? t('reader.unassigned')}</span>
          </div>
        </div>
      </div>
    </Link>
  )
}

const CommsReader = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const location = useLocation()
  const detail = useCommsConversation(id)
  const mutation = useCommsMutation(id)
  const assignees = useCommsAssignees(id, Boolean(detail.data?.conversation.permissions.canAssign))
  const conversation = detail.data?.conversation
  const [actionError, setActionError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setActionError('')
    try { await action() } catch { setActionError(t('reader.actionError')) }
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <QueryState
        errorLabel={t('reader.error')}
        loadingLabel={t('reader.loading')}
        query={detail}
      >
        {() => conversation ? (
          <>
            <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <CustomerIdentityTile name={conversation.customerLabel || t('queue.unknownCustomer')} size={36} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[color:var(--tx)]">
                      {conversation.customerLabel || t('queue.unknownCustomer')}
                    </div>
                    <div className="truncate text-xs text-[color:var(--tx3)]">{conversation.topic}</div>
                  </div>
                </div>
                <span className="text-xs text-[color:var(--tx3)]">{t(`states.${conversation.state}`)}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Link
                  className="admin-btn-secondary"
                  to={`/comms/conversations/${encodeURIComponent(id)}/client${location.search}`}
                >
                  {t('reader.customerDetails')}
                </Link>
                {conversation.permissions.canClaim && !conversation.assignedUserId ? (
                  <button className="admin-btn-secondary" onClick={() => void run(() => mutation.claim.mutateAsync(conversation.revision))} type="button">
                    {t('reader.claim')}
                  </button>
                ) : null}
                {conversation.permissions.canAssign ? (
                  <select
                    aria-label={t('reader.assignee')}
                    className="admin-input"
                    disabled={mutation.update.isPending || assignees.isLoading}
                    onChange={(event) => void run(() => mutation.update.mutateAsync({
                      assignedUserId: event.target.value || null,
                      expectedRevision: conversation.revision,
                    }))}
                    value={conversation.assignedUserId ?? ''}
                  >
                    <option value="">{t('reader.unassigned')}</option>
                    {(assignees.data?.assignees ?? []).map((person) => (
                      <option key={person.id} value={person.id}>{person.displayName}</option>
                    ))}
                  </select>
                ) : null}
                {conversation.permissions.canUpdateState && !conversation.oldestNeedsReplyAt && (
                  conversation.state === 'needs_reply' || conversation.state === 'waiting_on_customer'
                ) ? (
                  <button
                    className="admin-btn-secondary"
                    disabled={mutation.update.isPending}
                    onClick={() => void run(() => mutation.update.mutateAsync({
                      expectedRevision: conversation.revision,
                      state: 'resolved',
                    }))}
                    type="button"
                  >
                    {t('reader.resolve')}
                  </button>
                ) : null}
              </div>
              {actionError ? <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">{actionError}</p> : null}
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-[var(--page-gutter)] py-4">
              {(detail.data?.messages ?? []).length === 0 ? (
                <p className="text-sm text-[color:var(--tx3)]">{t('reader.noMessages')}</p>
              ) : (detail.data?.messages ?? []).map((message) => (
                <div
                  className={`flex ${message.kind === 'outbound' ? 'justify-end' : message.kind === 'note' ? 'justify-center' : 'justify-start'}`}
                  key={message.id}
                >
                  <article className={`min-w-0 max-w-[82%] rounded-xl px-3 py-2 ${message.kind === 'note' ? 'border border-dashed border-[color:var(--sep)] bg-[color:var(--sb)]' : message.kind === 'outbound' ? 'bg-[color:var(--overlay)]' : 'bg-[color:var(--panel)]'}`}>
                    <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-[color:var(--tx3)]">
                      <span>{message.authorLabel ?? t('messages.unknownAuthor')} · {t(`messages.${message.kind}`)}</span>
                      <time dateTime={message.occurredAt} title={dateLabel(message.occurredAt)}>
                        {messageDateLabel(message.occurredAt)}
                      </time>
                    </div>
                    <p className="break-words whitespace-pre-wrap text-sm text-[color:var(--tx)]">{message.body}</p>
                    {message.deliveryState ? (
                      <div className="mt-1 text-xs text-[color:var(--tx3)]">{t(`delivery.${message.deliveryState}`)}</div>
                    ) : null}
                    {conversation.permissions.canUpdateState && message.kind === 'inbound'
                      && (message.replyDisposition === 'needs_reply'
                        || message.replyDisposition === 'no_reply_needed') ? (
                        <button
                          className="mt-2 text-xs font-semibold text-[color:var(--accent)] underline"
                          disabled={mutation.disposition.isPending}
                          onClick={() => void run(() => mutation.disposition.mutateAsync({
                            expectedRevision: conversation.revision,
                            messageId: message.id,
                            reverse: message.replyDisposition === 'no_reply_needed',
                          }))}
                          type="button"
                        >
                          {message.replyDisposition === 'no_reply_needed'
                            ? t('reader.restoreReplyNeeded') : t('reader.noReplyNeeded')}
                        </button>
                    ) : null}
                  </article>
                </div>
              ))}
            </div>
            <CommsConversationComposer conversation={conversation} messages={detail.data?.messages ?? []} />
          </>
        ) : null}
      </QueryState>
    </section>
  )
}

export const CommsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const { pathname } = useLocation()
  const layout = useNavigationLayout()
  const customerContextOpen = Boolean(id && pathname.endsWith('/client'))
  const contextDetail = useCommsConversation(customerContextOpen ? id : undefined)
  const showQueue = !id || layout === 'split'
  if (customerContextOpen && layout === 'single' && id) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        <ScreenHeader title={t('reader.customerDetails')} />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <CustomerContextPanel
            canLink={contextDetail.data?.conversation.permissions.canAssign ?? false}
            conversationId={id}
          />
        </div>
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader title={id ? t('reader.title') : t('navigation.inbox')} />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? <CommsQueue selectedId={id} /> : null}
        {id ? <CommsReader id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : null}
        {customerContextOpen && id ? (
          <aside className="absolute inset-y-0 right-0 z-10 w-[min(360px,100%)] overflow-y-auto border-l border-[color:var(--sep)] bg-[color:var(--panel)] p-4 shadow-xl 2xl:relative 2xl:z-auto 2xl:w-[300px] 2xl:shrink-0 2xl:shadow-none">
            <CustomerContextPanel
              canLink={contextDetail.data?.conversation.permissions.canAssign ?? false}
              conversationId={id}
            />
          </aside>
        ) : null}
      </div>
    </div>
  )
}
