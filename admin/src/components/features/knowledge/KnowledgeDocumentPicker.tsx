import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useKnowledgePages, type KnowledgePageRecord, type KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { useSharedWithMe, useKnowledgeRoot, virtualRows } from '../../../facades/knowledge/finder-hooks'

/** Documents remains the owner of source files and result folders. */
export const KnowledgeDocumentPicker = ({
  filterPage, label, mode, onSelect, selectedId, selectedSpaceId, disabled = false, spaceLabel,
}: {
  disabled?: boolean
  filterPage?: (page: KnowledgePageRecord) => boolean
  label: string
  /** The space field's own label, where "<label> space" does not read well. */
  spaceLabel?: string
  mode: 'file' | 'folder' | 'spreadsheet' | 'any'
  onSelect: (selection: { spaceId: string; page?: KnowledgePageRecord }) => void
  selectedId?: string
  selectedSpaceId?: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: finder } = useTranslation('knowledgeFinder')
  const [chosenSpaceId, setSpaceId] = useState<string>()
  const [sharedRoot, setSharedRoot] = useState<string>()
  const spaceId = chosenSpaceId ?? selectedSpaceId ?? ''
  const spaces = usePagedList<KnowledgeSpaceRecord>({ preferenceKey: 'knowledge-document-picker',
    path: '/api/knowledge-base/spaces', queryKey: knowledgeKeys.spaces,
    paramPrefix: `${mode}-spaces-`,
    params: mode === 'any' ? { includePersonal: 'true' } : undefined,
  })
  const roots = useKnowledgeRoot(mode === 'any')
  const projectNames = new Map(mode === 'any'
    ? roots.data?.projects.map((project) => [project.projectId, project.projectName]) ?? [] : [])
  const shared = useSharedWithMe(mode === 'any')
  const sharedRows = mode === 'any' ? virtualRows(shared.data) : []
  const pages = useKnowledgePages(spaceId || undefined, sharedRoot)
  const options = (pages.data ?? []).filter((page) =>
    page.spaceId === spaceId && (!filterPage || filterPage(page))
    && (mode === 'any' ? true : mode === 'folder' ? page.kind === 'folder'
      : mode === 'spreadsheet' ? page.kind === 'spreadsheet' : page.kind === 'file' || page.kind === 'spreadsheet'),
  )
  const optionTitle = (page: KnowledgePageRecord) => {
    if (mode !== 'any') return page.title
    const names = [page.title]
    const seen = new Set([page.id])
    let parentId = page.parentPageId
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const parent = pages.data?.find((entry) => entry.id === parentId)
      if (!parent) break
      names.unshift(parent.title)
      parentId = parent.parentPageId
    }
    return names.join(' / ')
  }
  return (
    <div className="grid gap-3">
      <QueryState errorLabel={t('documentPicker.loadError')} loadingLabel={t('documentPicker.loadingSpaces')} query={spaces.query}>
        {() => <>
          <FormField label={spaceLabel ?? t('documentPicker.space', { label })}>
            <Select disabled={disabled} onChange={(event) => {
              const root = sharedRows.find((row) => `shared:${row.id}` === event.target.value)
              const selectedSpace = root?.home.spaceId ?? event.target.value
              setSpaceId(selectedSpace)
              setSharedRoot(root?.id)
              if (mode === 'folder' || mode === 'any') onSelect({ spaceId: selectedSpace })
            }} value={sharedRoot ? `shared:${sharedRoot}` : spaceId}>
              <option value="">{t('documentPicker.chooseSpace')}</option>
              {spaces.items.map((space) => <option key={space.id} value={space.id}>{projectNames.has(space.projectId) && space.visibility !== 'private'
                ? `${projectNames.get(space.projectId)} / ${space.name}` : space.name}</option>)}
              {sharedRows.length ? <optgroup label={finder('sharedWithMe')}>
                {sharedRows.map((row) => <option key={row.id} value={`shared:${row.id}`}>{row.title}</option>)}
              </optgroup> : null}
            </Select>
          </FormField>
          <PaginationFooter {...spaces} />
          {mode === 'any' && shared.hasNextPage ? <button className="text-sm underline" disabled={disabled || shared.isFetchingNextPage}
            onClick={() => void shared.fetchNextPage()} type="button">{finder('loadMore')}</button> : null}
        </>}
      </QueryState>
      {mode === 'any' ? <QueryState errorLabel={t('documentPicker.loadError')}
        loadingLabel={t('documentPicker.loadingSpaces')} query={shared}>{() => null}</QueryState> : null}
      {spaceId ? <QueryState errorLabel={t('documentPicker.loadError')} loadingLabel={t('documentPicker.loadingDocuments')} query={pages}>
        {() => <FormField label={label}>
          <Select disabled={disabled} onChange={(event) => onSelect({
            spaceId, page: options.find((page) => page.id === event.target.value),
          })} value={selectedId ?? ''}>
            <option value="">{mode === 'folder' ? t('documentPicker.spaceRoot')
              : mode === 'any' ? t('documentPicker.chooseItem') : t('documentPicker.chooseFile')}</option>
            {options.map((page) => <option key={page.id} value={page.id}>{optionTitle(page)}</option>)}
          </Select>
        </FormField>}
      </QueryState> : null}
    </div>
  )
}
