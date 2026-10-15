import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useKnowledgePages, type KnowledgePageRecord, type KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'

/** Documents remains the owner of source files and result folders. */
export const TaskSetDocumentPicker = ({
  label, mode, onSelect, selectedId, selectedSpaceId,
}: {
  label: string
  mode: 'file' | 'folder'
  onSelect: (selection: { spaceId: string; page?: KnowledgePageRecord }) => void
  selectedId?: string
  selectedSpaceId?: string
}) => {
  const { t } = useTranslation('taskSets')
  const [chosenSpaceId, setSpaceId] = useState<string>()
  const spaceId = chosenSpaceId ?? selectedSpaceId ?? ''
  const spaces = usePagedList<KnowledgeSpaceRecord>({ preferenceKey: 'task-set-documents',
    path: '/api/knowledge-base/spaces', queryKey: knowledgeKeys.spaces,
    paramPrefix: `${mode}-spaces-`,
  })
  const pages = useKnowledgePages(spaceId || undefined)
  const options = (pages.data ?? []).filter((page) =>
    page.spaceId === spaceId && (mode === 'folder' ? page.kind === 'folder' : page.kind === 'file'),
  )
  return (
    <div className="grid gap-3">
      <QueryState errorLabel={t('documentPicker.loadError')} loadingLabel={t('documentPicker.loadingSpaces')} query={spaces.query}>
        {() => <>
          <FormField label={t('documentPicker.space', { label })}>
            <Select onChange={(event) => {
              setSpaceId(event.target.value)
              if (mode === 'folder') onSelect({ spaceId: event.target.value })
            }} value={spaceId}>
              <option value="">{t('documentPicker.chooseSpace')}</option>
              {spaces.items.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
            </Select>
          </FormField>
          <PaginationFooter {...spaces} />
        </>}
      </QueryState>
      {spaceId ? <QueryState errorLabel={t('documentPicker.loadError')} loadingLabel={t('documentPicker.loadingDocuments')} query={pages}>
        {() => <FormField label={label}>
          <Select onChange={(event) => onSelect({
            spaceId, page: options.find((page) => page.id === event.target.value),
          })} value={selectedId ?? ''}>
            <option value="">{mode === 'folder' ? t('documentPicker.spaceRoot') : t('documentPicker.chooseFile')}</option>
            {options.map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}
          </Select>
        </FormField>}
      </QueryState> : null}
    </div>
  )
}
