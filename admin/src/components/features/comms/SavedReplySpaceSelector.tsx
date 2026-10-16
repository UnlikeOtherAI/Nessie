import { useTranslation } from 'react-i18next'
import type { KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import { Select } from '../../shared/FormControls'
import { PaginationFooter } from '../../shared/PaginationFooter'

/** The same bounded space choice in Saved replies and its composer doorway. */
export const SavedReplySpaceSelector = ({ spaces, value, onChange, compact = false }: {
  spaces: PagedList<KnowledgeSpaceRecord>
  value: string
  onChange: (id: string) => void
  compact?: boolean
}) => {
  const { t } = useTranslation('commsSavedReplies')
  const multiple = spaces.items.length > 1 || spaces.canNext || spaces.canPrevious
  return <div className="grid min-w-0 gap-1" data-testid="saved-reply-spaces">
    {multiple ? <label className="grid min-w-0 gap-1 text-sm">
      <span>{t('space')}</span>
      <Select className={compact ? 'w-full' : undefined} value={value} onChange={event => onChange(event.target.value)}>
        {spaces.items.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
      </Select>
    </label> : null}
    <PaginationFooter {...spaces} compact={compact} />
  </div>
}
