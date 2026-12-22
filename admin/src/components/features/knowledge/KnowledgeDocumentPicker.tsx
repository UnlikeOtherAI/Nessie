import { LoadMoreButton } from '../../shared/LoadMoreButton'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { useDocumentPicker, type DocumentPickerProps } from './useDocumentPicker'

/** Documents remains the owner of source files and result folders. */
export const KnowledgeDocumentPicker = (props: DocumentPickerProps) => {
  const { label, mode, onSelect, selectedId, disabled = false, spaceLabel } = props
  const { t, finder, spaceId, spaces, pages, projectNames, sharedRoot, shared, sharedRows,
    options, optionTitle, chooseSpace } = useDocumentPicker(props)
  return (
    <div className="grid gap-3">
      <QueryState errorLabel={t('documentPicker.loadError')} loadingLabel={t('documentPicker.loadingSpaces')} query={spaces.query}>
        {() => <>
          <FormField label={spaceLabel ?? t('documentPicker.space', { label })}>
            <Select disabled={disabled} onChange={(event) => chooseSpace(event.target.value)}
              value={sharedRoot ? `shared:${sharedRoot}` : spaceId}>
              <option value="">{t('documentPicker.chooseSpace')}</option>
              {spaces.items.map((space) => <option key={space.id} value={space.id}>{projectNames.has(space.projectId) && space.visibility !== 'private'
                ? `${projectNames.get(space.projectId)} / ${space.name}` : space.name}</option>)}
              {sharedRows.length ? <optgroup label={finder('sharedWithMe')}>
                {sharedRows.map((row) => <option key={row.id} value={`shared:${row.id}`}>{row.title}</option>)}
              </optgroup> : null}
            </Select>
          </FormField>
          <PaginationFooter {...spaces} />
          {mode === 'any' ? <LoadMoreButton className="text-sm underline" disabled={disabled} query={shared}>
            {finder('loadMore')}
          </LoadMoreButton> : null}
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
