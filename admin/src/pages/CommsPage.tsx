import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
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
import { draftKey, useDraft } from '../navigation/useDraft'

const VIEWS: CommsView[] = ['mine', 'unassigned', 'all']
const STATES: CommsState[] = ['needs_reply', 'waiting_on_customer', 'snoozed', 'resolved', 'closed']

const readView = (value: string | null): CommsView =>
  VIEWS.find((view) => view === value) ?? 'all'
const readState = (value: string | null): CommsState | '' =>
  STATES.find((state) => state === value) ?? ''

const dateLabel = (value: string | null): string =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''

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
          isEmpty={conversations.data?.conversations.length === 0}
          loadingLabel={t('queue.loading')}
          query={conversations}
        >
          {() => (conversations.data?.conversations ?? []).map((conversation) => (
            <CommsQueueRow
              conversation={conversation}
              endpointLabel={endpoints.data?.endpoints.find((item) => item.id === conversation.endpointId)?.label}
              key={conversation.id}
              queryString={queryString}
              selected={selectedId === conversation.id}
            />
          ))}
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
      <div className="flex items-start justify-between gap-2">
        <span className="truncate text-sm font-semibold text-[color:var(--tx)]">{conversation.customerLabel ?? t('queue.unknownCustomer')}</span>
        <time className="shrink-0 text-xs text-[color:var(--tx3)]" dateTime={conversation.latestMessageAt ?? undefined}>
          {dateLabel(conversation.latestMessageAt)}
        </time>
      </div>
      <div className="mt-1 truncate text-sm text-[color:var(--tx)]">{conversation.topic}</div>
      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[color:var(--tx3)]">
        <span className="truncate">{endpointLabel ?? t('queue.accountUnavailable')}</span>
        <span>{conversation.assignedUserLabel ?? t('reader.unassigned')} · {t(`states.${conversation.state}`)}</span>
      </div>
    </Link>
  )
}

const CommsReader = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const detail = useCommsConversation(id)
  const mutation = useCommsMutation(id)
  const assignees = useCommsAssignees(id, Boolean(detail.data?.conversation.permissions.canAssign))
  const conversation = detail.data?.conversation
  const noteDraft = useDraft(draftKey('comms-note', `${id}:${conversation?.endpointId ?? 'unknown'}`), {
    initial: '',
    local: { debounceMs: 300 },
    isEmpty: (value) => value.trim().length === 0,
    revive: (value) => typeof value === 'string' ? value : null,
  })
  const [actionError, setActionError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setActionError('')
    try { await action() } catch { setActionError(t('reader.actionError')) }
  }
  const postNote = async (event: FormEvent) => {
    event.preventDefault()
    const body = noteDraft.draft.trim()
    if (!body) return
    await run(async () => {
      await mutation.note.mutateAsync(body)
      noteDraft.clear()
    })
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
                <div>
                  <div className="text-sm font-semibold text-[color:var(--tx)]">{conversation.topic}</div>
                  <div className="text-xs text-[color:var(--tx3)]">{conversation.customerLabel ?? t('queue.unknownCustomer')}</div>
                </div>
                <span className="text-xs text-[color:var(--tx3)]">{t(`states.${conversation.state}`)}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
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
                {conversation.permissions.canUpdateState ? (
                  <select
                    aria-label={t('reader.state')}
                    className="admin-input"
                    disabled={mutation.update.isPending}
                    onChange={(event) => void run(() => mutation.update.mutateAsync({
                      expectedRevision: conversation.revision,
                      state: event.target.value as CommsState,
                    }))}
                    value={conversation.state}
                  >
                    {STATES.map((item) => <option key={item} value={item}>{t(`states.${item}`)}</option>)}
                  </select>
                ) : null}
              </div>
              {actionError ? <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">{actionError}</p> : null}
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-[var(--page-gutter)] py-4">
              {(detail.data?.messages ?? []).length === 0 ? (
                <p className="text-sm text-[color:var(--tx3)]">{t('reader.noMessages')}</p>
              ) : (detail.data?.messages ?? []).map((message) => (
                <article
                  className={`rounded-lg border border-[color:var(--sep)] p-3 ${message.kind === 'note' ? 'bg-[color:var(--sb)]' : 'bg-[color:var(--panel)]'}`}
                  key={message.id}
                >
                  <div className="mb-2 flex justify-between gap-2 text-xs text-[color:var(--tx3)]">
                    <span>{message.authorLabel} · {t(`messages.${message.kind}`)}</span>
                    <time dateTime={message.occurredAt}>{dateLabel(message.occurredAt)}</time>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-[color:var(--tx)]">{message.body}</p>
                  {message.deliveryState ? <div className="mt-2 text-xs text-[color:var(--tx3)]">{message.deliveryState}</div> : null}
                </article>
              ))}
            </div>
            {conversation.permissions.canNote ? (
              <form className="shrink-0 border-t border-[color:var(--sep)] bg-[color:var(--panel)] p-3" onSubmit={(event) => void postNote(event)}>
                <label className="mb-1 block text-xs font-semibold text-[color:var(--tx3)]" htmlFor="comms-note">{t('reader.internalNote')}</label>
                <textarea
                  className="admin-input min-h-20 w-full resize-y"
                  id="comms-note"
                  onChange={(event) => noteDraft.setDraft(event.target.value)}
                  placeholder={t('reader.notePlaceholder')}
                  value={noteDraft.draft}
                />
                <div className="mt-2 flex justify-end">
                  <button className="admin-btn-primary" disabled={!noteDraft.draft.trim() || mutation.note.isPending} type="submit">
                    {t('reader.addNote')}
                  </button>
                </div>
              </form>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </section>
  )
}

export const CommsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const layout = useNavigationLayout()
  const showQueue = !id || layout === 'split'
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader title={id ? t('reader.title') : t('navigation.inbox')} />
      <div className="flex min-h-0 flex-1">
        {showQueue ? <CommsQueue selectedId={id} /> : null}
        {id ? <CommsReader id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : null}
      </div>
    </div>
  )
}
