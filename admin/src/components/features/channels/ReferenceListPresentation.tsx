import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readReferenceList, type ReferenceListDetail, type ReferenceListMarker, type ReferenceListRow } from '@nessie/schemas'
import { crmRecordPath } from '../../../facades/comms-crm/records'
import { referenceListKeys } from '../../../facades/channels/keys'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { Dialog } from '../../shared/Dialog'
import { CrmReadOnlyValue } from '../comms/crm-records/CrmReadOnlyValue'

const PAGE_SIZE = 5
const detailPath = (detail: ReferenceListDetail): string => {
  if (detail.kind === 'crm') return crmRecordPath(detail.scope, detail.id)
  if (detail.kind === 'email') return `/admin/agents/${encodeURIComponent(detail.agentId)}/mailbox?`
    + new URLSearchParams({ conversation: detail.conversationId, message: detail.id })
  return `/knowledge-base/spaces/${encodeURIComponent(detail.spaceId)}?` + new URLSearchParams({ pageId: detail.id })
}

export const ReferenceListPresentation = ({ metadata, messageId }: { metadata: unknown; messageId: string }) => {
  const marker = readReferenceList(metadata)
  const viewer = useTeamContentContext()
  return marker && viewer.key ? <ReferenceList key={viewer.generation + messageId} kind={marker.kind}
    messageId={messageId} generation={viewer.generation} /> : null
}

const ReferenceList = ({ kind, messageId, generation }: {
  kind: ReferenceListMarker['kind']; messageId: string; generation: string
}) => {
  const { t } = useTranslation(['channels', 'common'])
  const api = useApiClient()
  const cache = useQueryClient()
  const navigate = useOpenRoute()
  const [requestedPage, setPage] = useTranscriptRowState(`references:${generation}:page`, 0)
  const [selected, setSelected] = useState<string | null>(null)
  const url = `/api/messages/${encodeURIComponent(messageId)}/reference-list`
  const queryKey = referenceListKeys.list(generation, kind, messageId)
  const list = useQuery({ queryKey, queryFn: () => api.get<ReferenceListRow[]>(url),
    gcTime: 0, staleTime: 0, retry: false, refetchOnMount: 'always' })
  const detail = useQuery({
    queryKey: referenceListKeys.detail(generation, kind, messageId, selected), enabled: selected !== null,
    queryFn: () => api.get<ReferenceListDetail>(url + '?' + new URLSearchParams({ item: selected! })),
    // Folder grants can change on an ancestor, and a provider can revoke CRM
    // access without a Nessie event. Recheck only the detail on screen.
    refetchInterval: selected ? 30_000 : false, refetchIntervalInBackground: false,
    gcTime: 0, staleTime: 0, retry: false, refetchOnMount: 'always' })
  const refreshList = list.refetch
  useEffect(() => {
    if (!selected || !(detail.error instanceof ApiClientError) || ![403, 404].includes(detail.error.status)) return
    const key = referenceListKeys.list(generation, kind, messageId)
    if (!cache.getQueryData<ReferenceListRow[]>(key)?.some(row => row.id === selected)) return
    cache.setQueryData<ReferenceListRow[]>(key, rows => rows?.filter(row => row.id !== selected))
    void refreshList()
  }, [cache, detail.error, generation, kind, messageId, selected, refreshList])
  const rows = list.isSuccess ? list.data : []
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const page = Math.min(requestedPage, pageCount - 1)
  const active = detail.isSuccess && (detail.isFetchedAfterMount || detail.fetchStatus === 'idle') && detail.data.id === selected
    && rows.some(row => row.id === selected)
    ? detail.data : null
  const close = () => { setSelected(null); void list.refetch() }
  const title = t(`referenceList.${kind}`)

  return <ChatCardShell className="grid gap-2" testId="reference-list">
    <header className="flex items-baseline gap-2">
      <strong className="text-sm">{title}</strong>
      {list.isSuccess && rows.length > 0 ? <span className="text-xs tabular-nums">{rows.length}</span> : null}
    </header>
    {list.isPending ? <span role="status">{t('common:loading')}</span> : list.isError ? (
      <div role="alert">{t('referenceList.unavailable')}{' '}
        <button className="underline" onClick={() => void list.refetch()} type="button">{t('common:retry')}</button>
      </div>
    ) : rows.length === 0 ? <span>{t('referenceList.empty')}</span> : (
      <ul className="grid list-none gap-1 p-0">
        {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row => <li key={row.id}>
          <button className="flex w-full items-center justify-between gap-3 rounded px-2 py-1.5 text-start text-sm hover:bg-[var(--overlay-weak)]"
            onClick={() => { setSelected(row.id); void list.refetch() }} type="button">
            <span className="truncate">{row.title || t('referenceList.untitled')}</span><span aria-hidden="true">›</span>
          </button>
        </li>)}
      </ul>
    )}
    {pageCount > 1 && <div className="flex items-center gap-2">
      <button className="admin-button admin-button-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}
        type="button">{t('common:pagination.previous')}</button>
      <span className="text-xs">{t('common:pagination.pageOf', { page: page + 1, total: pageCount })}</span>
      <button className="admin-button admin-button-secondary" disabled={page + 1 >= pageCount}
        onClick={() => setPage(page + 1)} type="button">{t('common:pagination.next')}</button>
    </div>}
    {selected && <Dialog onClose={close} open size="lg" title={active?.title || title}>
      {active ? <div className="grid gap-4 p-4">
        {active.kind === 'crm' ? <dl className="grid gap-2">
          {active.fields.map(field => <div key={field.label}>
            <dt className="text-xs font-semibold">{field.label}</dt><dd><CrmReadOnlyValue value={field.value} /></dd>
          </div>)}
        </dl> : <p className="whitespace-pre-wrap break-words">{active.text}</p>}
        <button className="admin-button admin-button-secondary justify-self-start" onClick={() => {
          close()
          navigate(detailPath(active))
        }} type="button">{t('common:open')}</button>
      </div> : <p className="p-4" role="status">{detail.isPending || detail.isFetching ? t('common:loading') : t('referenceList.unavailable')}</p>}
    </Dialog>}
  </ChatCardShell>
}
