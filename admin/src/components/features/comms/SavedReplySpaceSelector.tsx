import { useTranslation } from 'react-i18next'
import type { KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import { Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'

/** The same bounded space choice in Saved replies and its composer doorway. */
export const SavedReplySpaceSelector = ({ spaces, selectedSpace, value, onChange,
  compact = false, writableOnly = false }: {
  spaces: PagedList<KnowledgeSpaceRecord>
  selectedSpace?: KnowledgeSpaceRecord
  value: string
  onChange: (id: string) => void
  compact?: boolean
  writableOnly?: boolean
}) => {
  const { t } = useTranslation('commsSavedReplies')
  const offPageSelection = selectedSpace && !spaces.items.some(space => space.id === selectedSpace.id)
  const multiple = spaces.items.length > 1 || spaces.canNext || spaces.canPrevious
    || offPageSelection || (writableOnly && !value)
  return <div className="grid min-w-0 gap-1" data-testid="saved-reply-spaces">
    {multiple ? <label className="grid min-w-0 gap-1 text-sm">
      <span>{t('space')}</span>
      <Select className={compact ? 'w-full' : undefined} value={value}
        onChange={event => onChange(event.target.value)}>
        {offPageSelection && selectedSpace
          ? <option hidden value={selectedSpace.id}>{selectedSpace.name}</option> : null}
        {writableOnly && !value ? <option disabled value="">{t('noWritableSpaces')}</option> : null}
        {spaces.items.map(space => <option disabled={writableOnly && !space.canWrite}
          key={space.id} value={space.id}>{space.name}</option>)}
      </Select>
    </label> : null}
    <PaginationFooter {...spaces} compact={compact} />
  </div>
}
