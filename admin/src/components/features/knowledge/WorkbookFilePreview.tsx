import { useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { WorkbookPreview } from '@nessie/schemas'
import { useWorkbookPreview } from '../../../facades/knowledge/workbook-preview'
import type { KnowledgePageRecord, KnowledgeVersionRecord } from '../../../facades/knowledge/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Link } from 'react-router-dom'
import { WorkbookProgressDialog } from './WorkbookProgressDialog'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'

const positiveInteger = (value: string | null, fallback: number, max: number) => {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 && number <= max ? number : fallback
}
const columnName = (index: number): string => {
  let value = index + 1
  let name = ''
  while (value) { name = String.fromCharCode(65 + (value - 1) % 26) + name; value = Math.floor((value - 1) / 26) }
  return name
}

/** The file pane owns the preview and its fixed footer; URL state preserves the selected sheet and rows. */
export const useWorkbookFilePreview = (pageId?: string,
  version?: Pick<KnowledgeVersionRecord, 'id' | 'draftRevision'>, options?: {
  page: KnowledgePageRecord; canWrite: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const { token } = useAuthSession()
  const navigate = useOpenRoute()
  const [progressOpen, setProgressOpen] = useState(false)
  const [downloadPending, setDownloadPending] = useState(false)
  const [downloadError, setDownloadError] = useState(false)
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const sheet = params.get('workbookSheet') || undefined
  const requestedRow = positiveInteger(params.get('workbookRow'), 1, 1_048_576)
  const pageSize = positiveInteger(params.get('workbookRows'), 25, 100)
  const firstRow = Math.floor((requestedRow - 1) / pageSize) * pageSize + 1
  const [rowInput, setRowInput] = useState('')
  const versionId = version?.id
  const draftRevision = version?.draftRevision ?? 0
  const query = useWorkbookPreview(pageId, versionId, { sheet, firstRow, limit: pageSize, draftRevision })
  const data = query.data
  const linked = data?.progress?.state === 'ready' || data?.progress?.state === 'unavailable'
  const selected = data?.sheets.find(candidate => candidate.name === data.sheet)
  const total = selected?.rows
  const worksheetEmpty = total === 0 || Boolean(data && firstRow === 1 && !data.hasMore && data.rows.length === 0)
  const page = Math.floor((firstRow - 1) / pageSize)
  const pageCount = total ? Math.max(1, Math.ceil(total / pageSize)) : page + (data?.hasMore ? 2 : 1)
  // A shared address may point beyond a shorter replacement worksheet.
  // Keep the requested range visible and return to the last page in one press.
  const pastEnd = total != null && firstRow > total && data?.rows.length === 0 && !data.hasMore
  const change = (patch: { sheet?: string | null; firstRow?: number; pageSize?: number }) => {
    setRowInput('')
    setParams(current => {
      const next = new URLSearchParams(current)
      if ('sheet' in patch) {
        if (patch.sheet) next.set('workbookSheet', patch.sheet)
        else next.delete('workbookSheet')
      }
      if (patch.firstRow !== undefined) next.set('workbookRow', String(patch.firstRow))
      if (patch.pageSize !== undefined) next.set('workbookRows', String(patch.pageSize))
      return next
    }, { replace: true, state: location.state })
  }
  const width = Math.min(512, Math.max(selected?.columns ?? 0, ...(data?.rows.map(row => row.cells.length) ?? [0])))
  type Row = WorkbookPreview['rows'][number]
  const progressColumns: DataTableColumn<Row>[] = [
    ...(data?.progress?.state === 'ready' ? [{
      key: 'progress', header: t('workbook.researchStatus'), width: '10rem', render: (row: Row) => row.progress?.status ?? '',
    }, ...(['CRM record URL', 'Research dossier URL'] as const).map((field, index) => ({
      key: field, header: t(index === 0 ? 'workbook.crm' : 'workbook.dossier'), width: '9rem',
      render: (row: Row) => {
        const value = row.progress?.fields[field]
        if (typeof value !== 'string' || !value) return null
        let url: URL
        try { url = new URL(value, window.location.origin) } catch { return null }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
        return url.origin === window.location.origin
          ? <button className="admin-link text-sm" onClick={() => navigate(url.pathname + url.search + url.hash)} type="button">{t('workbook.open')}</button>
          : <a className="admin-link text-sm" href={url.href} rel="noopener noreferrer" target="_blank">{t('workbook.open')}</a>
      },
    }))] : []),
  ]
  const sourceColumns: DataTableColumn<Row>[] = Array.from({ length: width }, (_, index) => ({
    key: String(index), header: columnName(index), width: index === 0 ? '8rem' : '12rem',
    render: (row: Row) => <span className="block max-w-72 truncate">{row.cells[index] ?? ''}</span>,
    title: (row: Row) => row.cells[index] ?? '',
  }))
  const columns: DataTableColumn<Row>[] = [{
    key: 'row', header: t('workbook.row'), width: '5rem', render: row => row.number,
  }, ...sourceColumns.slice(0, 2), ...progressColumns, ...sourceColumns.slice(2)]
  const body = pageId && versionId ? (
    <section aria-label={t('workbook.preview')} className="grid gap-4">
      {data ? (
        <div className="flex flex-wrap items-end gap-3">
          <FormField label={t('workbook.worksheet')}>
            <Select onChange={event => change({ sheet: event.target.value, firstRow: 1 })} value={data.sheet}>
              {data.sheets.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
            </Select>
          </FormField>
          <form className="flex items-end gap-2" onSubmit={event => {
            event.preventDefault()
            change({ firstRow: positiveInteger(rowInput, firstRow, total ?? 1_048_576) })
          }}>
            <FormField label={t('workbook.goToRow')}>
              <Input className="w-28" disabled={worksheetEmpty} inputMode="numeric" max={total ?? 1_048_576} min={1}
                onChange={event => setRowInput(event.target.value)} placeholder={String(firstRow)}
                type="number" value={rowInput} />
            </FormField>
            <button className="admin-button admin-button-secondary" disabled={worksheetEmpty} type="submit">{t('workbook.go')}</button>
          </form>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {data?.progress?.state === 'ready' ? <>
          <Link className="admin-link text-sm" to={`/knowledge-base/spaces/${data.progress.spaceId}/items/${data.progress.pageId}`}>
            {t('workbook.openProgress', { title: data.progress.title })}
          </Link>
          <button className="admin-button admin-button-secondary" disabled={downloadPending} onClick={() => {
            if (!data || !pageId || !versionId) return
            setDownloadError(false)
            setDownloadPending(true)
            void downloadAuthedPath(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/workbook-progress/download?draftRevision=${draftRevision}&sheet=${encodeURIComponent(data.sheet)}`,
              `${options?.page.title.replace(/\.xlsx$/i, '') ?? 'Workbook'}-research-progress.xlsx`, token)
              .catch(() => setDownloadError(true)).finally(() => setDownloadPending(false))
          }} type="button">{t(downloadPending ? 'workbook.preparingCopy' : 'workbook.downloadProgress')}</button>
        </> : null}
        {options?.canWrite && data ? <button className="admin-button admin-button-secondary"
          onClick={() => setProgressOpen(true)} type="button">{t('workbook.linkProgress')}</button> : null}
        {linked ?
          <button className="admin-button admin-button-secondary" onClick={() => void query.refetch()}
            type="button">{t('workbook.refreshProgress')}</button> : null}
      </div>
      {data?.progress?.state === 'unavailable' ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('workbook.progressUnavailable')}</p> : null}
      {downloadError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('workbook.progressDownloadError')}</p> : null}
      <p className="text-sm text-[color:var(--tx3)]">{t('workbook.originalHelp')}</p>
      {data?.progress?.state === 'ready' ? <p className="text-xs text-[color:var(--tx3)]">{t('workbook.progressCopyHelp')}</p> : null}
      {progressOpen && options && versionId && data ? <WorkbookProgressDialog page={options.page} sheet={data.sheet}
        versionId={versionId} draftRevision={draftRevision} onClose={() => setProgressOpen(false)}
        linked={linked} current={data.progress?.state === 'ready' ? data.progress : undefined} /> : null}
      {query.isError ? (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <p className="text-sm text-[color:var(--danger-text)]">{t('workbook.loadError')}</p>
          <button className="admin-button admin-button-secondary" onClick={() => {
            // Only a rejected sheet or range needs a different request. A
            // temporary failure must retry the worksheet and row in the URL.
            if (sheet && query.error instanceof ApiClientError && [400, 413].includes(query.error.status)) {
              change({ sheet: null, firstRow: 1 })
            } else void query.refetch()
          }} type="button">{t('workbook.retry')}</button>
        </div>
      ) : (
        <DataTable columns={columns} empty={t(worksheetEmpty ? 'workbook.empty' : 'workbook.emptyRange')}
          expandable label={t('workbook.preview')} loading={query.isFetching}
          minWidth={`${5 + width * 12}rem`} presentation="embedded" rowKey={row => String(row.number)}
          rows={data?.rows ?? []} skeletonRows={5} viewportClassName="max-h-[60vh]" />
      )}
    </section>
  ) : null
  const range = pastEnd ? t('workbook.emptyRange') : worksheetEmpty ? t('workbook.empty')
    : t(total ? 'workbook.range' : 'workbook.rangeUnknown', {
      first: firstRow, last: Math.min(total ?? 1_048_576, firstRow + pageSize - 1), total,
    })
  const footer = data && pageId && versionId ? (
    <PaginationFooter canNext={data.hasMore} canPrevious={firstRow > 1}
      positionLabel={pastEnd ? common('pagination.emptyOf', { total }) : undefined}
      label={range} maxPageSize={100} onPageChange={next =>
        change({ firstRow: Math.max(1, (pastEnd ? pageCount - 1 : next) * pageSize + 1) })}
      onPageSizeChange={next => change({ pageSize: next, firstRow: 1 })}
      page={page} pageCount={pageCount} pageSize={pageSize} />
  ) : null
  return { body, footer }
}
