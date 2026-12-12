import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DOCUMENT_SOURCE_MAX_BYTES } from '@nessie/schemas'
import type { DocumentContentController } from '../../../facades/knowledge/document-content'
import { Input } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { MessageMarkdown } from '../../shared/MessageMarkdown'

const excerpt = (text: string, query: string): string => {
  const at = Math.max(0, text.toLowerCase().indexOf(query.toLowerCase()) - 100)
  return `${at ? '…' : ''}${text.slice(at, at + 350)}${at + 350 < text.length ? '…' : ''}`
}

export const ReadableFilePreview = ({ controller, fallback }: {
  controller: DocumentContentController; fallback: ReactNode
}) => {
  const { t } = useTranslation('knowledgeContent')
  const searchId = useId()
  const { result, selection, patch } = controller
  if (result.unsupported) return <>{fallback}</>
  if (result.tooLarge) return <EmptyState>{t('readablePreview.tooLarge', { limit: DOCUMENT_SOURCE_MAX_BYTES / 1024 / 1024 })}</EmptyState>
  return <QueryState loadingVariant="detail" query={{ ...result, refetch: controller.retry }}
    errorLabel={t('readablePreview.loadFailed')} loadingLabel={t('loadingPreview')}>
    {() => {
      const contents = result.data!
      if (contents.status === 'ready' && !contents.totalSections) {
        return <EmptyState>{t('readablePreview.noText')}</EmptyState>
      }
      const pending = contents.status === 'queued' || contents.status === 'processing'
      return <section aria-label={t('readablePreview.title')} data-testid="readable-file-preview">
        <p className="mb-4 text-sm text-[color:var(--tx3)]">{t('readablePreview.layoutNote')}</p>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <form className="min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={event => { event.preventDefault(); controller.search() }}>
            <label className="mb-1 block text-xs text-[color:var(--tx2)]" htmlFor={searchId}>
              {t('readablePreview.searchLabel')}
            </label>
            <div className="flex gap-2">
              <Input id={searchId} type="search" maxLength={300} value={selection.draft}
                onChange={event => patch({ draft: event.target.value })} />
              <button className="admin-button admin-button-secondary" type="submit">{t('readablePreview.search')}</button>
            </div>
          </form>
          {!selection.query && contents.totalSections > 1 ? <form className="flex items-end gap-2"
            onSubmit={event => { event.preventDefault(); controller.openPart(Number(selection.jump) - 1) }}>
            <label className="block text-xs text-[color:var(--tx2)]">
              <span className="mb-1 block">{t('readablePreview.part')}</span>
              <Input aria-label={t('readablePreview.part')} className="w-24" type="number" min={1}
                max={contents.totalSections} value={selection.jump} required
                onChange={event => patch({ jump: event.target.value })} />
            </label>
            <button className="admin-button admin-button-secondary" type="submit">{t('readablePreview.go')}</button>
          </form> : null}
        </div>
        {pending ? <p aria-live="polite" className="mb-4 text-sm text-[color:var(--tx3)]">
          {t('readablePreview.preparing', { count: contents.totalSections })}
        </p> : null}
        {contents.status === 'failed' ? <div className="mb-4 text-sm" role="alert">
          <p>{t('readablePreview.failed')}</p>
          <button className="admin-button admin-button-secondary mt-2" onClick={controller.retry} type="button">
            {t('readablePreview.retry')}
          </button>
        </div> : null}
        {!contents.sections.length && contents.status === 'ready' ? <EmptyState>
          {selection.query ? t('readablePreview.noMatches') : t('readablePreview.noText')}
        </EmptyState> : null}
        {selection.query ? <div className="space-y-5">
          {contents.totalMatches ? <p className="text-sm text-[color:var(--tx3)]">
            {t('readablePreview.matchCount', { count: contents.totalMatches })}</p> : null}
          {contents.sections.map(part => <div key={part.index}>
            <button className="admin-button admin-button-secondary mb-2" type="button"
              onClick={() => controller.openPart(part.index)}>{t('readablePreview.openPart', { number: part.index + 1 })}</button>
            <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx2)]">{part.matchExcerpt ?? excerpt(part.text, selection.query)}</p>
          </div>)}
        </div> : contents.sections.map(part => <article className="kb-reader break-words [&_p]:whitespace-pre-wrap" key={part.index}>
          <MessageMarkdown allowRemoteImages={false} renderInlineText={inline => inline}>{part.text}</MessageMarkdown>
        </article>)}
      </section>
    }}
  </QueryState>
}

export const ReadableFilePagination = ({ controller }: { controller: DocumentContentController }) => {
  const { t } = useTranslation('knowledgeContent')
  const { result, selection } = controller
  if (!result.data || result.unsupported) return null
  const count = selection.query ? Math.ceil((result.data.totalMatches ?? 0) / 10) : result.data.totalSections
  const page = selection.query ? selection.searchPage : selection.section
  return <PaginationFooter className="mb-24" canNext={page + 1 < count} canPrevious={page > 0}
    label={selection.query ? t('readablePreview.matchCount', { count: result.data.totalMatches ?? 0 }) : ''}
    positionLabel={selection.query ? undefined : t('readablePreview.partPosition', { number: page + 1, count })}
    page={page} pageCount={Math.max(1, count)} pageSize={selection.query ? 10 : 1} showPageSize={false}
    onPageSizeChange={() => undefined} onPageChange={next => selection.query
      ? controller.patch({ searchPage: next }) : controller.openPart(next)} />
}
