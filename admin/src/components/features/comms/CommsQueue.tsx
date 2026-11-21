import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsConversationSort } from '@nessie/schemas'

import { AddChannelDialog } from './AddChannelDialog'
import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../shared/ColumnEdgeResizer'
import { EmptyState } from '../../shared/EmptyState'
import { QueryState } from '../../shared/QueryState'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  useCommsConversations,
  useCommsEndpoints,
  useSyncCommsEndpoint,
} from '../../../facades/comms/hooks'
import { useCommsStages, useCommsOverviewTeam } from '../../../facades/comms/overview'
import { salesStageText } from './sales-stage-text'
import { ReplacementStageLink } from './ReplacementStageLink'
import { retainCommsReadAfterError } from '../../../facades/comms/refresh'
import { useCommsTeams } from '../../../facades/comms/teams'
import { useNow } from '../../../hooks/useNow'
import {
  commsInboxCriteria,
  commsInboxListFilters,
  readInboxState,
  readInboxView,
  type CommsInboxCriterion,
  type CommsInboxState,
} from './inbox-criteria'
import { loadInboxSort, storeInboxSort } from './inbox-sort'
import { CommsInboxChips } from './CommsInboxChips'
import { CommsQueueHeader } from './CommsQueueHeader'
import { CommsQueueRow } from './CommsQueueRow'
import { NewCommsConversation } from './NewCommsConversation'
import { useSmsInboxAccess } from '../../../facades/sms/inbox-access'

/**
 * The Inbox queue (docs/plans/2026-09-28-comms/inbox.md §2). Its criteria are
 * the URL — view, state, unreplied, account, team, assignee, contact, stage and search — so a count
 * anywhere in Clients opens exactly the rows it counted, with every narrowing
 * on screen; its order is this browser's remembered preference. `resize` is
 * present when the page measured that a reader fits beside the queue: the
 * queue is then a drag-resizable column (`inbox-columns.ts`). Without it the
 * queue takes the whole allocation.
 */
export const CommsQueue = ({ resize, selectedId }: { resize?: ColumnEdgeResize; selectedId?: string }) => {
  const { t } = useTranslation('comms')
  const { t: sales } = useTranslation('commsOutbox')
  const [params, setParams] = useSearchParams()
  const queryString = params.toString()
  const criteria = commsInboxCriteria(queryString)
  const view = readInboxView(criteria.view)
  const state = readInboxState(criteria.state)
  const [sort, setSort] = useState<CommsConversationSort>(loadInboxSort)
  const filters = useMemo(() => {
    const selection = commsInboxCriteria(queryString)
    const filters = commsInboxListFilters(selection, sort)
    if (!selection.lifecycle) filters.groupBy = 'sender'
    return filters
  }, [queryString, sort])
  const conversations = useCommsConversations(filters)
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? []
  const salesStage = rows.find(row => row.lifecycle?.key === criteria.lifecycle)?.lifecycle
  const refreshFailed = retainCommsReadAfterError(conversations)
  const endpoints = useCommsEndpoints()
  const { teams } = useCommsTeams()
  const roster = useCommsOverviewTeam(criteria.team ?? '', Boolean(criteria.assignee))
  // A stage chip names its stage as the team's CRM lists it: off a row it
  // narrowed the queue to, else off the stage list the menu reads too.
  const stageList = useCommsStages(criteria.team ?? '', Boolean(criteria.stage))
  const stageLabel = rows.find((row) => row.lifecycle?.key === criteria.stage)?.lifecycle?.label
    ?? (stageList.data?.state === 'ready'
      ? stageList.data.stages.find((stage) => stage.key === criteria.stage)?.label : undefined)
  const sync = useSyncCommsEndpoint()
  const now = useNow(60_000)
  const selectedEndpoint = endpoints.data?.endpoints.find((item) => item.id === criteria.endpoint)
  const setFilter = (key: CommsInboxCriterion, value: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  }
  const chooseSort = (next: CommsConversationSort) => {
    storeInboxSort(next)
    setSort(next)
  }
  const chooseState = (next: CommsInboxState) => setFilter('state', next === 'open' ? '' : next)
  // The shared page header owns the title and assistant doorway at every width.
  // Why the queue is empty is three different facts with three different next
  // moves: no channel exists yet, the narrowing excluded everything, or there
  // is simply nothing waiting (interface.md §4).
  const isAdmin = useIsOrganizationAdmin()
  useSmsInboxAccess(selectedEndpoint?.provider === 'sms' ? selectedEndpoint.id : undefined,
    isAdmin && !selectedEndpoint?.canReply)
  const senders = selectedEndpoint ? ['sms', 'email'].includes(selectedEndpoint.provider) ? [selectedEndpoint] : []
    : endpoints.data?.endpoints.filter((endpoint) => ['sms', 'email'].includes(endpoint.provider)
      && endpoint.canReply) ?? []
  const [addingChannel, setAddingChannel] = useState(false)
  const noChannels = endpoints.isSuccess && endpoints.data.endpoints.length === 0
  const narrowed = Boolean(
    criteria.endpoint || criteria.team || criteria.assignee || criteria.contact || criteria.stage
      || criteria.lifecycle || criteria.search
    || (criteria.state && criteria.state !== 'open') || criteria.unreplied === 'true' || view !== 'all',
  )
  const empty = noChannels ? (
    <EmptyState
      action={isAdmin ? (
        <button className="admin-button admin-button-primary admin-button-compact"
          onClick={() => setAddingChannel(true)} type="button">
          {t('queue.noChannelsAction')}
        </button>
      ) : undefined}
      className="m-3"
    >
      {isAdmin ? t('queue.noChannels') : `${t('queue.noChannels')} ${t('queue.noChannelsAskAdmin')}`}
    </EmptyState>
  ) : (
    <EmptyState className="m-3">{narrowed ? t('queue.empty') : t('queue.nothingWaiting')}
      {criteria.lifecycle && <ReplacementStageLink stageKey={criteria.lifecycle} open={key => setFilter('lifecycle', key)} />}
    </EmptyState>
  )

  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <CommsQueueHeader
        actions={<NewCommsConversation key={selectedEndpoint?.id ?? 'all'} senders={senders} />}
        onSearch={(value) => setFilter('search', value)}
        onSort={chooseSort}
        onState={chooseState}
        onUnreplied={(on) => setFilter('unreplied', on ? 'true' : '')}
        search={criteria.search ?? ''}
        sort={sort}
        state={state}
        unreplied={criteria.unreplied === 'true'}
        view={t(`views.${view}`)}
      />
      <CommsInboxChips
        criteria={criteria}
        onRemove={(criterion) => setFilter(criterion, '')}
        sources={{
          contactLabel: rows.find((row) => row.contactId === criteria.contact)?.customerLabel,
          endpoints: endpoints.data?.endpoints ?? [],
          members: roster.data?.members ?? [],
          stageLabel,
          lifecycleLabel: salesStage ? salesStageText(sales, salesStage, 'label') : undefined,
          teams,
        }}
      />
      {/* A queue narrowed to one channel leads back to that channel's own page,
          where it is set up (a website chat is designed there). */}
      {selectedEndpoint ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--sep)] px-3 py-1.5">
          <span className="min-w-0 truncate text-xs text-[color:var(--tx3)]">{selectedEndpoint.address}</span>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              className="admin-button admin-button-secondary admin-button-compact"
              to={`/comms/accounts/${encodeURIComponent(selectedEndpoint.id)}`}
            >
              {t('queue.channelSettings')}
            </Link>
            {selectedEndpoint.canSync ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={sync.isPending}
                onClick={() => sync.mutate(selectedEndpoint.id)}
                type="button"
              >
                {sync.isPending ? t('sync.running') : t('sync.action')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {sync.isError ? <p role="alert" className="px-3 py-1 text-xs text-[color:var(--danger-text)]">{t('sync.error')}</p> : null}
      {refreshFailed ? <QueryState className="shrink-0 px-3 py-2" errorLabel={t('queue.refreshFailed')}
        loadingLabel={t('queue.loading')} query={conversations}>{() => null}</QueryState> : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        <QueryState
          // A stage is read from the CRM, so a failure under one is the CRM's.
          errorLabel={criteria.stage || criteria.lifecycle ? t('queue.stageError') : t('queue.error')}
          loadingLabel={t('queue.loading')}
          query={{ ...conversations, isError: conversations.isError && !refreshFailed }}
        >
          {() => rows.length === 0 ? empty : <>
            {rows.map((conversation) => (
              <CommsQueueRow
                conversation={conversation}
                key={conversation.id}
                now={now}
                queryString={queryString}
                selected={selectedId === conversation.id || Boolean(conversation.senderIdentityId
                  && params.get('sender') === conversation.senderIdentityId)}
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
      <AddChannelDialog
        availableMailboxes={endpoints.data?.availableMailboxes ?? []}
        onClose={() => setAddingChannel(false)}
        open={addingChannel}
      />
    </aside>
  )
}
