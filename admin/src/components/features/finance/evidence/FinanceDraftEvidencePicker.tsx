import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftEvidencePage, FinanceDraftEvidenceQuery, FinanceDraftEvidenceSource,
  FinanceDraftFileMetadata } from '@nessie/schemas'
import { Dialog } from '../../../shared/Dialog'
import { Input, Select } from '../../../shared/FormControls'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'

export type FinanceDraftEvidenceChoice = {
  key: string
  /** Current human-readable context from the owning, authorised source reader. */
  label: string
  source: FinanceDraftEvidenceSource
}
export type FinanceDraftEvidencePickerProps = {
  open: boolean
  /** Host retires this immediately on lease, visibility, mount or identity loss. */
  active: boolean
  sources: readonly FinanceDraftEvidenceChoice[]
  sourceKey: string
  request: FinanceDraftEvidenceQuery | null
  scope: FinanceDraftEvidencePage['scope']
  query: { data?: FinanceDraftEvidencePage; isLoading: boolean; isError: boolean; refetch: () => unknown }
  choosing?: boolean
  selectionFailed?: boolean
  onSourceChange: (key: string) => void
  onSearchChange: (value: string) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onOpenSource?: () => void
  /** Host re-queries this exact attachment before opening the private viewer. */
  onPreview: (file: FinanceDraftFileMetadata) => void
  onClose: () => void
}

/** Controlled view only: no token, API/cache, metadata retention, bytes or financial effects. */
export const FinanceDraftEvidencePicker = (props: FinanceDraftEvidencePickerProps) => {
  const { t } = useTranslation('finance')
  const inputRef = useRef<HTMLInputElement>(null)
  const { request, query, scope } = props
  const source = props.sources.find(choice => choice.key === props.sourceKey)
  const data = query.data
  const current = props.active && props.open && request && source && data && !query.isLoading && !query.isError
    && request.requestId === data.requestId && request.source.kind === source.source.kind
    && request.source.id === source.source.id && data.source.kind === request.source.kind
    && data.source.id === request.source.id && data.search === request.search
    && data.page === request.page && data.pageSize === request.pageSize
    && data.files.every(file => request.attachmentIds.includes(file.id))
    && data.scope.organizationId === scope.organizationId && data.scope.teamId === scope.teamId
    && data.scope.actorId === scope.actorId ? data : undefined
  const pageCount = Math.max(1, Math.ceil((current?.total ?? 0) / (request?.pageSize ?? 25)))
  if (!props.active) return null
  return <Dialog open={props.open} onClose={props.onClose} title={t('evidence.title')} size="lg"
    initialFocusRef={inputRef} footer={<div data-nessie-private>
      {current && request ? <PaginationFooter canNext={request.page + 1 < pageCount}
        canPrevious={request.page > 0} label={t('evidence.resultCount', { count: current.total })}
        page={request.page} pageCount={pageCount} pageSize={request.pageSize}
        onPageChange={props.onPageChange} onPageSizeChange={props.onPageSizeChange} /> : null}
    </div>}>
    {props.open ? <div className="grid min-w-0 gap-4" data-nessie-private>
      <p className="text-sm text-[color:var(--tx2)]">{t('evidence.explanation')}</p>
      {props.sources.length ? <>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            {t('evidence.source')}
            <Select disabled={props.choosing} value={props.sourceKey}
              onChange={event => props.onSourceChange(event.target.value)}>
              <option value="">{t('evidence.chooseSource')}</option>
              {props.sources.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
            </Select>
          </label>
          <label className="grid gap-1 text-sm">
            {t('evidence.search')}
            <Input ref={inputRef} type="search" maxLength={120} value={request?.search ?? ''}
              disabled={!source || props.choosing} onChange={event => props.onSearchChange(event.target.value)} />
          </label>
        </div>
        {source ? <QueryState query={{ isError: query.isError,
          isLoading: query.isLoading || (!query.isError && !current), refetch: query.refetch }}
          loadingLabel={t('evidence.loading')} errorLabel={t('evidence.error')}
          isEmpty={current?.files.length === 0} emptyLabel={t('evidence.empty')}>
          {() => <RowList label={t('evidence.title')}>
            {current?.files.map(file => <Row key={file.id} title={file.filename} wrapTitle
              subtitle={t('evidence.fileDetails', { mime: file.mime, bytes: file.sizeBytes })}
              disabled={props.choosing} onClick={() => { if (!props.choosing) props.onPreview(file) }}
              ariaLabel={t('evidence.previewNamed', { name: file.filename, mime: file.mime, bytes: file.sizeBytes })}>
              <span className="mt-1 block text-sm text-[color:var(--accent)]">{t('evidence.previewFile')}</span>
            </Row>)}
          </RowList>}
        </QueryState> : <p className="text-sm text-[color:var(--tx2)]">{t('evidence.chooseSource')}</p>}
      </> : <p className="text-sm text-[color:var(--tx2)]">{t('evidence.noSource')}</p>}
      {source && props.onOpenSource ? <button type="button" disabled={props.choosing}
        className="admin-button admin-button-secondary min-h-11 justify-self-start" onClick={props.onOpenSource}>
        {t('evidence.openSource')}</button> : null}
      {props.choosing ? <p role="status">{t('evidence.checking')}</p> : null}
      {props.selectionFailed ? <p role="alert">{t('evidence.selectionFailed')}</p> : null}
      <p className="text-xs text-[color:var(--tx3)]">{t('evidence.withheld')}</p>
    </div> : null}
  </Dialog>
}
