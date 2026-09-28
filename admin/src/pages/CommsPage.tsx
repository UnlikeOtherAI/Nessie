import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { CommsQueueRow } from '../components/features/comms/CommsQueueRow'
import { CommsReaderHeader } from '../components/features/comms/CommsReaderHeader'
import { providerName } from '../components/features/comms/provider-names'
import { CommsConversationComposer } from '../components/features/comms/CommsConversationComposer'
import { CommsTimeline } from '../components/features/comms/CommsTimeline'
import { CustomerContextPanel } from '../components/features/comms/CustomerContextPanel'
import {
  type CommsState,
  type CommsView,
  useCommsConversation,
  useCommsConversations,
  useCommsEndpoints,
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
  const runSync = async (id: string) => {
    try {
      await sync.mutateAsync(id)
    } catch {
      // The mutation's isError state renders the refusal under the filters.
    }
  }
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
        {!selectedId ? <h1 className="text-sm font-semibold text-[color:var(--tx)]">{t('navigation.inbox')}</h1> : null}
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
              <option key={item.id} value={item.id}>
                {t('filters.endpointOption', { provider: providerName(t, item.provider), label: item.label })}
              </option>
            ))}
          </select>
        </div>
        {selectedEndpoint?.canSync ? (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]">{selectedEndpoint.address}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={sync.isPending}
              onClick={() => void runSync(selectedEndpoint.id)}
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
    </aside>
  )
}

const CommsReader = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const detail = useCommsConversation(id)
  const conversation = detail.data?.conversation

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <QueryState
        errorLabel={t('reader.error')}
        loadingLabel={t('reader.loading')}
        query={detail}
      >
        {() => conversation ? (
          <>
            <CommsReaderHeader conversation={conversation} />
            <CommsTimeline
              conversation={conversation}
              latestMessages={detail.data?.messages ?? []}
              nextMessagesCursor={detail.data?.nextMessagesCursor}
            />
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
  const { pathname, search } = useLocation()
  const layout = useNavigationLayout()
  const customerContextOpen = Boolean(id && pathname.endsWith('/client'))
  const contextDetail = useCommsConversation(customerContextOpen ? id : undefined)
  const showQueue = !id || layout === 'split'
  if (customerContextOpen && layout === 'single' && id) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        <ScreenHeader singleLayoutOnly title={t('reader.customerDetails')} />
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
      <ScreenHeader singleLayoutOnly title={id ? t('reader.title') : t('navigation.inbox')} />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? <CommsQueue selectedId={id} /> : null}
        {id ? <CommsReader id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : null}
        {customerContextOpen && id ? (
          <aside className="absolute inset-y-0 right-0 z-[var(--layer-stack)] w-[min(360px,100%)] overflow-y-auto border-l border-[color:var(--sep)] bg-[color:var(--panel)] p-4 shadow-xl xl:relative xl:z-auto xl:w-[300px] xl:shrink-0 xl:shadow-none">
            <Link
              className="admin-button admin-button-secondary admin-button-compact mb-3"
              to={`/comms/conversations/${encodeURIComponent(id)}${search}`}
            >
              {t('reader.closeCustomerDetails')}
            </Link>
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
