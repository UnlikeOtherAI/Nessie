import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import type { CommsCustomerImportBatch, CommsCustomerImportRow } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { importContextLost, importErrorKey, importCodeKey } from '../../../../facades/comms-customer-imports/errors'
import { useImportReceiptPage } from '../../../../facades/comms-customer-imports/useCustomerImport'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { FormError } from '../../../shared/FormActions'
import { PaginationFooter } from '../../../shared/PaginationFooter'

export const ImportReceipts = ({ batch, busy, onContextLost, onRetry, scope, validation = false }: {
  batch: CommsCustomerImportBatch
  busy: boolean
  onContextLost: (failure: unknown) => void
  onRetry: (ordinal: number) => Promise<void>
  scope: string
  validation?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = usePageSizePreference('import-receipts')
  const [trail, setTrail] = useState<number[]>([0])
  const query = useImportReceiptPage(scope, batch.id, trail[page] ?? 0, pageSize)
  // A deliberate row replay changes a receipt; show the provider's fresh read.
  const { refetch } = query
  useEffect(() => { void refetch() }, [batch, refetch])
  useEffect(() => {
    if (query.isError && importContextLost(query.error)) onContextLost(query.error)
  }, [onContextLost, query.error, query.isError])
  const data = query.data
  const rows = validation ? data?.validation?.rows ?? [] : data?.rows ?? []
  const counts = validation ? batch.validation?.counts ?? batch.counts : batch.counts
  const cursor = validation ? data?.validation?.nextRowCursor : data?.nextRowCursor
  const pageCount = Math.max(1, Math.ceil(counts.total / pageSize))
  const columns: DataTableColumn<CommsCustomerImportRow>[] = [
    { key: 'ordinal', header: t('import.sourceRow'), width: '6rem', render: (row) => row.ordinal },
    { key: 'outcome', header: t('import.outcome'), render: (row) => (
      <div className="grid gap-1">
        <span>{t(validation && row.outcome === 'pending' ? 'import.outcomes.valid' : `import.outcomes.${row.outcome}`)}</span>
        {row.code ? <span className="text-xs text-[color:var(--tx3)]">
          {t(importCodeKey(row.code))}{row.propertyKey ? ` · ${batch.properties.find((property) => property.key === row.propertyKey)?.label ?? row.propertyKey}` : ''}
        </span> : null}
      </div>
    ) },
    { key: 'record', header: t('import.record'), width: '9rem', render: (row) => row.recordKey ? (
      <Link className="text-[color:var(--lnk)] hover:underline"
        to={`/comms/customers/${row.recordKey.provider}/${encodeURIComponent(row.recordKey.teamId)}/${encodeURIComponent(row.recordKey.recordId)}`}>
        {t('import.openRecord')}
      </Link>
    ) : !validation && row.retryEligible ? (
      <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
        onClick={() => void onRetry(row.ordinal)} type="button">{t('import.retryRow')}</button>
    ) : null },
  ]
  return (
    <div className="grid min-w-0 gap-0">
      <FormError>{query.isError ? t(importErrorKey(query.error)) : undefined}</FormError>
      {query.isError ? (
        <button className="admin-button admin-button-secondary justify-self-start" onClick={() => void query.refetch()} type="button">
          {t('import.retry')}
        </button>
      ) : (
        <DataTable columns={columns} expandable={false} label={t(validation ? 'import.validationRows' : 'import.resultsRows')}
          layout="fixed" loading={query.isLoading} rowKey={(row) => String(row.ordinal)} rows={rows} />
      )}
      <PaginationFooter canNext={cursor != null && !query.isFetching} canPrevious={page > 0 && !query.isFetching}
        label={t('import.rowRange', { from: rows[0]?.ordinal ?? 0, to: rows.at(-1)?.ordinal ?? 0, total: counts.total })}
        onPageChange={(next) => {
          if (next > page && cursor != null) setTrail((previous) => [...previous.slice(0, page + 1), cursor])
          setPage(next)
        }} onPageSizeChange={(next) => { setPageSize(next); setPage(0); setTrail([0]) }}
        page={page} pageCount={pageCount} pageSize={pageSize} />
    </div>
  )
}
